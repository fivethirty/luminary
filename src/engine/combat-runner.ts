import { DamageType } from 'src/constants';
import type { CombatOutcomeSummary } from './combat-result';
import { simulateCombat } from './combat-simulator';
import { computeExactCombat } from './exact-combat';
import { Fleet } from './fleet';
import { DEFAULT_CAPS } from './win-probability-solver';

export type CombatRunResult = CombatOutcomeSummary & {
  tier: 'exact-optimal' | 'exact-dps' | 'monte-carlo-dps';
  timeTaken: number;
  /** How many battles were simulated, if the odds are an estimate. */
  iterations?: number;
};

// Tuned by measurement. Run `bun run benchmark:combat` before and after
// changing them.
//
// Both exact solves share the first limit. The second covers the whole run, and
// is only a cutoff: simulating normally reaches its full count first.
const EXACT_MILLIS = 600;
const MAX_MILLIS = 5_000;
const MONTE_CARLO_ITERATIONS = 5_000;
const EXACT_CAPS = { ...DEFAULT_CAPS, maxStates: 250_000 };

const DEFAULT_DEPENDENCIES = {
  now: Date.now,
  computeExact: computeExactCombat,
  simulate: simulateCombat,
};

/**
 * Solves the battle exactly with Max DPS targeting, then with Optimal if a
 * fleet asked for it and it finishes in the time left. Simulates only if the
 * first solve fails. Results are keyed by `Fleet.name`, so names must be unique.
 */
export function runCombat(
  fleets: Fleet[],
  dependencies: Partial<typeof DEFAULT_DEPENDENCIES> = {}
): CombatRunResult {
  const { now, computeExact, simulate } = {
    ...DEFAULT_DEPENDENCIES,
    ...dependencies,
  };
  const startedAt = now();
  const solve = (solvedFleets: Fleet[]) => {
    const maxMillis = startedAt + EXACT_MILLIS - now();
    if (maxMillis < 1) return null;
    const result = computeExact(solvedFleets, { ...EXACT_CAPS, maxMillis });
    return result.ok ? result.summary : null;
  };
  const finish = (
    summary: CombatOutcomeSummary,
    tier: CombatRunResult['tier']
  ) => ({ ...summary, tier, timeTaken: now() - startedAt });

  const dpsFleets = fleets.map(withoutOptimal);
  const dps = solve(dpsFleets);
  if (!dps) {
    const deadline = startedAt + MAX_MILLIS;
    return finish(
      simulate(dpsFleets, MONTE_CARLO_ITERATIONS, { deadline, now }),
      'monte-carlo-dps'
    );
  }
  const optimal = fleets.some(isOptimal) ? solve(fleets) : null;
  return optimal ? finish(optimal, 'exact-optimal') : finish(dps, 'exact-dps');
}

function isOptimal(fleet: Fleet): boolean {
  return fleet.getDamageType() === DamageType.OPTIMAL;
}

function withoutOptimal(fleet: Fleet): Fleet {
  return new Fleet(
    fleet.name,
    fleet.getRoster().map((ship) => ship.clone()),
    fleet.antimatterSplitter,
    isOptimal(fleet) ? DamageType.DPS : fleet.getDamageType()
  );
}
