/**
 * The moves of an exactly solved battle. WinProbabilitySolver builds them into
 * a graph and solves it.
 */
import { DamageType } from 'src/constants';
import { Ship, ShipType, Shot, WeaponDamage } from './ship';
import { Fleet } from './fleet';
import { Phase } from './battle';
import {
  BinnedDamageAssignmentHelper,
  type HeuristicDamageType,
} from './binned-damage-assignment-helper';
import { DpsRemovalDamagePlanner } from './dps-removal-damage-planner';
import { NpcDamagePlanner } from './npc-damage-planner';
import { enumerateSlotOutcomes, type SlotOutcome } from './dice-distribution';
import { enumerateCandidates } from './candidate-enumerator';
import {
  battleSchedule,
  healedHp,
  terminalFromStalemate,
  terminalFromSurvival,
  type Role,
  type Slot,
  type Terminal,
} from './battle-rules';

export type { Role, Terminal } from './battle-rules';

function activationKey(initiative: number, shipType: ShipType): string {
  return `${initiative}:${shipType}`;
}

// HP is in roster order (0 = dead).
export type WorkingState = {
  hpA: number[];
  hpB: number[];
  slot: number;
};

export type Successor =
  | { terminal: Terminal; hpA: number[]; hpB: number[] }
  | { state: WorkingState };

// Out of time, or past a limit. The solver catches it and reports the reason.
export class SolveAborted extends Error {}

type Expansion =
  | { kind: 'terminal'; outcome: Terminal }
  | { kind: 'move'; decisionRole: Role | null; edges: MoveEdge[] };

// One dice result. It has several options only when the slot's owner chooses
// targets.
type MoveEdge = { prob: number; options: Successor[] };

export type ExpandContext = {
  decisionRoles: readonly Role[];
  maxOutcomes: number;
  // Throws SolveAborted once time is up.
  checkDeadline?: () => void;
};

// The enumerators ask whether to abort; a deadline throws past them instead.
function abortCheck({ checkDeadline }: ExpandContext) {
  return checkDeadline && (() => (checkDeadline(), false));
}

type AssignmentControl =
  | { kind: 'decision'; role: Role }
  | { kind: 'heuristic'; damageType: HeuristicDamageType };

type MaterializedFleet = { fleet: Fleet; ships: Ship[] };
type OutcomeScratch = {
  shooter: MaterializedFleet;
  target: MaterializedFleet;
  // Still holds a previous outcome's rift self-damage.
  shooterDirty: boolean;
  outcomes: SlotOutcome[];
  // Target HP after each outcome's shots, by the shooter's minimum shield.
  plans: Map<number, Map<Shot[], number[]>>;
};

// Ships with the same configuration. Adding up `hpWeights` for their HP counts
// how many are left at each HP.
type CanonicalGroup = { indices: number[]; hpWeights: number[] };

// Worked out once per HP vector, since many states share them.
type SideFacts = {
  code: number;
  alive: boolean;
  hasCannons: boolean;
  minShield: number;
  // By schedule index.
  rollsDice: boolean[];
  healed: number[];
};

class SideModel {
  opponent!: SideModel;
  readonly facts = new Map<number[], SideFacts>();
  readonly codes = new Map<string, number>();

  constructor(
    readonly role: Role,
    readonly templates: Ship[],
    readonly initialHp: number[],
    readonly splitter: boolean,
    readonly damageType: DamageType,
    readonly canonicalGroups: CanonicalGroup[],
    readonly mixedShields: boolean,
    // Reset to each outcome's HP before use.
    readonly scratch: MaterializedFleet
  ) {}

  hp(state: WorkingState): number[] {
    return this.role === 'A' ? state.hpA : state.hpB;
  }
}

// What one expansion works out before the battle moves on. Shared between
// states, so never change its vectors.
type TemplateOutcome = {
  prob: number;
  // Null if unchanged.
  shooterHp: number[] | null;
  targets: number[][];
};
type TransitionTemplate = {
  decisionRole: Role | null;
  outcomes: TemplateOutcome[];
};
const TERMINAL_OUTCOMES: readonly Terminal[] = [
  'AttackerWins',
  'DefenderWins',
  'Draw',
];

