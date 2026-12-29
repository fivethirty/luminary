/** Builds and solves the graph of a battle. BattleModel supplies the moves. */
import {
  BattleModel,
  ExpandContext,
  Role,
  SolveAborted,
  Successor,
  Terminal,
  WorkingState,
} from './battle-state';

export type AssignmentMode = 'policy' | 'minimax';

export type SolverCaps = {
  maxStates: number;
  maxOutcomesPerSlot: number;
  maxSweeps: number;
  convergence: number;
  // Limit on the whole solve.
  maxMillis: number;
};

export const DEFAULT_CAPS: SolverCaps = {
  maxStates: 500_000,
  maxOutcomesPerSlot: 20_000,
  maxSweeps: 10_000,
  convergence: 1e-10,
  maxMillis: Infinity,
};

type SolverOptions = {
  // Whose win probability solve() reports. Does not decide who chooses targets.
  perspective: Role;
  // 'policy' uses Max DPS or NPC targeting. 'minimax' lets player fleets
  // choose.
  assignments: AssignmentMode;
  // Both by default.
  decisionRoles?: readonly Role[];
  caps?: SolverCaps;
  start?: WorkingState;
  now?: () => number;
};

// Stop following a cycle once this little probability is left in it, or after
// this many passes. The rest goes to the defender.
const FORWARD_RESIDUAL = 1e-12;
const FORWARD_MAX_STEPS = 20_000;
// Cycles up to this size without decisions are solved as a linear system, which
// takes O(size^3). The rest are swept.
const EXACT_COMPONENT_LIMIT = 256;
// Below this, the system cannot be trusted and is swept instead.
const EXACT_PIVOT_EPSILON = 1e-9;
// Values this close are ties, which go to the first option. Otherwise rounding
// would decide.
const DECISION_TIE_EPSILON = 1e-9;
const DEADLINE_CHECK_INTERVAL = 256;
const ROLE_NONE = 0;
const ROLE_A = 1;
const ROLE_D = 2;
const TERMINAL_NONE = 0;
const TERMINAL_TAGS: readonly Terminal[] = [
  'AttackerWins',
  'DefenderWins',
  'Draw',
];

type TerminalInfo = { outcome: Terminal; hpA: number[]; hpB: number[] };

// Grows as needed. `data` is only valid up to `length`.
class Int32Buffer {
  data = new Int32Array(1024);
  length = 0;
  push(value: number): void {
    if (this.length === this.data.length) {
      const grown = new Int32Array(this.data.length * 2);
      grown.set(this.data);
      this.data = grown;
    }
    this.data[this.length++] = value;
  }
}

class Float64Buffer {
  data = new Float64Array(1024);
  length = 0;
  push(value: number): void {
    if (this.length === this.data.length) {
      const grown = new Float64Array(this.data.length * 2);
      grown.set(this.data);
      this.data = grown;
    }
    this.data[this.length++] = value;
  }
}

type TerminalMass = { absorbed: Float64Array; residual: number };

// Component c is nodes[start[c] .. start[c + 1]), with successors listed first.
type ComponentOrder = {
  nodes: Int32Array;
  start: Int32Array;
  cyclic: Uint8Array;
  count: number;
};

export type SolveResult = {
  ok: boolean;
  winProbability: number;
  states: number;
  sweeps: number;
  reason?: string;
};

type TerminalDistributionEntry = {
  probability: number;
  outcome: Terminal;
  hpA: number[];
  hpB: number[];
};

export type TerminalDistributionResult = {
  ok: boolean;
  reason?: string;
  entries: TerminalDistributionEntry[];
  // Battles that never end, which go to the defender.
  residual: number;
  states: number;
};

