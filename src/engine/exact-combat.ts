import { DamageType } from 'src/constants';
import { Fleet } from './fleet';
import { Ship, ShipType } from './ship';
import type {
  CombatOutcomeSummary,
  DestroyedShipsCreditedToFleet,
  ShipCountByType,
} from './combat-result';
import { BattleModel, ExpandContext, Role, SolveAborted } from './battle-state';
import {
  DEFAULT_CAPS,
  SolverCaps,
  TerminalDistributionResult,
  WinProbabilitySolver,
} from './win-probability-solver';

// A deliberately conservative upper bound for interactive minimax. It counts
// HP multisets for each interchangeable ship configuration across both fleets,
// then multiplies by schedule slots. At or above this bound the option probe
// below is not even run; below it the probe's estimate, and the runner's
// time prediction from it, decide. The 8-interceptor + 4-cruiser mirror is
// 72,900 by this bound and still skipped: its probe estimates millions of
// assignment options (about 1.9 s uncapped), while a 4-interceptor, 2-cruiser,
// 1-dreadnought mirror at 86,400 solves in about 0.23 s and is admitted.
const OPTIMAL_EXACT_STATE_SPACE_CUTOFF = 100_000;
// Interactive minimax cost is dominated by decision outcomes times their
// assignment candidates, not by states: two antimatter starbases and a
// dreadnought against four rift cruisers is 44,100 states by the bound above
// but about 760,000 assignment options and 1.5 s uncapped. The option
// estimate expands one full-HP state per schedule slot through the real model,
// multiplies the options each decision slot produced by the per-slot share of
// the state bound, and skips the minimax tier at or above this total.
const OPTIMAL_EXACT_OPTION_CUTOFF = 200_000;
// The probe's own work is bounded by this many abort-predicate calls (a few
// per dice outcome), so a fleet with thousands of outcomes per slot does not
// spend a budget's worth of time deciding not to spend the budget.
const OPTIMAL_EXACT_PROBE_LIMIT = 4_000;
const MULTI_EXACT_RESIDUAL_TOLERANCE = 1e-9;

// Interactive budget for the app: bail out (to Monte Carlo) rather than stall
// on a fleet whose state graph is too large to solve quickly.
export const EXACT_INTERACTIVE_CAPS: SolverCaps = {
  ...DEFAULT_CAPS,
  maxMillis: 2_000,
  maxStates: 250_000,
};

// Same shape as CombatSimulator.simulate's result, plus ok/reason so callers
// can fall back to Monte Carlo when the battle is not exactly solvable.
export type ExactBattleResult = CombatOutcomeSummary & {
  ok: boolean;
  reason?: string;
  exactDiagnostics?: ExactCombatDiagnostics;
};

export type ExactCombatDiagnostics = {
  engagementRequests: number;
  engagementSolves: number;
  // Every successful cache hit avoids one otherwise identical engagement solve.
  engagementCacheHits: number;
  // Work actually done by the engagements solved in this call (cache hits
  // excluded): graph states and enumerated dice outcomes. Deterministic for a
  // given input, so elapsed time over these counters measures the device.
  states: number;
  chanceOutcomes: number;
};

type ExactPlannerPreflightReason = 'complexity' | null;

export type ExactPlannerPreflight = {
  overrides: (DamageType | undefined)[];
  reason: ExactPlannerPreflightReason;
  estimatedStates: number;
  // Assignment-option estimate from the full-HP probe, or null when it was
  // not needed: no optimal fleet, not a two-fleet battle, or the state bound
  // alone already exceeded its cutoff.
  estimatedOptions: number | null;
};

type FleetState = {
  name: string;
  ships: Ship[];
  antimatterSplitter: boolean;
  damageType: DamageType;
};

type ExactBranch = {
  fleets: FleetState[];
  outcomeVariants: Map<string, OutcomeVariant>;
};

type OutcomeVariant = {
  probability: number;
  destroyedShipsCreditedToFleet: DestroyedShipsCreditedToFleet;
  retreatedSurvivors: Record<string, ShipCountByType>;
  // Sorted names of fleets removed alive by the only engagement they fought.
  retreatedFromOnlyBattle: string[];
};

/**
 * Computes a battle's outcome distribution exactly: instead of sampling dice,
 * every dice outcome's probability is propagated through the state graph, so
 * results carry no sampling noise and are identical on every run.
 */
