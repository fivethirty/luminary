import { ShipType } from '@calc/ship';
import type { FactionId } from '@game/factions';

/** What the costs need to know about a fleet. */
interface ImpactFleet {
  id: string;
  factionId?: FactionId;
  shipTypes: readonly { type: ShipType; quantity: number }[];
}

/** One way the battle can end: each fleet's surviving ships, by fleet id. */
export interface SurvivorDistributionEntry {
  probability: number;
  survivors: Record<string, Record<string, number>>;
}

const STANDARD_SHIP_RESOURCE_COSTS: Readonly<
  Partial<Record<ShipType, number>>
> = {
  [ShipType.Interceptor]: 3,
  [ShipType.Cruiser]: 5,
  [ShipType.Dreadnought]: 8,
  [ShipType.Orbital]: 4,
  [ShipType.Starbase]: 3,
};

/** Species-board build costs that differ from the standard player board. */
export const FACTION_SHIP_RESOURCE_COST_OVERRIDES: FactionShipResourceCostOverrides =
  {
    mechanema: {
      [ShipType.Interceptor]: 2,
      [ShipType.Cruiser]: 4,
      [ShipType.Dreadnought]: 7,
      [ShipType.Orbital]: 3,
      [ShipType.Starbase]: 2,
    },
    'rho-indi': {
      [ShipType.Interceptor]: 4,
      [ShipType.Cruiser]: 6,
      [ShipType.Dreadnought]: 9,
      [ShipType.Orbital]: 5,
      [ShipType.Starbase]: 4,
    },
    exiles: {
      [ShipType.Orbital]: 5,
    },
  };

export const SHIP_REPUTATION_VALUES: Readonly<Record<ShipType, number>> = {
  [ShipType.Interceptor]: 1,
  [ShipType.Cruiser]: 2,
  [ShipType.Dreadnought]: 3,
  [ShipType.Starbase]: 1,
  [ShipType.Orbital]: 1,
  [ShipType.Ancient]: 1,
  [ShipType.Guardian]: 2,
  [ShipType.GCDS]: 3,
};

type ShipResourceCosts = Readonly<Partial<Record<ShipType, number>>>;

type FactionShipResourceCostOverrides = Readonly<
  Partial<Record<FactionId, ShipResourceCosts>>
>;

interface MaterialLossOptions {
  /**
   * Overrides only the listed hulls for a faction. Other hulls retain their
   * standard costs, and the override never changes which hulls are legal.
   */
  factionCostOverrides?: FactionShipResourceCostOverrides;
}

interface MaterialLossDistributionEntry {
  resourcesLost: number;
  probability: number;
}

export interface FleetMaterialLossSummary {
  totalCost: number;
  expectedRemainingCost: number | null;
  expectedLostCost: number | null;
  lossDistribution: MaterialLossDistributionEntry[];
}

/**
 * Computes fleet value and losses from terminal survivor outcomes. Fleets that
 * contain an unpriced hull (currently NPC fleets) are omitted rather than
 * presenting their combat strength as zero resources.
 */
export function calculateMaterialLosses(
  fleets: readonly ImpactFleet[],
  survivorDistribution: readonly SurvivorDistributionEntry[],
  options: MaterialLossOptions = {
    factionCostOverrides: FACTION_SHIP_RESOURCE_COST_OVERRIDES,
  }
): Record<string, FleetMaterialLossSummary> {
  const outcomes = positiveProbabilityOutcomes(survivorDistribution);
  const probabilityMass = outcomes.reduce(
    (sum, outcome) => sum + outcome.probability,
    0
  );
  const summaries: Record<string, FleetMaterialLossSummary> = {};

  for (const fleet of fleets) {
    const costs = costsForFleet(fleet, options.factionCostOverrides);
    const initialCounts = shipCounts(fleet);
    if (
      initialCounts.size === 0 ||
      [...initialCounts.keys()].some((type) => costs[type] === undefined)
    ) {
      continue;
    }

    const totalCost = compositionCost(initialCounts, costs);
    if (probabilityMass === 0) {
      summaries[fleet.id] = {
        totalCost,
        expectedRemainingCost: null,
        expectedLostCost: null,
        lossDistribution: [],
      };
      continue;
    }

    const probabilityByLoss = new Map<number, number>();
    let weightedRemainingCost = 0;
    for (const outcome of outcomes) {
      const remainingCost = survivorCost(
        outcome.survivors[fleet.id],
        initialCounts,
        costs
      );
      const resourcesLost = totalCost - remainingCost;
      weightedRemainingCost += outcome.probability * remainingCost;
      probabilityByLoss.set(
        resourcesLost,
        (probabilityByLoss.get(resourcesLost) ?? 0) + outcome.probability
      );
    }

    const expectedRemainingCost = weightedRemainingCost / probabilityMass;
    summaries[fleet.id] = {
      totalCost,
      expectedRemainingCost,
      expectedLostCost: totalCost - expectedRemainingCost,
      lossDistribution: [...probabilityByLoss.entries()]
        .map(([resourcesLost, probability]) => ({
          resourcesLost,
          probability: probability / probabilityMass,
        }))
        .sort((a, b) => a.resourcesLost - b.resourcesLost),
    };
  }

  return summaries;
}

type ReputationDrawCount = 0 | 1 | 2 | 3 | 4 | 5;
type PositiveReputationDrawCount = Exclude<ReputationDrawCount, 0>;

type ReputationDrawProbabilities = Record<PositiveReputationDrawCount, number> &
  Partial<Record<0, number>>;

interface FleetReputationDrawSummary {
  probabilityByDrawCount: ReputationDrawProbabilities;
  expectedDraws: number;
}

/**
 * `destroyedShipsCreditedToFleet` holds everything destroyed in engagements
 * involving each fleet. A fleet without an entry never reached an engagement.
 */