// Gaussian elimination. The solution replaces `rhs`. If it returns false,
// discard both arrays.
function solveLinearSystem(
  matrix: Float64Array,
  rhs: Float64Array,
  size: number
): boolean {
  for (let column = 0; column < size; column++) {
    let pivotRow = column;
    let pivotAbs = Math.abs(matrix[column * size + column]);
    for (let row = column + 1; row < size; row++) {
      const candidate = Math.abs(matrix[row * size + column]);
      if (candidate > pivotAbs) {
        pivotAbs = candidate;
        pivotRow = row;
      }
    }
    if (pivotAbs < EXACT_PIVOT_EPSILON) return false;
    if (pivotRow !== column) {
      for (let k = column; k < size; k++) {
        const swap = matrix[column * size + k];
        matrix[column * size + k] = matrix[pivotRow * size + k];
        matrix[pivotRow * size + k] = swap;
      }
      const swap = rhs[column];
      rhs[column] = rhs[pivotRow];
      rhs[pivotRow] = swap;
    }
    const pivot = matrix[column * size + column];
    for (let row = column + 1; row < size; row++) {
      const factor = matrix[row * size + column] / pivot;
      if (factor === 0) continue;
      for (let k = column; k < size; k++) {
        matrix[row * size + k] -= factor * matrix[column * size + k];
      }
      rhs[row] -= factor * rhs[column];
    }
  }
  for (let row = size - 1; row >= 0; row--) {
    let sum = rhs[row];
    for (let k = row + 1; k < size; k++) sum -= matrix[row * size + k] * rhs[k];
    rhs[row] = sum / matrix[row * size + row];
  }
  return true;
}

/**
 * Finds the odds by working back from how battles end. From the attacker's
 * perspective V is the chance it wins. From the defender's, V is the chance it
 * does not. The attacker always maximizes V and the defender minimizes it. Node
 * i owns edges nodeEdgeStart[i] to nodeEdgeEnd[i], and edge e owns options
 * edgeOptionStart[e] to edgeOptionStart[e + 1].
 */
export class WinProbabilitySolver {
  private readonly ctx: ExpandContext;
  private readonly perspective: Role;
  private readonly caps: SolverCaps;
  private readonly now: () => number;
  private readonly start: WorkingState;
  private codeToIndex = new Map<number, number>();
  private terminalCodeToIndex = new Map<number, number>();
  private nodeCount = 0;
  private nodeEdgeStart = new Int32Buffer();
  private nodeEdgeEnd = new Int32Buffer();
  private nodeRole = new Int32Buffer();
  private nodeTerminal = new Int32Buffer();
  private terminalInfo = new Map<number, TerminalInfo>();
  private edgeProb = new Float64Buffer();
  private edgeOptionStart = new Int32Buffer();
  private optionNode = new Int32Buffer();
  private values: Float64Array = new Float64Array(0);
  private initialIndex = -1;
  private solved: SolveResult | null = null;
  private terminalDistribution: TerminalDistributionResult | null = null;
  private deadline = Infinity;
  private components: ComponentOrder | null = null;
  // Node index to position in the component being solved, or -1.
  private componentLocal: Int32Array = new Int32Array(0);
  // Counts work, so the clock is not read every time.
  private work = 0;
  private nextCheck = DEADLINE_CHECK_INTERVAL;

  constructor(
    private readonly model: BattleModel,
    options: SolverOptions
  ) {
    this.perspective = options.perspective;
    this.caps = options.caps ?? DEFAULT_CAPS;
    this.now = options.now ?? Date.now;
    this.start = options.start ?? model.initialState();
    this.ctx = {
      decisionRoles:
        options.assignments === 'minimax'
          ? (options.decisionRoles ?? ['A', 'D'])
          : [],
      maxOutcomes: this.caps.maxOutcomesPerSlot,
      checkDeadline: () => this.checkDeadline(),
    };
    this.edgeOptionStart.push(0);
  }

  private target(outcome: Terminal): number {
    if (this.perspective === 'A') {
      return outcome === 'AttackerWins' ? 1 : 0;
    }
    return outcome === 'AttackerWins' || outcome === 'Draw' ? 1 : 0;
  }

  solve(): SolveResult {
    if (this.solved) return this.solved;
    this.deadline =
      this.caps.maxMillis === Infinity
        ? Infinity
        : this.now() + this.caps.maxMillis;
    const result = this.attempt(() => {
      this.buildGraph();
      return this.iterate();
    });
    if (!result.ok) {
      this.solved = {
        ok: false,
        winProbability: NaN,
        states: this.nodeCount,
        sweeps: 0,
        reason: result.reason,
      };
      return this.solved;
    }
    const raw = this.values[this.initialIndex];
    this.solved = {
      ok: true,
      winProbability: this.perspective === 'A' ? raw : 1 - raw,
      states: this.nodeCount,
      sweeps: result.value,
    };
    return this.solved;
  }