export function computeExactCombat(
  fleets: Fleet[],
  caps: SolverCaps = DEFAULT_CAPS
): ExactBattleResult {
  const start = Date.now();
  const exactDiagnostics: ExactCombatDiagnostics = {
    engagementRequests: 0,
    engagementSolves: 0,
    engagementCacheHits: 0,
    states: 0,
    chanceOutcomes: 0,
  };
  const engagementCache = new Map<string, TerminalDistributionResult>();
  const fail = (reason: string): ExactBattleResult => ({
    ok: false,
    reason,
    lastFleetStanding: {},
    drawPercentage: 0,
    expectedSurvivors: {},
    survivorDistribution: [],
    timeTaken: Date.now() - start,
    exactDiagnostics,
  });

  if (fleets.length < 2) {
    return fail('exact combat requires at least two fleets');
  }

  const names = fleets.map((fleet) => fleet.name);
  const initialCredits: DestroyedShipsCreditedToFleet = {};
  const initialRetreatedSurvivors: Record<string, ShipCountByType> = {};
  let branches: ExactBranch[] = [
    {
      fleets: fleets.map(fleetStateFromFleet),
      outcomeVariants: new Map([
        [
          outcomeVariantKey(initialCredits, initialRetreatedSurvivors, []),
          {
            probability: 1,
            destroyedShipsCreditedToFleet: initialCredits,
            retreatedSurvivors: initialRetreatedSurvivors,
            retreatedFromOnlyBattle: [],
          },
        ],
      ]),
    },
  ];

  while (branches.some((branch) => branch.fleets.length > 1)) {
    const nextBranches: ExactBranch[] = [];
    for (const branch of branches) {
      if (branch.fleets.length <= 1) {
        nextBranches.push(branch);
        continue;
      }

      const remainingMillis = caps.maxMillis - (Date.now() - start);
      if (caps.maxMillis !== Infinity && remainingMillis <= 0) {
        return fail('time budget exceeded');
      }

      const lastIndex = branch.fleets.length - 1;
      const secondLastIndex = branch.fleets.length - 2;
      const defenderState = branch.fleets[secondLastIndex];
      const attackerState = branch.fleets[lastIndex];
      const engagementCaps = {
        ...caps,
        maxMillis: caps.maxMillis === Infinity ? Infinity : remainingMillis,
      };
      const solved = solveEngagementCached(
        defenderState,
        attackerState,
        engagementCaps,
        engagementCache,
        exactDiagnostics
      );
      if (!solved.ok) {
        return fail(solved.reason ?? 'solve failed');
      }
      if (solved.residual > MULTI_EXACT_RESIDUAL_TOLERANCE) {
        return fail('nonterminal residual exceeded');
      }

      for (const entry of solved.entries) {
        const fleetsAfter = branch.fleets.slice(0, secondLastIndex);
        const retreatedInEngagement: Record<string, ShipCountByType> = {};
        if (entry.outcome === 'AttackerWins') {
          fleetsAfter.push(withHp(attackerState, entry.hpA));
          retainLivingRemovedFleet(
            retreatedInEngagement,
            defenderState,
            entry.hpB
          );
        } else if (entry.outcome === 'DefenderWins') {
          fleetsAfter.push(withHp(defenderState, entry.hpB));
          retainLivingRemovedFleet(
            retreatedInEngagement,
            attackerState,
            entry.hpA
          );
        } else {
          retainLivingRemovedFleet(
            retreatedInEngagement,
            defenderState,
            entry.hpB
          );
          retainLivingRemovedFleet(
            retreatedInEngagement,
            attackerState,
            entry.hpA
          );
        }
        const destroyedInEngagement: DestroyedShipsCreditedToFleet = {
          [attackerState.name]: destroyedShipCounts(
            livingShipCounts(defenderState.ships),
            survivorCountsAtHp(defenderState.ships, entry.hpB)
          ),
          [defenderState.name]: destroyedShipCounts(
            livingShipCounts(attackerState.ships),
            survivorCountsAtHp(attackerState.ships, entry.hpA)
          ),
        };
        nextBranches.push({
          fleets: fleetsAfter,
          outcomeVariants: advanceOutcomeVariants(
            branch.outcomeVariants,
            destroyedInEngagement,
            retreatedInEngagement,
            entry.probability
          ),
        });
      }
    }
    branches = mergeBranches(nextBranches);
  }

  return summarizeBranches(
    branches,
    names,
    Date.now() - start,
    exactDiagnostics
  );
}