// Leaves room to pack a slot and one code from each side into a safe integer.
const MAX_SIDE_CODES = 2 ** 22;

// Outcomes that leave the same ships are followed as one.
function mergeOutcomes(outcomes: TemplateOutcome[]): TemplateOutcome[] {
  const merged = new Map<string, TemplateOutcome>();
  for (const outcome of outcomes) {
    const key = `${outcome.shooterHp}|${outcome.targets[0]}`;
    const same = merged.get(key);
    if (same) same.prob += outcome.prob;
    else merged.set(key, outcome);
  }
  return Array.from(merged.values());
}

export class BattleModel {
  readonly schedule: Slot[];
  private readonly numMissileSlots: number;
  private readonly attacker: SideModel;
  private readonly defender: SideModel;
  // By slot: the ships that roll dice there while alive.
  private readonly slotDiceIndices: number[][];
  // By slot: what each of those ships adds to a code for who is alive.
  private readonly slotDiceWeights: number[][];
  private readonly slotHasRift: boolean[];
  // Keyed by transitionKey. `null` means each state must be expanded on its own
  // (see templateReusable).
  private readonly transitionMemo = new Map<
    string,
    TransitionTemplate | null
  >();
  private readonly groupOrderFree = new Map<string, boolean>();
  private readonly slotTailActivations: string[][];
  private readonly assignmentHelper = new BinnedDamageAssignmentHelper();

  constructor(
    attackerTemplates: Ship[],
    defenderTemplates: Ship[],
    attackerSplitter: boolean,
    defenderSplitter: boolean,
    attackerDamageType?: DamageType,
    defenderDamageType?: DamageType
  ) {
    this.attacker = this.buildSide(
      'A',
      attackerTemplates,
      attackerSplitter,
      attackerDamageType
    );
    this.defender = this.buildSide(
      'D',
      defenderTemplates,
      defenderSplitter,
      defenderDamageType
    );
    this.attacker.opponent = this.defender;
    this.defender.opponent = this.attacker;
    this.schedule = battleSchedule(
      this.attacker.templates,
      this.defender.templates
    );
    this.numMissileSlots = this.schedule.filter((s) => s.missile).length;
    this.slotTailActivations = this.schedule.map((_, index) =>
      this.targetMissileTailActivations(index)
    );
    this.slotDiceIndices = this.schedule.map((slot) => {
      const templates = this.side(slot.role).templates;
      const indices: number[] = [];
      for (let i = 0; i < templates.length; i++) {
        const ship = templates[i];
        if (ship.initiative !== slot.initiative) continue;
        if (ship.type !== slot.shipType) continue;
        if (slot.missile ? ship.hasMissiles() : ship.hasCannons()) {
          indices.push(i);
        }
      }
      return indices;
    });
    this.slotDiceWeights = this.schedule.map((slot, slotIndex) => {
      const groups = this.side(slot.role).canonicalGroups;
      const indices = this.slotDiceIndices[slotIndex];
      const groupOf = new Map<number, number>();
      groups.forEach((group, g) => {
        for (const index of group.indices) groupOf.set(index, g);
      });
      const counts = new Array<number>(groups.length).fill(0);
      for (const index of indices) counts[groupOf.get(index)!]++;
      const groupWeight = new Array<number>(groups.length).fill(0);
      let scale = 1;
      for (let g = 0; g < groups.length; g++) {
        groupWeight[g] = scale;
        scale *= counts[g] + 1;
      }
      return indices.map((index) => groupWeight[groupOf.get(index)!]);
    });
    this.slotHasRift = this.schedule.map((slot, slotIndex) => {
      if (slot.missile) return false;
      const templates = this.side(slot.role).templates;
      return this.slotDiceIndices[slotIndex].some(
        (index) => templates[index].rift > 0
      );
    });
  }