  private attempt<T>(
    stage: () => T
  ): { ok: true; value: T } | { ok: false; reason: string } {
    try {
      return { ok: true, value: stage() };
    } catch (error) {
      if (!(error instanceof SolveAborted)) throw error;
      return { ok: false, reason: error.message };
    }
  }

  solveTerminalDistribution(): TerminalDistributionResult {
    this.terminalDistribution ??= this.computeTerminalDistribution();
    return this.terminalDistribution;
  }

  private computeTerminalDistribution(): TerminalDistributionResult {
    const solved = this.solve();
    const mass = solved.ok
      ? this.attempt(() => this.propagateTerminalMass())
      : { ok: false as const, reason: solved.reason! };
    if (!mass.ok) {
      return {
        ok: false,
        reason: mass.reason,
        entries: [],
        residual: NaN,
        states: this.nodeCount,
      };
    }
    const { absorbed, residual } = mass.value;
    const entries: TerminalDistributionEntry[] = [];
    for (let i = 0; i < this.nodeCount; i++) {
      const terminal = this.terminalInfo.get(i);
      if (!terminal || absorbed[i] === 0) continue;
      entries.push({
        probability: absorbed[i],
        outcome: terminal.outcome,
        hpA: [...terminal.hpA],
        hpB: [...terminal.hpB],
      });
    }
    return { ok: true, entries, residual, states: this.nodeCount };
  }

  private roleOf(index: number): Role | null {
    const tag = this.nodeRole.data[index];
    if (tag === ROLE_A) return 'A';
    if (tag === ROLE_D) return 'D';
    return null;
  }

  private newNode(): number {
    if (this.nodeCount >= this.caps.maxStates) {
      throw new SolveAborted('maxStates exceeded');
    }
    const idx = this.nodeCount++;
    this.nodeEdgeStart.push(0);
    this.nodeEdgeEnd.push(0);
    this.nodeRole.push(ROLE_NONE);
    this.nodeTerminal.push(TERMINAL_NONE);
    return idx;
  }

  private markTerminal(idx: number, info: TerminalInfo): void {
    this.nodeTerminal.data[idx] = TERMINAL_TAGS.indexOf(info.outcome) + 1;
    this.terminalInfo.set(idx, info);
  }

  private buildGraph(): void {
    // Numbered when first reached, so edges can point at it before it is
    // expanded.
    const stack: { state: WorkingState; idx: number }[] = [];
    const indexOfState = (state: WorkingState): number => {
      const code = this.model.canonicalCode(state);
      let idx = this.codeToIndex.get(code);
      if (idx === undefined) {
        idx = this.newNode();
        this.codeToIndex.set(code, idx);
        stack.push({ state, idx });
      }
      return idx;
    };
    const indexOf = (option: Successor): number => {
      if ('state' in option) return indexOfState(option.state);
      const { terminal: outcome, hpA, hpB } = option;
      const code = this.model.terminalCode(outcome, hpA, hpB);
      let idx = this.terminalCodeToIndex.get(code);
      if (idx === undefined) {
        idx = this.newNode();
        this.terminalCodeToIndex.set(code, idx);
        this.markTerminal(idx, { outcome, hpA, hpB });
      }
      return idx;
    };

    this.initialIndex = indexOfState(this.start);

    while (stack.length > 0) {
      const { state, idx } = stack.pop()!;
      // Some states are slow to expand, so check the time at each one.
      this.checkDeadline();
      const exp = this.model.expand(state, this.ctx);
      if (exp.kind === 'terminal') {
        const { hpA, hpB } = state;
        this.markTerminal(idx, { outcome: exp.outcome, hpA, hpB });
        continue;
      }

      const firstEdge = this.edgeProb.length;
      this.nodeEdgeStart.data[idx] = firstEdge;
      for (const { prob, options } of exp.edges) {
        this.checkDeadline();
        if (exp.decisionRole === null) {
          // Results that lead to the same state become one edge. Decisions keep
          // them apart to compare their options.
          const successor = indexOf(options[0]);
          const existing = this.findEdge(firstEdge, successor);
          if (existing !== -1) {
            this.edgeProb.data[existing] += prob;
            continue;
          }
          this.optionNode.push(successor);
        } else {
          for (const option of options) {
            this.addWork(1);
            this.optionNode.push(indexOf(option));
          }
        }
        this.edgeProb.push(prob);
        this.edgeOptionStart.push(this.optionNode.length);
      }
      this.nodeEdgeEnd.data[idx] = this.edgeProb.length;
      this.nodeRole.data[idx] =
        exp.decisionRole === 'A'
          ? ROLE_A
          : exp.decisionRole === 'D'
            ? ROLE_D
            : ROLE_NONE;
    }
  }