export function exactPlannerPreflight(
  fleets: readonly Fleet[]
): ExactPlannerPreflight {
  const overrides = fleets.map(() => undefined as DamageType | undefined);
  const estimatedStates = estimateExactStateSpace(fleets);
  const pass: ExactPlannerPreflight = {
    overrides,
    reason: null,
    estimatedStates,
    estimatedOptions: null,
  };
  const complexity = (
    estimatedOptions: number | null
  ): ExactPlannerPreflight => ({
    overrides: fleets.map((fleet) =>
      isOptimalFleet(fleet) ? DamageType.DPS : undefined
    ),
    reason: 'complexity',
    estimatedStates,
    estimatedOptions,
  });

  if (fleets.length !== 2) return pass;
  if (!fleets.some(isOptimalFleet)) return pass;
  if (estimatedStates >= OPTIMAL_EXACT_STATE_SPACE_CUTOFF) {
    return complexity(null);
  }

  const estimatedOptions = estimateExactOptimalOptions(fleets, estimatedStates);
  if (estimatedOptions >= OPTIMAL_EXACT_OPTION_CUTOFF) {
    return complexity(estimatedOptions);
  }
  return { ...pass, estimatedOptions };
}

/**
 * Estimates the assignment options a minimax graph would hold: the options
 * each decision slot produces when expanded once at full HP (every ship at
 * its starting HP has the most distinct ways to spread damage), times the
 * per-slot share of the state bound.
 * Returns MAX_SAFE_INTEGER when a slot exceeds the interactive outcome cap or
 * the probe's work limit, since the real solve would fail the same way.
 */
function estimateExactOptimalOptions(
  fleets: readonly Fleet[],
  estimatedStates: number
): number {
  const [defender, attacker] = fleets;
  const { model, decisionRoles } = engagementModel(defender, attacker);
  const initial = model.initialState();
  const perSlot = estimatedStates / Math.max(1, model.schedule.length);
  let probeCalls = 0;
  const ctx: ExpandContext = {
    decisionRoles,
    maxOutcomes: EXACT_INTERACTIVE_CAPS.maxOutcomesPerSlot,
    checkDeadline: () => {
      if (++probeCalls > OPTIMAL_EXACT_PROBE_LIMIT) {
        throw new SolveAborted('probe limit exceeded');
      }
    },
  };

  let options = 0;
  try {
    for (let slot = 0; slot < model.schedule.length; slot++) {
      const expansion = model.expand({ ...initial, slot }, ctx);
      if (expansion.kind !== 'move' || !expansion.decisionRole) continue;
      let slotOptions = 0;
      for (const edge of expansion.edges) slotOptions += edge.options.length;
      options += perSlot * slotOptions;
      if (options >= Number.MAX_SAFE_INTEGER) return Number.MAX_SAFE_INTEGER;
    }
  } catch (error) {
    if (error instanceof SolveAborted) return Number.MAX_SAFE_INTEGER;
    throw error;
  }
  return Math.round(options);
}

/**
 * Deterministic upper bound for the exact HP-state representation. For `n`
 * interchangeable ships with max HP `h`, C(n+h, h) HP multisets exist (dead is
 * one of h+1 values). Multiplying those groups and schedule slots intentionally
 * overestimates reachability, which is appropriate for a cheap preflight.
 */
export function estimateExactStateSpace(fleets: readonly Fleet[]): number {
  if (fleets.length !== 2) return 0;
  let estimate = 1;
  let scheduleSlots = 0;

  for (const fleet of fleets) {
    const roster = fleet.getRoster();
    const groups = new Map<string, { count: number; maxHp: number }>();
    // One schedule slot per (initiative, ship type) activation, plus one per
    // activation holding missiles (see BattleModel.buildSchedule).
    const activations = new Set<string>();
    const missileActivations = new Set<string>();
    for (const ship of roster) {
      const key = ship.configKey();
      const group = groups.get(key);
      if (group) group.count++;
      else groups.set(key, { count: 1, maxHp: ship.maxHP() });
      const activation = `${ship.initiative}:${ship.type}`;
      activations.add(activation);
      if (ship.hasMissiles()) missileActivations.add(activation);
    }
    scheduleSlots += activations.size + missileActivations.size;
    for (const group of groups.values()) {
      estimate = multiplyCapped(
        estimate,
        combinationCapped(group.count + group.maxHp, group.maxHp)
      );
    }
  }

  return multiplyCapped(estimate, Math.max(1, scheduleSlots));
}