export interface ReputationSurvivorDistributionEntry extends SurvivorDistributionEntry {
  destroyedShipsCreditedToFleet: Record<
    string,
    Partial<Record<ShipType, number>>
  >;
  /** Fleets removed alive by the only engagement they fought (see engine). */
  retreatedFromOnlyBattle: string[];
}

export type ReputationDrawDistributionResult =
  | {
      available: true;
      byFleet: Record<string, FleetReputationDrawSummary>;
    }
  | {
      available: false;
      reason: 'no-outcomes';
    };

/**
 * Calculates reputation tile draws for every fleet in the combat setup.
 *
 * Rules assumption: participation is one draw, destroyed hull reputation is
 * added one-for-one, and the combined total is capped at five draws. A fleet
 * that never reaches an engagement receives zero draws for that outcome, and a
 * fleet that retreated from the only battle it fought loses the participation
 * draw: the Retreat Penalty (RB p.21; FAQ p.30), after the retreat the Stalemate
 * rule requires (RB p.20). One tile covers participating in "one or more
 * battles", so a fleet that fought an earlier battle keeps it.
 */
export function calculateReputationDrawDistributions(
  fleets: readonly ImpactFleet[],
  survivorDistribution: readonly ReputationSurvivorDistributionEntry[]
): ReputationDrawDistributionResult {
  const outcomes = positiveProbabilityOutcomes(survivorDistribution);
  const probabilityMass = outcomes.reduce(
    (sum, outcome) => sum + outcome.probability,
    0
  );
  if (probabilityMass === 0) {
    return { available: false, reason: 'no-outcomes' };
  }

  const probabilityByFleet = new Map<string, ReputationDrawProbabilities>(
    fleets.map((fleet) => [fleet.id, emptyReputationDrawProbabilities()])
  );

  for (const outcome of outcomes) {
    for (const fleet of fleets) {
      const destroyed = outcome.destroyedShipsCreditedToFleet[fleet.id];
      const draws = destroyed
        ? reputationDrawCount(
            destroyed,
            !outcome.retreatedFromOnlyBattle.includes(fleet.id)
          )
        : 0;
      const probabilities = probabilityByFleet.get(fleet.id)!;
      probabilities[draws] = (probabilities[draws] ?? 0) + outcome.probability;
    }
  }

  const byFleet: Record<string, FleetReputationDrawSummary> = {};
  for (const fleet of fleets) {
    const probabilities = probabilityByFleet.get(fleet.id)!;
    for (const drawCount of reputationDrawCounts()) {
      probabilities[drawCount] =
        (probabilities[drawCount] ?? 0) / probabilityMass;
    }
    const probabilityByDrawCount: ReputationDrawProbabilities = {
      ...probabilities,
    };
    if (probabilityByDrawCount[0] === 0) {
      delete probabilityByDrawCount[0];
    }
    byFleet[fleet.id] = {
      probabilityByDrawCount,
      expectedDraws: reputationDrawCounts().reduce<number>(
        (sum, drawCount) => sum + drawCount * (probabilities[drawCount] ?? 0),
        0
      ),
    };
  }

  return { available: true, byFleet };
}

function costsForFleet(
  fleet: ImpactFleet,
  overrides: FactionShipResourceCostOverrides | undefined
): ShipResourceCosts {
  const factionOverrides = fleet.factionId
    ? overrides?.[fleet.factionId]
    : undefined;
  return {
    ...STANDARD_SHIP_RESOURCE_COSTS,
    ...factionOverrides,
  };
}

function shipCounts(fleet: ImpactFleet): Map<ShipType, number> {
  const counts = new Map<ShipType, number>();
  for (const shipType of fleet.shipTypes) {
    const quantity = nonNegativeFinite(shipType.quantity);
    if (quantity === 0) continue;
    counts.set(shipType.type, (counts.get(shipType.type) ?? 0) + quantity);
  }
  return counts;
}

function compositionCost(
  counts: ReadonlyMap<ShipType, number>,
  costs: ShipResourceCosts
): number {
  let cost = 0;
  for (const [type, count] of counts) {
    cost += count * costs[type]!;
  }
  return cost;
}

function survivorCost(
  survivors: Record<string, number> | undefined,
  initialCounts: ReadonlyMap<ShipType, number>,
  costs: ShipResourceCosts
): number {
  let cost = 0;
  for (const [type, initialCount] of initialCounts) {
    const survivorCount = Math.min(
      initialCount,
      nonNegativeFinite(survivors?.[type])
    );
    cost += survivorCount * costs[type]!;
  }
  return cost;
}

function reputationDrawCount(
  destroyed: Partial<Record<ShipType, number>>,
  participation: boolean
): ReputationDrawCount {
  let destroyedReputation = 0;
  for (const [type, count] of Object.entries(destroyed)) {
    destroyedReputation +=
      SHIP_REPUTATION_VALUES[type as ShipType] * nonNegativeFinite(count);
  }
  return Math.min(
    5,
    (participation ? 1 : 0) + Math.floor(destroyedReputation)
  ) as ReputationDrawCount;
}

function positiveProbabilityOutcomes<T extends { probability: number }>(
  outcomes: readonly T[]
): T[] {
  return outcomes.filter(
    (outcome) => Number.isFinite(outcome.probability) && outcome.probability > 0
  );
}

function nonNegativeFinite(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value) ? Math.max(0, value) : 0;
}

function emptyReputationDrawProbabilities(): Record<
  PositiveReputationDrawCount,
  number
> &
  Record<0, number> {
  return { 0: 0, 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
}

function reputationDrawCounts(): ReputationDrawCount[] {
  return [0, 1, 2, 3, 4, 5];
}