  // -1 if there is none.
  private findEdge(from: number, successor: number): number {
    for (let e = from; e < this.edgeProb.length; e++) {
      if (this.optionNode.data[this.edgeOptionStart.data[e]] === successor) {
        return e;
      }
    }
    return -1;
  }

  // Tarjan's algorithm, which lists each component after everything it leads
  // to.
  private componentOrder(): ComponentOrder {
    if (this.components) return this.components;
    const n = this.nodeCount;
    // Includes options the policy will not take.
    const edgeStart = this.nodeEdgeStart.data;
    const edgeEnd = this.nodeEdgeEnd.data;
    const optionStart = this.edgeOptionStart.data;
    const succ = this.optionNode.data;

    // The graph is too deep for recursion.
    const index = new Int32Array(n).fill(-1);
    const low = new Int32Array(n);
    const onStack = new Uint8Array(n);
    const stack = new Int32Array(n);
    const callNode = new Int32Array(n);
    const callPos = new Int32Array(n);
    const order = new Int32Array(n);
    const start: number[] = [0];
    const cyclic: number[] = [];
    let sp = 0;
    let csp = 0;
    let emitted = 0;
    let counter = 0;
    for (let root = 0; root < n; root++) {
      if (index[root] !== -1) continue;
      index[root] = low[root] = counter++;
      stack[sp++] = root;
      onStack[root] = 1;
      callNode[csp] = root;
      callPos[csp] = optionStart[edgeStart[root]];
      csp++;
      while (csp > 0) {
        this.addWork(1);
        const v = callNode[csp - 1];
        const p = callPos[csp - 1];
        if (p < optionStart[edgeEnd[v]]) {
          callPos[csp - 1] = p + 1;
          const w = succ[p];
          if (index[w] === -1) {
            index[w] = low[w] = counter++;
            stack[sp++] = w;
            onStack[w] = 1;
            callNode[csp] = w;
            callPos[csp] = optionStart[edgeStart[w]];
            csp++;
          } else if (onStack[w] === 1 && index[w] < low[v]) {
            low[v] = index[w];
          }
          continue;
        }
        csp--;
        if (csp > 0) {
          const u = callNode[csp - 1];
          if (low[v] < low[u]) low[u] = low[v];
        }
        if (low[v] !== index[v]) continue;
        const first = emitted;
        let w: number;
        do {
          w = stack[--sp];
          onStack[w] = 0;
          order[emitted++] = w;
        } while (w !== v);
        let hasCycle = emitted - first > 1;
        for (
          let q = optionStart[edgeStart[v]];
          !hasCycle && q < optionStart[edgeEnd[v]];
          q++
        ) {
          hasCycle = succ[q] === v;
        }
        cyclic.push(hasCycle ? 1 : 0);
        start.push(emitted);
      }
    }
    this.components = {
      nodes: order,
      start: Int32Array.from(start),
      cyclic: Uint8Array.from(cyclic),
      count: cyclic.length,
    };
    return this.components;
  }

  private nodeValue(i: number): number {
    const values = this.values;
    const edgeStart = this.nodeEdgeStart.data[i];
    const end = this.nodeEdgeEnd.data[i];
    const prob = this.edgeProb.data;
    const optionStart = this.edgeOptionStart.data;
    const optionNode = this.optionNode.data;
    const tag = this.nodeRole.data[i];
    let v = 0;
    if (tag === ROLE_NONE) {
      for (let e = edgeStart; e < end; e++) {
        v += prob[e] * values[optionNode[optionStart[e]]];
      }
    } else {
      const isMax = tag === ROLE_A;
      for (let e = edgeStart; e < end; e++) {
        let edgeVal = isMax ? -Infinity : Infinity;
        for (let o = optionStart[e]; o < optionStart[e + 1]; o++) {
          const ov = values[optionNode[o]];
          edgeVal = isMax ? Math.max(edgeVal, ov) : Math.min(edgeVal, ov);
        }
        v += prob[e] * edgeVal;
      }
      this.addWork(optionStart[end] - optionStart[edgeStart]);
    }
    this.addWork(1 + (end - edgeStart));
    return v;
  }