function combinationCapped(n: number, k: number): number {
  let result = 1;
  const terms = Math.min(k, n - k);
  for (let i = 1; i <= terms; i++) {
    result = (result * (n - terms + i)) / i;
    if (result >= Number.MAX_SAFE_INTEGER) return Number.MAX_SAFE_INTEGER;
  }
  return Math.round(result);
}

function multiplyCapped(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  if (a > Number.MAX_SAFE_INTEGER / b) return Number.MAX_SAFE_INTEGER;
  return a * b;
}

// The model of one engagement and the sides that choose their own targets.
function engagementModel(
  defender: Fleet,
  attacker: Fleet
): { model: BattleModel; decisionRoles: Role[] } {
  const decisionRoles: Role[] = [];
  if (isOptimalFleet(attacker)) decisionRoles.push('A');
  if (isOptimalFleet(defender)) decisionRoles.push('D');
  const model = new BattleModel(
    attacker.getRoster(),
    defender.getRoster(),
    attacker.antimatterSplitter,
    defender.antimatterSplitter,
    attacker.getDamageType(),
    defender.getDamageType()
  );
  return { model, decisionRoles };
}

function solveEngagementCached(
  defenderState: FleetState,
  attackerState: FleetState,
  caps: SolverCaps,
  cache: Map<string, TerminalDistributionResult>,
  diagnostics: ExactCombatDiagnostics
): TerminalDistributionResult {
  diagnostics.engagementRequests++;
  const key = `${fleetKey(defenderState)}|${fleetKey(attackerState)}`;
  const cached = cache.get(key);
  if (cached) {
    diagnostics.engagementCacheHits++;
    return cached;
  }

  diagnostics.engagementSolves++;
  const { model, decisionRoles } = engagementModel(
    fleetFromState(defenderState),
    fleetFromState(attackerState)
  );
  const solver = new WinProbabilitySolver(model, {
    perspective: decisionRoles[0] ?? 'A',
    assignments: decisionRoles.length > 0 ? 'minimax' : 'policy',
    decisionRoles,
    caps,
  });
  const distribution = solver.solveTerminalDistribution();
  diagnostics.states += distribution.states;
  if (distribution.ok) {
    diagnostics.chanceOutcomes += solver.getGraphStats().chanceOutcomes;
    cache.set(key, distribution);
  }
  return distribution;
}

function fleetStateFromFleet(fleet: Fleet): FleetState {
  return {
    name: fleet.name,
    ships: fleet.getRoster().map((ship) => ship.clone()),
    antimatterSplitter: fleet.antimatterSplitter,
    damageType: fleet.getDamageType(),
  };
}

function fleetFromState(state: FleetState): Fleet {
  return new Fleet(
    state.name,
    state.ships.map((ship) => ship.clone()),
    state.antimatterSplitter,
    state.damageType
  );
}

function withHp(state: FleetState, hp: number[]): FleetState {
  return {
    ...state,
    ships: state.ships.map((ship, index) => {
      const clone = ship.clone();
      clone.resetDamage();
      const damage = clone.maxHP() - hp[index];
      if (damage > 0) clone.takeDamage(damage);
      return clone;
    }),
  };
}

function mergeBranches(branches: ExactBranch[]): ExactBranch[] {
  const merged = new Map<string, ExactBranch>();
  for (const branch of branches) {
    const key = branch.fleets
      .map((fleet) => `${fleet.name}:${fleetKey(fleet)}`)
      .join('|');
    const existing = merged.get(key);
    if (existing) {
      mergeOutcomeVariants(existing.outcomeVariants, branch.outcomeVariants);
    } else {
      merged.set(key, branch);
    }
  }
  return Array.from(merged.values());
}

// How a fleet fights from here on, whatever it is called.
function fleetKey(fleet: FleetState): string {
  const ships = fleet.ships
    .map((ship) => `${ship.configKey()}@${ship.remainingHP()}`)
    .join(',');
  return `${fleet.damageType}:${fleet.antimatterSplitter}:${ships}`;
}