  private buildSide(
    role: Role,
    roster: Ship[],
    splitter: boolean,
    selectedDamageType: DamageType | undefined
  ): SideModel {
    const initialHp = roster.map((s) => s.remainingHP());
    const templates = roster.map((s) => {
      const template = s.clone();
      template.resetDamage();
      return template;
    });
    const canonicalGroups = this.buildCanonicalGroups(templates);
    // NPCs never have the Antimatter Splitter.
    const playerSplitter =
      splitter && templates.some((ship) => ship.isPlayerShip());
    return new SideModel(
      role,
      templates,
      initialHp,
      playerSplitter,
      // NPC ships always use NPC targeting.
      BattleModel.rosterDamageType(templates, selectedDamageType),
      canonicalGroups,
      new Set(templates.map((ship) => ship.shields)).size > 1,
      this.materializeFleet(templates, initialHp, playerSplitter)
    );
  }

  private side(role: Role): SideModel {
    return role === 'A' ? this.attacker : this.defender;
  }

  private static rosterDamageType(
    templates: Ship[],
    selected: DamageType | undefined
  ): DamageType {
    if (!templates.some((ship) => ship.isPlayerShip())) return DamageType.NPC;
    return selected ?? DamageType.DPS;
  }

  initialState(): WorkingState {
    return {
      hpA: [...this.attacker.initialHp],
      hpB: [...this.defender.initialHp],
      slot: 0,
    };
  }

  // -1 if none matches.
  findSlot(
    role: Role,
    initiative: number,
    missile: boolean,
    shipType?: ShipType
  ): number {
    return this.schedule.findIndex(
      (s) =>
        s.role === role &&
        s.initiative === initiative &&
        s.missile === missile &&
        (shipType === undefined || s.shipType === shipType)
    );
  }

  // States that differ only in which identical ship is damaged share a key.
  canonicalKey({ hpA, hpB, slot }: WorkingState): string {
    const attacker = this.sideKey(this.attacker, hpA);
    return `${slot}|A:${attacker}|D:${this.sideKey(this.defender, hpB)}`;
  }

  canonicalCode({ hpA, hpB, slot }: WorkingState): number {
    const a = this.factsOf(this.attacker, hpA).code;
    const d = this.factsOf(this.defender, hpB).code;
    return slot + this.schedule.length * (a + MAX_SIDE_CODES * d);
  }

  terminalCode(outcome: Terminal, hpA: number[], hpB: number[]): number {
    return (
      TERMINAL_OUTCOMES.indexOf(outcome) +
      TERMINAL_OUTCOMES.length * this.canonicalCode({ hpA, hpB, slot: 0 })
    );
  }

  private sideKey({ canonicalGroups }: SideModel, hp: number[]): string {
    let key = '';
    for (const { indices, hpWeights } of canonicalGroups) {
      let count = 0;
      for (const i of indices) count += hpWeights[hp[i]];
      key += `${count};`;
    }
    return key;
  }

  private sideCode(side: SideModel, hp: number[]): number {
    const key = this.sideKey(side, hp);
    const code = side.codes.get(key) ?? side.codes.size;
    side.codes.set(key, code);
    return code;
  }

  private buildCanonicalGroups(templates: Ship[]): CanonicalGroup[] {
    const byKey = new Map<string, number[]>();
    templates.forEach((template, index) => {
      const key = template.configKey();
      const indices = byKey.get(key);
      if (indices) indices.push(index);
      else byKey.set(key, [index]);
    });
    return Array.from(byKey.values(), (indices) => ({
      indices,
      hpWeights: Array.from(
        { length: templates[indices[0]].maxHP() + 1 },
        (_, hp) => (indices.length + 1) ** hp
      ),
    }));
  }

  // Vectors are never changed, so one array always has the same facts.
  private factsOf(side: SideModel, hp: number[]): SideFacts {
    let facts = side.facts.get(hp);
    if (!facts) {
      const living = side.templates.filter((_, i) => hp[i] > 0);
      facts = {
        code: this.sideCode(side, hp),
        alive: living.length > 0,
        hasCannons: living.some((ship) => ship.hasCannons()),
        minShield: living.length
          ? Math.min(...living.map((ship) => ship.shields))
          : 0,
        rollsDice: this.schedule.map(
          (slot, index) =>
            slot.role === side.role &&
            this.slotDiceIndices[index].some((i) => hp[i] > 0)
        ),
        healed: side.templates.some((ship) => ship.heal > 0)
          ? hp.map((h, i) =>
              healedHp(h, side.templates[i].maxHP(), side.templates[i].heal)
            )
          : hp,
      };
      side.facts.set(hp, facts);
    }
    return facts;
  }