  // Solves components successors first, so a state outside a cycle is final
  // after one pass. Returns the most sweeps any component needed.
  private iterate(): number {
    const n = this.nodeCount;
    this.values = new Float64Array(n);
    const values = this.values;
    const terminal = this.nodeTerminal.data;
    for (let i = 0; i < n; i++) {
      if (terminal[i] !== TERMINAL_NONE) {
        values[i] = this.target(TERMINAL_TAGS[terminal[i] - 1]);
      }
    }
    const { nodes: order, start, cyclic, count } = this.componentOrder();
    let sweeps = 1;
    this.componentLocal = new Int32Array(n).fill(-1);
    for (let c = 0; c < count; c++) {
      const from = start[c];
      const to = start[c + 1];
      if (cyclic[c] === 0) {
        const i = order[from];
        if (terminal[i] === TERMINAL_NONE) values[i] = this.nodeValue(i);
        continue;
      }
      if (
        to - from <= EXACT_COMPONENT_LIMIT &&
        this.solveComponentExactly(order, from, to)
      ) {
        continue;
      }
      let converged = false;
      let prevDelta = Infinity;
      let lastDelta = Infinity;
      for (let sweep = 1; sweep <= this.caps.maxSweeps; sweep++) {
        let maxDelta = 0;
        for (let k = from; k < to; k++) {
          const i = order[k];
          if (terminal[i] !== TERMINAL_NONE) continue; // absorbing
          const v = this.nodeValue(i);
          const delta = Math.abs(v - values[i]);
          if (delta > maxDelta) maxDelta = delta;
          values[i] = v;
        }
        // Slow cycles shrink by a near-constant ratio r, leaving about r / (1 -
        // r) times the last change. Stop when that is small too.
        const ratio = maxDelta / prevDelta;
        prevDelta = maxDelta;
        lastDelta = maxDelta;
        const remaining = ratio < 1 ? Math.min(ratio / (1 - ratio), 1e4) : 1e4;
        if (maxDelta * Math.max(1, remaining) < this.caps.convergence) {
          converged = true;
          if (sweep > sweeps) sweeps = sweep;
          break;
        }
      }
      // At the limit, accept a small last change.
      if (!converged && lastDelta < this.caps.convergence) {
        converged = true;
        sweeps = this.caps.maxSweeps;
      }
      if (!converged) {
        throw new SolveAborted('value iteration did not converge');
      }
    }
    this.checkDeadline();
    return sweeps;
  }

  // Solves v = P v + c for one cycle without decisions. Returns false, changing
  // nothing, if it cannot be trusted.
  private solveComponentExactly(
    order: Int32Array,
    from: number,
    to: number
  ): boolean {
    const size = to - from;
    const role = this.nodeRole.data;
    for (let k = from; k < to; k++) {
      if (role[order[k]] !== ROLE_NONE) return false;
    }
    const local = this.componentLocal;
    for (let k = from; k < to; k++) local[order[k]] = k - from;
    const edgeStart = this.nodeEdgeStart.data;
    const edgeEnd = this.nodeEdgeEnd.data;
    const prob = this.edgeProb.data;
    const optionStart = this.edgeOptionStart.data;
    const optionNode = this.optionNode.data;
    const matrix = new Float64Array(size * size);
    const rhs = new Float64Array(size);
    for (let k = from; k < to; k++) {
      const row = k - from;
      const i = order[k];
      matrix[row * size + row] = 1;
      for (let e = edgeStart[i]; e < edgeEnd[i]; e++) {
        // Chance edges have exactly one successor.
        const successor = optionNode[optionStart[e]];
        const column = local[successor];
        if (column >= 0) matrix[row * size + column] -= prob[e];
        else rhs[row] += prob[e] * this.values[successor];
      }
      this.addWork(1 + (edgeEnd[i] - edgeStart[i]));
    }
    for (let k = from; k < to; k++) local[order[k]] = -1;
    if (!solveLinearSystem(matrix, rhs, size)) return false;
    for (let row = 0; row < size; row++) {
      const v = rhs[row];
      if (!(v >= -1e-9 && v <= 1 + 1e-9)) return false;
    }
    for (let k = from; k < to; k++) {
      this.values[order[k]] = Math.min(1, Math.max(0, rhs[k - from]));
    }
    return true;
  }