function summarizeBranches(
  branches: ExactBranch[],
  names: string[],
  timeTaken: number,
  exactDiagnostics: ExactCombatDiagnostics
): ExactBattleResult {
  const lastFleetStanding = Object.fromEntries(
    names.map((name) => [name, 0])
  ) as Record<string, number>;
  const expectedSurvivorSums: Record<string, ShipCountByType> =
    Object.fromEntries(names.map((name) => [name, {}])) as Record<
      string,
      ShipCountByType
    >;
  const compositionMass = new Map<
    string,
    {
      probability: number;
      lastFleetStanding: string | null;
      survivors: Record<string, ShipCountByType>;
      destroyedShipsCreditedToFleet: DestroyedShipsCreditedToFleet;
      retreatedFromOnlyBattle: string[];
    }
  >();
  let drawPercentage = 0;

  for (const branch of branches) {
    const standingFleetName = branch.fleets[0]?.name ?? null;
    for (const variant of branch.outcomeVariants.values()) {
      const survivors = survivorsForNames(
        names,
        branch.fleets,
        variant.retreatedSurvivors
      );
      const survivorKey = shipCountMapKey(survivors);
      const compositionKey = `${survivorKey}||standing:${
        standingFleetName ?? 'draw'
      }||variant:${outcomeVariantKey(
        variant.destroyedShipsCreditedToFleet,
        variant.retreatedSurvivors,
        variant.retreatedFromOnlyBattle
      )}`;
      const existing = compositionMass.get(compositionKey);
      if (existing) {
        existing.probability += variant.probability;
      } else {
        compositionMass.set(compositionKey, {
          probability: variant.probability,
          lastFleetStanding: standingFleetName,
          survivors,
          destroyedShipsCreditedToFleet: variant.destroyedShipsCreditedToFleet,
          retreatedFromOnlyBattle: variant.retreatedFromOnlyBattle,
        });
      }

      if (branch.fleets.length === 0) {
        drawPercentage += variant.probability;
        continue;
      }

      const winner = branch.fleets[0];
      lastFleetStanding[winner.name] += variant.probability;
      const counts = livingShipCounts(winner.ships);
      for (const [type, count] of Object.entries(counts)) {
        const shipType = type as ShipType;
        expectedSurvivorSums[winner.name][shipType] =
          (expectedSurvivorSums[winner.name][shipType] ?? 0) +
          variant.probability * count!;
      }
    }
  }

  const expectedSurvivors = Object.fromEntries(
    names.map((name) => {
      const winProbability = lastFleetStanding[name];
      const sums = expectedSurvivorSums[name];
      if (winProbability === 0) return [name, {}];
      return [
        name,
        Object.fromEntries(
          Object.entries(sums).map(([type, count]) => [
            type,
            count! / winProbability,
          ])
        ),
      ];
    })
  ) as Record<string, ShipCountByType>;

  return {
    ok: true,
    lastFleetStanding,
    drawPercentage,
    expectedSurvivors,
    survivorDistribution: Array.from(compositionMass.values()).sort(
      (a, b) => b.probability - a.probability
    ),
    timeTaken,
    exactDiagnostics,
  };
}

function survivorsForNames(
  names: string[],
  fleets: FleetState[],
  retreatedSurvivors: Record<string, ShipCountByType>
): Record<string, ShipCountByType> {
  const survivors = Object.fromEntries(
    names.map((name) => [name, {}])
  ) as Record<string, ShipCountByType>;
  for (const fleet of fleets) {
    survivors[fleet.name] = livingShipCounts(fleet.ships);
  }
  for (const [fleetName, counts] of Object.entries(retreatedSurvivors)) {
    survivors[fleetName] = { ...counts };
  }
  return survivors;
}

function survivorCountsAtHp(
  ships: readonly Ship[],
  hp: readonly number[]
): ShipCountByType {
  const counts: ShipCountByType = {};
  for (let index = 0; index < ships.length; index++) {
    if ((hp[index] ?? 0) > 0) {
      const shipType = ships[index].type;
      counts[shipType] = (counts[shipType] ?? 0) + 1;
    }
  }
  return counts;
}

function livingShipCounts(ships: readonly Ship[]): ShipCountByType {
  const counts: ShipCountByType = {};
  for (const ship of ships) {
    if (ship.isAlive()) {
      counts[ship.type] = (counts[ship.type] ?? 0) + 1;
    }
  }
  return counts;
}

