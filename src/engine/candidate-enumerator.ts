import { Ship, Shot } from './ship';
import { sortShotsForAssignment } from './abstract-damage-planner';

type Candidate = {
  // Parallel to the `ships` array passed to enumerateCandidates.
  damageAssignments: number[];
  // Equal codes are the same resulting fleet state.
  stateCode: number;
};

type EnumerationLimits = {
  maxCandidates?: number;
  maxNodes?: number;
  // Exact-combat callers use this to share the solver's wall-clock deadline
  // with a potentially large assignment search.
  shouldAbort?: () => boolean;
};

const DEFAULT_MAX_CANDIDATES = 200;
const DEFAULT_MAX_NODES = 50_000;

/**
 * Enumerates every distinct successor state reachable by assigning `shots` to
 * `ships`, deduplicated by the resulting multiset of (config, remaining HP).
 *
 * Mirrors the recursion in BinnedDamageAssignmentHelper's solver, but collects
 * distinct outcomes instead of maximizing a score. Like that solver it has no
 * "discard this shot" branch: every shot is assigned to some ship it can hit
 * (a shot that can hit nothing is skipped).
 *
 * Returns `null` when the search exceeds the given limits, signalling the
 * caller to fall back to a cheaper planner. Returns `[]` when no shot can
 * damage any ship.
 */
export function enumerateCandidates(
  shots: Shot[],
  ships: Ship[],
  limits: EnumerationLimits = {}
): Candidate[] | null {
  const maxCandidates = limits.maxCandidates ?? DEFAULT_MAX_CANDIDATES;
  const maxNodes = limits.maxNodes ?? DEFAULT_MAX_NODES;
  const shouldAbort = limits.shouldAbort;

  if (shouldAbort?.()) return null;
  if (ships.length === 0 || shots.length === 0) {
    return [];
  }

  const sortedShots = sortShotsForAssignment(shots);

  // canDamage[shotIdx][shipIdx] = damage this shot deals to that ship, or 0.
  const canDamage: number[][] = sortedShots.map((shot) =>
    ships.map((ship) => (ship.shotHits(shot) ? shot.damage : 0))
  );

  // If no shot can reach any ship, there is no decision to make.
  if (!canDamage.some((row) => row.some((dmg) => dmg > 0))) {
    return [];
  }

  const remainingHp = ships.map((ship) => ship.remainingHP());

  const candidates = new Map<number, Candidate>();
  // Prunes permutation-equivalent branches: two partial assignments that reach
  // the same partial state from the same shot index have identical subtrees.
  const visited = new Set<number>();
  const assignments = new Array<number>(ships.length).fill(0);
  let nodes = 0;
  let aborted = false;

  // Identical ships are interchangeable, so a state is how many ships of each
  // configuration are left at each HP, packed into one number. It uses the HP
  // left rather than the damage dealt, because ships of one configuration can
  // start at different HP. Overkill counts as 0 HP.
  const groups = new Map<string, { count: number; maxHp: number }>();
  ships.forEach((ship, i) => {
    const group = groups.get(ship.configKey()) ?? { count: 0, maxHp: 0 };
    group.count++;
    group.maxHp = Math.max(group.maxHp, remainingHp[i]);
    groups.set(ship.configKey(), group);
  });
  const weightsByConfig = new Map<string, number[]>();
  let states = 1;
  for (const [key, { count, maxHp }] of groups) {
    const weights = [0];
    for (let hp = 1; hp <= maxHp; hp++) {
      weights.push(states);
      states *= count + 1;
    }
    weightsByConfig.set(key, weights);
  }
  // Too many states to number, so far too many to solve.
  if (states * sortedShots.length > Number.MAX_SAFE_INTEGER) return null;
  const weights = ships.map((ship) => weightsByConfig.get(ship.configKey())!);
  const stateCode = (): number => {
    let code = 0;
    for (let i = 0; i < ships.length; i++) {
      code += weights[i][Math.max(0, remainingHp[i] - assignments[i])];
    }
    return code;
  };

  const recurse = (shotIdx: number): void => {
    if (aborted) return;
    if (++nodes > maxNodes) {
      aborted = true;
      return;
    }
    // Checking the clock on every recursive node is measurable in this hot
    // path. Sampling it every 64 nodes still bounds the uninterruptible work
    // while keeping ordinary candidate enumeration cheap.
    if ((nodes & 0x3f) === 0 && shouldAbort?.()) {
      aborted = true;
      return;
    }

    if (shotIdx === sortedShots.length) {
      const code = stateCode();
      if (!candidates.has(code)) {
        if (candidates.size >= maxCandidates) {
          aborted = true;
          return;
        }
        candidates.set(code, {
          damageAssignments: assignments.slice(),
          stateCode: code,
        });
      }
      return;
    }

    const visit = stateCode() * sortedShots.length + shotIdx;
    if (visited.has(visit)) return;
    visited.add(visit);

    const row = canDamage[shotIdx];
    let anyTarget = false;
    for (let shipIdx = 0; shipIdx < row.length; shipIdx++) {
      const dmg = row[shipIdx];
      if (dmg === 0) continue;
      anyTarget = true;
      assignments[shipIdx] += dmg;
      recurse(shotIdx + 1);
      assignments[shipIdx] -= dmg;
      if (aborted) return;
    }

    // A shot that can hit nothing is simply skipped (no discard semantics).
    if (!anyTarget) {
      recurse(shotIdx + 1);
    }
  };

  recurse(0);

  if (aborted) {
    return null;
  }

  return Array.from(candidates.values());
}