  // Moves to the next slot with dice. Passing the last slot ends the round:
  // heal, then check for a stalemate.
  private advance(hpA: number[], hpB: number[], fromSlot: number): Successor {
    let attacker = this.factsOf(this.attacker, hpA);
    let defender = this.factsOf(this.defender, hpB);
    const terminal = terminalFromSurvival(attacker.alive, defender.alive);
    if (terminal) return { terminal, hpA, hpB };

    const lastSlot = this.schedule.length - 1;
    let slot = fromSlot;
    // Every living ship with cannons has a slot, so one round is enough to find
    // one.
    for (let steps = 0; steps <= this.schedule.length; steps++) {
      if (slot === lastSlot) {
        hpA = attacker.healed;
        hpB = defender.healed;
        attacker = this.factsOf(this.attacker, hpA);
        defender = this.factsOf(this.defender, hpB);
        const stalemate = terminalFromStalemate(
          attacker.hasCannons,
          defender.hasCannons
        );
        if (stalemate) return { terminal: stalemate, hpA, hpB };
        slot = this.numMissileSlots;
      } else {
        slot += 1;
      }
      if (attacker.rollsDice[slot] || defender.rollsDice[slot])
        return { state: { hpA, hpB, slot } };
    }
    throw new Error('advance did not find a slot with dice within one cycle');
  }

  private materializeFleet(
    templates: Ship[],
    hp: number[],
    splitter: boolean
  ): { fleet: Fleet; ships: Ship[] } {
    const ships = templates.map((template, i) => {
      const clone = template.clone();
      const damage = template.maxHP() - hp[i];
      if (damage > 0) clone.takeDamage(damage);
      return clone;
    });
    const fleet = new Fleet('mat', ships, splitter, DamageType.DPS);
    return { fleet, ships };
  }

  private resetMaterializedFleet(
    materialized: MaterializedFleet,
    templates: Ship[],
    hp: number[]
  ): void {
    materialized.fleet.reset();
    for (let i = 0; i < materialized.ships.length; i++) {
      const damage = templates[i].maxHP() - hp[i];
      if (damage > 0) materialized.ships[i].takeDamage(damage);
    }
  }

  private livingHpVector(ships: Ship[]): number[] {
    return ships.map((s) => s.remainingHP());
  }

  // The target's missile phases still to come, which is all
  // DpsRemovalDamagePlanner reads from the upcoming phases.
  private targetMissileTailActivations(fromSlot: number): string[] {
    const slot = this.schedule[fromSlot];
    if (!slot.missile) return [];
    const activations = new Set<string>();
    for (let i = fromSlot + 1; i < this.schedule.length; i++) {
      const next = this.schedule[i];
      if (!next.missile) break;
      if (next.role !== slot.role) {
        activations.add(activationKey(next.initiative, next.shipType));
      }
    }
    return Array.from(activations).sort();
  }

  // Whether the planner never ties ships of different configurations, so its
  // order does not depend on the roster. Its sort is stable, so a tie shows as
  // both input orders being kept.
  private plannerOrderIsGroupFree(
    targetTemplates: Ship[],
    groups: CanonicalGroup[],
    damageType: HeuristicDamageType,
    targetShield: number,
    tailActivations: string[]
  ): boolean {
    if (groups.length < 2) return true;
    const planner =
      damageType === DamageType.NPC
        ? new NpcDamagePlanner()
        : new DpsRemovalDamagePlanner();
    const representatives = groups.map(({ indices }) => {
      const template = targetTemplates[indices[0]];
      const ships: Ship[] = [];
      for (let hp = 1; hp <= template.maxHP(); hp++) {
        const ship = template.clone();
        ship.resetDamage();
        ship.takeDamage(template.maxHP() - hp);
        ships.push(ship);
      }
      return ships;
    });
    const phases: Phase[] = [];
    if (tailActivations.length > 0) {
      const probeFleet = new Fleet('memo-probe', [], false, DamageType.DPS);
      phases.push({
        ships: representatives
          .flat()
          .filter((ship) =>
            tailActivations.includes(activationKey(ship.initiative, ship.type))
          ),
        initiative: 0,
        shootingFleet: probeFleet,
        targetFleet: probeFleet,
        missilePhase: true,
      });
      phases.push({
        ships: [],
        initiative: 0,
        shootingFleet: probeFleet,
        targetFleet: probeFleet,
        missilePhase: false,
      });
    }
    for (let i = 0; i < groups.length; i++) {
      for (let j = i + 1; j < groups.length; j++) {
        for (const a of representatives[i]) {
          for (const b of representatives[j]) {
            const ab = planner.optimallySortShips([a, b], phases, targetShield);
            const ba = planner.optimallySortShips([b, a], phases, targetShield);
            if (ab[0] === a && ba[0] === b) return false;
          }
        }
      }
    }
    return true;
  }