function destroyedShipCounts(
  before: ShipCountByType,
  after: ShipCountByType
): ShipCountByType {
  const destroyed: ShipCountByType = {};
  for (const shipType of Object.values(ShipType)) {
    const count = (before[shipType] ?? 0) - (after[shipType] ?? 0);
    if (count > 0) destroyed[shipType] = count;
  }
  return destroyed;
}

function retainLivingRemovedFleet(
  target: Record<string, ShipCountByType>,
  fleet: FleetState,
  hp: readonly number[]
): void {
  const counts = survivorCountsAtHp(fleet.ships, hp);
  if (shipCount(counts) > 0) target[fleet.name] = counts;
}

function advanceOutcomeVariants(
  variants: ReadonlyMap<string, OutcomeVariant>,
  destroyedInEngagement: DestroyedShipsCreditedToFleet,
  retreatedInEngagement: Record<string, ShipCountByType>,
  probability: number
): Map<string, OutcomeVariant> {
  const advanced = new Map<string, OutcomeVariant>();
  for (const variant of variants.values()) {
    const credits = cloneShipCounts(variant.destroyedShipsCreditedToFleet);
    const retreatedSurvivors = cloneShipCounts(variant.retreatedSurvivors);
    // A credit key marks a fleet that entered an earlier engagement, so a
    // fleet retreating now without one leaves its only battle.
    const retreatedFromOnlyBattle = [
      ...variant.retreatedFromOnlyBattle,
      ...Object.keys(retreatedInEngagement).filter(
        (fleetName) => !(fleetName in credits)
      ),
    ].sort();
    for (const [fleetName, destroyed] of Object.entries(
      destroyedInEngagement
    )) {
      const credited = credits[fleetName] ?? (credits[fleetName] = {});
      for (const [shipType, count] of Object.entries(destroyed)) {
        const type = shipType as ShipType;
        credited[type] = (credited[type] ?? 0) + count!;
      }
    }
    for (const [fleetName, counts] of Object.entries(retreatedInEngagement)) {
      retreatedSurvivors[fleetName] = { ...counts };
    }
    addOutcomeVariant(advanced, {
      probability: variant.probability * probability,
      destroyedShipsCreditedToFleet: credits,
      retreatedSurvivors,
      retreatedFromOnlyBattle,
    });
  }
  return advanced;
}

function mergeOutcomeVariants(
  target: Map<string, OutcomeVariant>,
  source: ReadonlyMap<string, OutcomeVariant>
): void {
  for (const variant of source.values()) {
    addOutcomeVariant(target, variant);
  }
}

function addOutcomeVariant(
  target: Map<string, OutcomeVariant>,
  variant: OutcomeVariant
): void {
  const key = outcomeVariantKey(
    variant.destroyedShipsCreditedToFleet,
    variant.retreatedSurvivors,
    variant.retreatedFromOnlyBattle
  );
  const existing = target.get(key);
  if (existing) {
    existing.probability += variant.probability;
  } else {
    target.set(key, variant);
  }
}

function cloneShipCounts(
  countsByFleet: Record<string, ShipCountByType>
): Record<string, ShipCountByType> {
  return Object.fromEntries(
    Object.entries(countsByFleet).map(([fleetName, counts]) => [
      fleetName,
      { ...counts },
    ])
  );
}

function outcomeVariantKey(
  credits: DestroyedShipsCreditedToFleet,
  retreatedSurvivors: Record<string, ShipCountByType>,
  retreatedFromOnlyBattle: readonly string[]
): string {
  return `${shipCountMapKey(credits)}||retreated:${shipCountMapKey(
    retreatedSurvivors
  )}||retreated-first:${retreatedFromOnlyBattle.join(',')}`;
}

function shipCountMapKey(
  countsByFleet: Record<string, ShipCountByType>
): string {
  return Object.entries(countsByFleet)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([fleetName, counts]) => {
      const shipCounts = Object.entries(counts)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([type, count]) => `${type}:${count}`)
        .join(',');
      return `${fleetName}=${shipCounts}`;
    })
    .join('|');
}

function shipCount(counts: ShipCountByType): number {
  return Object.values(counts).reduce(
    (total, count) => total + (count ?? 0),
    0
  );
}

function isOptimalFleet(fleet: Fleet): boolean {
  return fleet.getDamageType() === DamageType.OPTIMAL;
}