  // The first option within DECISION_TIE_EPSILON of the best.
  private chooseOption(from: number, to: number, decisionRole: Role): number {
    const optionNode = this.optionNode.data;
    const isMax = decisionRole === 'A';
    let bestVal = isMax ? -Infinity : Infinity;
    for (let o = from; o < to; o++) {
      const v = this.values[optionNode[o]];
      if (isMax ? v > bestVal : v < bestVal) bestVal = v;
    }
    for (let o = from; o < to; o++) {
      const candidate = optionNode[o];
      if (Math.abs(this.values[candidate] - bestVal) <= DECISION_TIE_EPSILON) {
        return candidate;
      }
    }
    return optionNode[from];
  }

  private pushMass(
    i: number,
    m: number,
    mass: Float64Array,
    absorbed: Float64Array
  ): void {
    if (this.nodeTerminal.data[i] !== TERMINAL_NONE) {
      absorbed[i] += m;
      this.addWork(1);
      return;
    }
    const edgeStart = this.nodeEdgeStart.data[i];
    const end = this.nodeEdgeEnd.data[i];
    const prob = this.edgeProb.data;
    const optionStart = this.edgeOptionStart.data;
    const optionNode = this.optionNode.data;
    const role = this.roleOf(i);
    for (let e = edgeStart; e < end; e++) {
      const targetIdx = role
        ? this.chooseOption(optionStart[e], optionStart[e + 1], role)
        : optionNode[optionStart[e]];
      mass[targetIdx] += prob[e] * m;
    }
    this.addWork(1 + (end - edgeStart));
  }

  // Follows the probability through the graph. What is left in a cycle at the
  // limit is not in `absorbed`, so it goes to the defender.
  private propagateTerminalMass(): TerminalMass {
    this.checkDeadline();
    const { nodes: order, start, cyclic, count } = this.componentOrder();
    const n = this.nodeCount;
    const mass = new Float64Array(n);
    const absorbed = new Float64Array(n);
    mass[this.initialIndex] = 1;
    let cyclicCount = 0;
    for (let c = 0; c < count; c++) cyclicCount += cyclic[c];
    const componentResidual = FORWARD_RESIDUAL / Math.max(1, cyclicCount);

    for (let c = count - 1; c >= 0; c--) {
      const from = start[c];
      const to = start[c + 1];
      if (cyclic[c] === 0) {
        const i = order[from];
        const m = mass[i];
        if (m === 0) continue;
        mass[i] = 0;
        this.pushMass(i, m, mass, absorbed);
        continue;
      }
      // In this order, one pass carries probability all the way round the
      // cycle.
      for (let step = 1; step <= FORWARD_MAX_STEPS; step++) {
        for (let k = to - 1; k >= from; k--) {
          const i = order[k];
          const m = mass[i];
          if (m === 0) continue;
          mass[i] = 0;
          this.pushMass(i, m, mass, absorbed);
        }
        let circulating = 0;
        for (let k = from; k < to; k++) circulating += mass[order[k]];
        if (circulating <= componentResidual) break;
      }
      for (let k = from; k < to; k++) mass[order[k]] = 0;
    }

    let terminalMass = 0;
    for (let i = 0; i < n; i++) terminalMass += absorbed[i];
    this.checkDeadline();
    return { absorbed, residual: Math.max(0, 1 - terminalMass) };
  }

  private addWork(amount: number): void {
    this.work += amount;
    if (this.work < this.nextCheck) return;
    this.nextCheck = this.work + DEADLINE_CHECK_INTERVAL;
    this.checkDeadline();
  }

  private checkDeadline(): void {
    if (this.deadline !== Infinity && this.now() >= this.deadline) {
      throw new SolveAborted('time budget exceeded');
    }
  }
}