  // Planners only read missile phases up to the next cannon phase.
  private buildPhaseTail(fromSlot: number): Phase[] {
    if (!this.schedule[fromSlot].missile) return [];
    const attackerFleet = this.attacker.scratch.fleet;
    const defenderFleet = this.defender.scratch.fleet;
    const tail: Phase[] = [];
    for (let i = fromSlot + 1; i < this.schedule.length; i++) {
      const slot = this.schedule[i];
      if (!slot.missile) break;
      const shooter = this.side(slot.role);
      const shootingFleet = shooter.scratch.fleet;
      const targetFleet = shooter.opponent.scratch.fleet;
      tail.push({
        ships: shootingFleet.getLivingShipsAtInitiative(
          slot.initiative,
          slot.shipType
        ),
        initiative: slot.initiative,
        shipType: slot.shipType,
        shootingFleet,
        targetFleet,
        missilePhase: true,
      });
    }
    tail.push({
      ships: [],
      initiative: 0,
      shootingFleet: attackerFleet,
      targetFleet: defenderFleet,
      missilePhase: false,
    });
    return tail;
  }

  expand(state: WorkingState, ctx: ExpandContext): Expansion {
    ctx.checkDeadline?.();
    const outcome = terminalFromSurvival(
      this.factsOf(this.attacker, state.hpA).alive,
      this.factsOf(this.defender, state.hpB).alive
    );
    if (outcome) return { kind: 'terminal', outcome };

    const shooter = this.side(this.schedule[state.slot].role);
    const shooterHp = shooter.hp(state);

    const key = this.transitionKey(state, ctx);
    const cached = this.transitionMemo.get(key);
    if (cached) {
      return this.composeMove(cached, shooter, shooterHp, state.slot);
    }
    const { template, reusable } = this.computeTransition(state, ctx);
    if (cached === undefined) {
      this.transitionMemo.set(key, reusable ? template : null);
    }
    return this.composeMove(template, shooter, shooterHp, state.slot);
  }

  // Everything the expansion depends on. States with the same key share a
  // template.
  private transitionKey(state: WorkingState, ctx: ExpandContext): string {
    const slotIndex = state.slot;
    const slot = this.schedule[slotIndex];
    const shooter = this.side(slot.role);
    const target = shooter.opponent;
    const shooterHp = shooter.hp(state);
    const targetHp = target.hp(state);
    const diceIndices = this.slotDiceIndices[slotIndex];
    const diceWeights = this.slotDiceWeights[slotIndex];
    let diceCode = 0;
    for (let k = 0; k < diceIndices.length; k++) {
      if (shooterHp[diceIndices[k]] > 0) diceCode += diceWeights[k];
    }
    let shooterPart = 0;
    if (slot.missile || this.slotHasRift[slotIndex]) {
      shooterPart = this.factsOf(shooter, shooterHp).code;
    } else if (shooter.mixedShields) {
      shooterPart = this.factsOf(shooter, shooterHp).minShield;
    }
    const targetCode = this.factsOf(target, targetHp).code;
    return `${slotIndex}|${ctx.decisionRoles.join('')}:${ctx.maxOutcomes}|${diceCode}|${shooterPart}|${targetCode}`;
  }

