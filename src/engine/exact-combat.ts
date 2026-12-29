import { DamageType } from 'src/constants';
import { Fleet } from './fleet';
import { Ship, ShipType } from './ship';
import {
  type CombatOutcomeSummary,
  type DestroyedShipsCreditedToFleet,
  livingShipCounts,
  OutcomeTally,
  type ShipCountByType,
  shipCountMapKey,
} from './combat-result';
import { BattleModel, Role } from './battle-state';
import {
  DEFAULT_CAPS,
  SolverCaps,
  TerminalDistributionResult,
  WinProbabilitySolver,
} from './win-probability-solver';

const MULTI_EXACT_RESIDUAL_TOLERANCE = 1e-9;

type ExactBattleResult =
  | { ok: true; summary: CombatOutcomeSummary; engagementSolves: number }
  | { ok: false; reason: string };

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
  let engagementSolves = 0;
  const models = new Map<string, BattleModel>();
  const engagementCache = new Map<string, TerminalDistributionResult>();
  const fail = (reason: string): ExactBattleResult => ({ ok: false, reason });

  if (fleets.length < 2) {
    return fail('exact combat requires at least two fleets');
  }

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
      if (remainingMillis <= 0) {
        return fail('time budget exceeded');
      }

      const lastIndex = branch.fleets.length - 1;
      const secondLastIndex = branch.fleets.length - 2;
      const defenderState = branch.fleets[secondLastIndex];
      const attackerState = branch.fleets[lastIndex];
      const engagement = `${fleetKey(defenderState)}|${fleetKey(attackerState)}`;
      let solved = engagementCache.get(engagement);
      if (!solved) {
        engagementSolves++;
        solved = solveEngagement(
          defenderState,
          attackerState,
          { ...caps, maxMillis: remainingMillis },
          models
        );
        engagementCache.set(engagement, solved);
      }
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

  return {
    ok: true,
    summary: summarizeBranches(fleets, branches),
    engagementSolves,
  };
}

function solveEngagement(
  defender: FleetState,
  attacker: FleetState,
  caps: SolverCaps,
  models: Map<string, BattleModel>
): TerminalDistributionResult {
  // The sides that choose their own targets.
  const decisionRoles: Role[] = [];
  if (attacker.damageType === DamageType.OPTIMAL) decisionRoles.push('A');
  if (defender.damageType === DamageType.OPTIMAL) decisionRoles.push('D');
  // A fleet can start an engagement with many different survivors. They share
  // one model, because it works for any HP.
  const key = `${rosterKey(defender)}|${rosterKey(attacker)}`;
  const model =
    models.get(key) ??
    new BattleModel(
      attacker.ships,
      defender.ships,
      attacker.antimatterSplitter,
      defender.antimatterSplitter,
      attacker.damageType,
      defender.damageType
    );
  models.set(key, model);
  return new WinProbabilitySolver(model, {
    perspective: decisionRoles[0] ?? 'A',
    assignments: decisionRoles.length > 0 ? 'minimax' : 'policy',
    decisionRoles,
    caps,
    start: { hpA: hpOf(attacker), hpB: hpOf(defender), slot: 0 },
  }).solveTerminalDistribution();
}

function fleetStateFromFleet(fleet: Fleet): FleetState {
  return {
    name: fleet.name,
    ships: fleet.getRoster().map((ship) => ship.clone()),
    antimatterSplitter: fleet.antimatterSplitter,
    damageType: fleet.getDamageType(),
  };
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
  return `${rosterKey(fleet)}@${hpOf(fleet)}`;
}

function rosterKey(fleet: FleetState): string {
  const ships = fleet.ships.map((ship) => ship.configKey());
  return `${fleet.damageType}:${fleet.antimatterSplitter}:${ships}`;
}

function hpOf(fleet: FleetState): number[] {
  return fleet.ships.map((ship) => ship.remainingHP());
}

function summarizeBranches(
  fleets: readonly Fleet[],
  branches: readonly ExactBranch[]
): CombatOutcomeSummary {
  const names = fleets.map((fleet) => fleet.name);
  const tally = new OutcomeTally(names);
  for (const branch of branches) {
    const winner = branch.fleets.at(0);
    for (const variant of branch.outcomeVariants.values()) {
      const survivors: Record<string, ShipCountByType> = Object.fromEntries(
        names.map((name) => [name, variant.retreatedSurvivors[name] ?? {}])
      );
      if (winner) survivors[winner.name] = livingShipCounts(winner.ships);
      tally.add(
        {
          lastFleetStanding: winner?.name ?? null,
          survivors,
          destroyedShipsCreditedToFleet: variant.destroyedShipsCreditedToFleet,
          retreatedFromOnlyBattle: variant.retreatedFromOnlyBattle,
        },
        variant.probability
      );
    }
  }
  // Probabilities already add up to 1.
  return tally.summary(1);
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

function shipCount(counts: ShipCountByType): number {
  return Object.values(counts).reduce(
    (total, count) => total + (count ?? 0),
    0
  );
}
