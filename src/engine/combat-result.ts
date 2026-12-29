import type { Ship, ShipType } from './ship';

export type ShipCountByType = Partial<Record<ShipType, number>>;

/**
 * Enemy hulls destroyed in engagements involving each fleet. This is tracked
 * at engagement boundaries rather than per shot: every hull lost by one side
 * is credited to the opposing fleet in that engagement.
 */
export type DestroyedShipsCreditedToFleet = Record<string, ShipCountByType>;

type CombatSurvivorDistributionEntry = {
  probability: number;
  /** Fleet that retained the sector; null means no fleet remained. */
  lastFleetStanding?: string | null;
  /** Every living hull, including fleets that retreated from an engagement. */
  survivors: Record<string, ShipCountByType>;
  destroyedShipsCreditedToFleet: DestroyedShipsCreditedToFleet;
  /**
   * Fleets removed from the sector alive (the stalemate retreat, or the sampled
   * round cap) by the only engagement they fought in this outcome. The Retreat
   * Penalty costs them the participation reputation draw; a fleet that fought
   * an earlier engagement keeps it.
   */
  retreatedFromOnlyBattle: string[];
};

/** What a battle comes to, whether solved exactly or simulated. */
export type CombatOutcomeSummary = {
  lastFleetStanding: Record<string, number>;
  drawPercentage: number;
  expectedSurvivors: Record<string, ShipCountByType>;
  survivorDistribution: CombatSurvivorDistributionEntry[];
};

export function livingShipCounts(ships: readonly Ship[]): ShipCountByType {
  const counts: ShipCountByType = {};
  for (const ship of ships) {
    if (ship.isAlive()) counts[ship.type] = (counts[ship.type] ?? 0) + 1;
  }
  return counts;
}

/** The same key for the same counts, whatever order they were added in. */
export function shipCountMapKey(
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

type Outcome = Omit<CombatSurvivorDistributionEntry, 'probability'>;

/** Adds up the ways a battle can end. */
export class OutcomeTally {
  private readonly tallied = new Map<
    string,
    { outcome: Outcome; weight: number }
  >();

  constructor(private readonly fleetNames: readonly string[]) {}

  add(outcome: Outcome, weight: number) {
    const key = [
      outcome.lastFleetStanding ?? '',
      shipCountMapKey(outcome.survivors),
      shipCountMapKey(outcome.destroyedShipsCreditedToFleet),
      outcome.retreatedFromOnlyBattle.join(','),
    ].join('||');
    const existing = this.tallied.get(key);
    if (existing) existing.weight += weight;
    else this.tallied.set(key, { outcome, weight });
  }

  /** `total` is the weight of everything added. */
  summary(total: number): CombatOutcomeSummary {
    const entries = Array.from(this.tallied.values());
    const wins: Record<string, number> = {};
    const expectedSurvivors: Record<string, ShipCountByType> = {};
    for (const name of this.fleetNames) {
      const won = entries.filter((e) => e.outcome.lastFleetStanding === name);
      const winWeight = sumWeights(won);
      const survivors: ShipCountByType = {};
      for (const { outcome, weight } of won) {
        for (const [key, count] of Object.entries(outcome.survivors[name])) {
          const type = key as ShipType;
          survivors[type] =
            (survivors[type] ?? 0) + (weight * count) / winWeight;
        }
      }
      wins[name] = winWeight / total;
      expectedSurvivors[name] = survivors;
    }
    const draws = entries.filter((e) => e.outcome.lastFleetStanding === null);
    return {
      lastFleetStanding: wins,
      drawPercentage: sumWeights(draws) / total,
      expectedSurvivors,
      survivorDistribution: entries
        .map(({ outcome, weight }) => ({
          ...outcome,
          probability: weight / total,
        }))
        .sort((a, b) => b.probability - a.probability),
    };
  }
}

function sumWeights(entries: readonly { weight: number }[]): number {
  return entries.reduce((total, { weight }) => total + weight, 0);
}