  private composeMove(
    template: TransitionTemplate,
    shooter: SideModel,
    shooterHp: number[],
    fromSlot: number
  ): Expansion {
    const slot = this.schedule[fromSlot];
    const shooterIsAttacker = shooter.role === 'A';
    const edges: MoveEdge[] = new Array(template.outcomes.length);
    for (let k = 0; k < template.outcomes.length; k++) {
      const outcome = template.outcomes[k];
      const newShooterHp = outcome.shooterHp ?? shooterHp;
      const targets = outcome.targets;
      const options: Successor[] = new Array(targets.length);
      for (let t = 0; t < targets.length; t++) {
        const hpA = shooterIsAttacker ? newShooterHp : targets[t];
        const hpB = shooterIsAttacker ? targets[t] : newShooterHp;
        options[t] = this.finishSlot(hpA, hpB, fromSlot, slot);
      }
      edges[k] = { prob: outcome.prob, options };
    }
    return { kind: 'move', decisionRole: template.decisionRole, edges };
  }

  private computeTransition(
    state: WorkingState,
    ctx: ExpandContext
  ): { template: TransitionTemplate; reusable: boolean } {
    const slot = this.schedule[state.slot];
    const shooter = this.side(slot.role);
    const target = shooter.opponent;
    const shooterHp = shooter.hp(state);
    const targetHp = target.hp(state);

    const livingShooterIdx = this.livingShipsInSlot(shooter, shooterHp, slot);
    if (livingShooterIdx.length === 0) {
      return {
        template: {
          decisionRole: null,
          outcomes: [{ prob: 1, shooterHp: null, targets: [targetHp] }],
        },
        reusable: true,
      };
    }

    const outcomes = this.slotOutcomes(
      state.slot,
      shooter,
      livingShooterIdx,
      targetHp,
      ctx
    );

    const assignmentControl = this.assignmentControl(
      slot,
      shooter.damageType,
      ctx
    );
    const reusable = this.templateReusable(
      state.slot,
      shooter,
      shooterHp,
      assignmentControl
    );

    const scratch: OutcomeScratch = {
      shooter: shooter.scratch,
      target: target.scratch,
      shooterDirty: true,
      outcomes,
      plans: new Map(),
    };
    const templateOutcomes = outcomes.map((outcome) => {
      ctx.checkDeadline?.();
      return this.resolveOutcome(
        state,
        slot,
        outcome,
        shooter,
        assignmentControl,
        ctx,
        scratch
      );
    });
    ctx.checkDeadline?.();
    return {
      template: {
        decisionRole:
          assignmentControl.kind === 'decision' ? assignmentControl.role : null,
        outcomes:
          assignmentControl.kind === 'decision'
            ? templateOutcomes
            : mergeOutcomes(templateOutcomes),
      },
      reusable,
    };
  }

  private livingShipsInSlot(
    side: SideModel,
    hp: number[],
    slot: Slot
  ): number[] {
    const indices: number[] = [];
    for (let i = 0; i < side.templates.length; i++) {
      const ship = side.templates[i];
      if (
        hp[i] > 0 &&
        ship.initiative === slot.initiative &&
        ship.type === slot.shipType
      ) {
        indices.push(i);
      }
    }
    return indices;
  }

  private livingShields(side: SideModel, hp: number[]): number[] {
    const shields = new Set<number>();
    for (let i = 0; i < hp.length; i++) {
      if (hp[i] > 0) shields.add(side.templates[i].shields);
    }
    return Array.from(shields);
  }

  private slotOutcomes(
    slotIndex: number,
    shooter: SideModel,
    livingShooterIdx: number[],
    targetHp: number[],
    ctx: ExpandContext
  ): SlotOutcome[] {
    const slot = this.schedule[slotIndex];
    const shooterShips = livingShooterIdx.map((i) => shooter.templates[i]);
    const ordinaryDamageCeiling =
      shooter.damageType !== DamageType.NPC &&
      ctx.decisionRoles.length === 2 &&
      ctx.decisionRoles.includes(slot.role)
        ? this.usefulOrdinaryDamageCeiling(
            shooterShips,
            slot.missile,
            shooter.splitter,
            targetHp
          )
        : Infinity;
    const enemyShields = this.livingShields(shooter.opponent, targetHp);
    const outcomes = enumerateSlotOutcomes(
      shooterShips,
      slot.missile,
      enemyShields,
      slot.missile ? false : shooter.splitter,
      ctx.maxOutcomes,
      abortCheck(ctx),
      ordinaryDamageCeiling
    );
    if (outcomes === null) throw new SolveAborted('expand cap exceeded');
    ctx.checkDeadline?.();
    return outcomes;
  }

