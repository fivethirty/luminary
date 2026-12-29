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
// Both exact solves share the first limit. The second is only a cutoff:
// simulating normally reaches its full count first.
const EXACT_MILLIS = 600;
const SIMULATE_MILLIS = 5_000;
const MONTE_CARLO_ITERATIONS = 5_000;
const EXACT_CAPS = { ...DEFAULT_CAPS, maxStates: 250_000 };

const DEFAULT_DEPENDENCIES = {
  now: Date.now,
  computeExact: computeExactCombat,
  simulate: simulateCombat,
};

type Dependencies = Partial<typeof DEFAULT_DEPENDENCIES>;

/**
 * Solves the battle exactly with Max DPS targeting, then with Optimal if a
 * fleet asked for it and it finishes in the time left. Returns null if the
 * first solve fails. Results are keyed by `Fleet.name`, so names must be unique.
 */
export function solveCombat(
  fleets: Fleet[],
  dependencies: Dependencies = {}
): CombatRunResult | null {
  const { now, computeExact } = { ...DEFAULT_DEPENDENCIES, ...dependencies };
  const startedAt = now();
  const solve = (
    solvedFleets: Fleet[],
    tier: CombatRunResult['tier']
  ): CombatRunResult | null => {
    const maxMillis = startedAt + EXACT_MILLIS - now();
    if (maxMillis < 1) return null;
    const result = computeExact(solvedFleets, { ...EXACT_CAPS, maxMillis });
    return result.ok
      ? { ...result.summary, tier, timeTaken: now() - startedAt }
      : null;
  };

  const dps = solve(fleets.map(withoutOptimal), 'exact-dps');
  if (!dps || !fleets.some(isOptimal)) return dps;
  return solve(fleets, 'exact-optimal') ?? dps;
}

/** Estimates the odds by simulating, with Max DPS in place of Optimal. */
export function estimateCombat(
  fleets: Fleet[],
  dependencies: Dependencies = {}
): CombatRunResult {
  const { now, simulate } = { ...DEFAULT_DEPENDENCIES, ...dependencies };
  const startedAt = now();
  const summary = simulate(fleets.map(withoutOptimal), MONTE_CARLO_ITERATIONS, {
    deadline: startedAt + SIMULATE_MILLIS,
    now,
  });
  return {
    ...summary,
    tier: 'monte-carlo-dps',
    timeTaken: now() - startedAt,
  };
}

/** Estimates only if solving fails. The browser starts both at once instead. */
export function runCombat(
  fleets: Fleet[],
  dependencies: Dependencies = {}
): CombatRunResult {
  return (
    solveCombat(fleets, dependencies) ?? estimateCombat(fleets, dependencies)
  );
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