  // A planner that can tie ships of different configurations depends on the
  // roster order, so those states cannot share.
  private templateReusable(
    slotIndex: number,
    shooter: SideModel,
    shooterHp: number[],
    control: AssignmentControl
  ): boolean {
    if (control.kind === 'decision' || this.slotHasRift[slotIndex]) return true;
    const { minShield } = this.factsOf(shooter, shooterHp);
    const key = `${slotIndex}|${control.damageType}|${minShield}`;
    let free = this.groupOrderFree.get(key);
    if (free === undefined) {
      free = this.plannerOrderIsGroupFree(
        shooter.opponent.templates,
        shooter.opponent.canonicalGroups,
        control.damageType,
        minShield,
        this.slotTailActivations[slotIndex]
      );
      this.groupOrderFree.set(key, free);
    }
    return free;
  }

  // Damage beyond the healthiest target's HP is wasted, so dice can be capped
  // there. Infinity if the cap would change nothing.
  private usefulOrdinaryDamageCeiling(
    shooters: Ship[],
    missilePhase: boolean,
    splitter: boolean,
    targetHp: number[]
  ): number {
    let maximumUnsplitDamage = 1;
    for (const ship of shooters) {
      const weapons = missilePhase ? ship.missiles : ship.cannons;
      if (weapons.plasma > 0) {
        maximumUnsplitDamage = Math.max(
          maximumUnsplitDamage,
          WeaponDamage.plasma
        );
      }
      if (weapons.soliton > 0) {
        maximumUnsplitDamage = Math.max(
          maximumUnsplitDamage,
          WeaponDamage.soliton
        );
      }
      if (weapons.antimatter > 0 && (missilePhase || !splitter)) {
        maximumUnsplitDamage = WeaponDamage.antimatter;
        break;
      }
    }
    if (maximumUnsplitDamage === 1) return Infinity;

    let maximumTargetHp = 0;
    for (const hp of targetHp) maximumTargetHp = Math.max(maximumTargetHp, hp);
    return maximumTargetHp < maximumUnsplitDamage ? maximumTargetHp : Infinity;
  }

  private resolveOutcome(
    state: WorkingState,
    slot: Slot,
    outcome: SlotOutcome,
    shooter: SideModel,
    assignmentControl: AssignmentControl,
    ctx: ExpandContext,
    scratch: OutcomeScratch
  ): TemplateOutcome {
    const shooterHp = shooter.hp(state);
    const targetHp = shooter.opponent.hp(state);
    // The ships only need a reset after rift self-damage.
    if (scratch.shooterDirty) {
      this.resetMaterializedFleet(
        scratch.shooter,
        shooter.templates,
        shooterHp
      );
      scratch.shooterDirty = false;
    }

    const newShooterHp = slot.missile
      ? null
      : this.applyRiftSelfDamage(outcome.selfDamage, scratch);

    if (
      outcome.shots.length === 0 ||
      !this.factsOf(shooter.opponent, targetHp).alive
    ) {
      return {
        prob: outcome.prob,
        shooterHp: newShooterHp,
        targets: [targetHp],
      };
    }

    const targets =
      assignmentControl.kind === 'decision'
        ? this.decisionTargets(
            outcome.shots,
            shooter.opponent,
            targetHp,
            ctx,
            scratch
          )
        : this.heuristicTargets(
            state.slot,
            outcome.shots,
            shooter,
            targetHp,
            assignmentControl.damageType,
            ctx,
            scratch
          );
    return { prob: outcome.prob, shooterHp: newShooterHp, targets };
  }

  // Null when no ship was hit.
  private applyRiftSelfDamage(
    selfDamage: number,
    scratch: OutcomeScratch
  ): number[] | null {
    if (selfDamage <= 0) return null;
    const riftShips = scratch.shooter.fleet.getLivingRiftShips();
    if (riftShips.length === 0) return null;
    const selfShots = Array.from({ length: selfDamage }, () => ({
      roll: 6,
      computers: 0,
      damage: 1,
    }));
    this.assignmentHelper.assignDamage(
      selfShots,
      riftShips,
      DamageType.NPC,
      []
    );
    scratch.shooterDirty = true;
    return this.livingHpVector(scratch.shooter.ships);
  }

  private decisionTargets(
    shots: Shot[],
    target: SideModel,
    targetHp: number[],
    ctx: ExpandContext,
    scratch: OutcomeScratch
  ): number[][] {
    const targetMat = scratch.target;
    this.resetMaterializedFleet(targetMat, target.templates, targetHp);
    const targetLiving = targetMat.ships.filter((s) => s.isAlive());
    const candidates = enumerateCandidates(shots, targetLiving, {
      shouldAbort: abortCheck(ctx),
    });
    ctx.checkDeadline?.();
    if (candidates === null) throw new SolveAborted('expand cap exceeded');
    if (candidates.length === 0) return [this.livingHpVector(targetMat.ships)];
    const targets: number[][] = [];
    for (const candidate of candidates) {
      ctx.checkDeadline?.();
      const newTargetHp = targetMat.ships.map((s) => s.remainingHP());
      for (let i = 0; i < targetLiving.length; i++) {
        const dmg = Math.min(
          candidate.damageAssignments[i],
          targetLiving[i].remainingHP()
        );
        const rosterIdx = targetMat.ships.indexOf(targetLiving[i]);
        newTargetHp[rosterIdx] = targetLiving[i].remainingHP() - dmg;
      }
      targets.push(newTargetHp);
    }
    return targets;
  }

  private heuristicTargets(
    slotIndex: number,
    shots: Shot[],
    shooter: SideModel,
    targetHp: number[],
    damageType: HeuristicDamageType,
    ctx: ExpandContext,
    scratch: OutcomeScratch
  ): number[][] {
    // Already includes this outcome's self-damage.
    const shooterShield = scratch.shooter.fleet.getMinShield();
    let plan = scratch.plans.get(shooterShield);
    if (!plan) {
      const { ships } = scratch.target;
      this.resetMaterializedFleet(
        scratch.target,
        shooter.opponent.templates,
        targetHp
      );
      const living = Array.from(ships.keys()).filter((i) => targetHp[i] > 0);
      const volleys = scratch.outcomes.map((outcome) => outcome.shots);
      const damage = this.assignmentHelper.planVolleys(
        volleys,
        living.map((i) => ships[i]),
        damageType,
        this.buildPhaseTail(slotIndex),
        shooterShield
      );
      plan = new Map(
        volleys.map((volley, v) => {
          const hp = targetHp.slice();
          for (let i = 0; i < living.length; i++) hp[living[i]] -= damage[v][i];
          return [volley, hp];
        })
      );
      scratch.plans.set(shooterShield, plan);
      ctx.checkDeadline?.();
    }
    return [plan.get(shots)!];
  }

  // Even identical targets are a real choice: damage can be concentrated or
  // spread.
  private assignmentControl(
    slot: Slot,
    shooterDamageType: DamageType,
    ctx: ExpandContext
  ): AssignmentControl {
    if (shooterDamageType === DamageType.NPC) {
      return { kind: 'heuristic', damageType: DamageType.NPC };
    }
    if (ctx.decisionRoles.includes(slot.role)) {
      return { kind: 'decision', role: slot.role };
    }
    return { kind: 'heuristic', damageType: DamageType.DPS };
  }

  private finishSlot(
    hpA: number[],
    hpB: number[],
    fromSlot: number,
    slot: Slot
  ): Successor {
    const attacker = this.factsOf(this.attacker, hpA);
    const defender = this.factsOf(this.defender, hpB);
    if (slot.missile) {
      // Missiles only damage the target.
      if (slot.role === 'A' && !defender.alive)
        return { terminal: 'AttackerWins', hpA, hpB };
      if (slot.role === 'D' && !attacker.alive)
        return { terminal: 'DefenderWins', hpA, hpB };
      return this.advance(hpA, hpB, fromSlot);
    }
    const terminal = terminalFromSurvival(attacker.alive, defender.alive);
    if (terminal) {
      return { terminal, hpA: attacker.healed, hpB: defender.healed };
    }
    return this.advance(hpA, hpB, fromSlot);
  }
}
