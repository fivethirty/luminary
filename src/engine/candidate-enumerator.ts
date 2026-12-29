import { Ship, Shot } from './ship';
import { sortShotsForAssignment } from './abstract-damage-planner';

type Candidate = {
  damageAssignments: number[];
  // Equal codes are the same resulting fleet state.
  stateCode: number;
};

type EnumerationLimits = {
  maxCandidates?: number;
  maxNodes?: number;
  shouldAbort?: () => boolean;
};

const DEFAULT_MAX_CANDIDATES = 200;
const DEFAULT_MAX_NODES = 50_000;

/**
 * Every distinct result of assigning `shots` to `ships`. Every shot that can
 * hit must be used. Returns null past the given limits.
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

  const canDamage: number[][] = sortedShots.map((shot) =>
    ships.map((ship) => (ship.shotHits(shot) ? shot.damage : 0))
  );

  if (!canDamage.some((row) => row.some((dmg) => dmg > 0))) {
    return [];
  }

  const remainingHp = ships.map((ship) => ship.remainingHP());

  const candidates = new Map<number, Candidate>();
  // The same state at the same shot leads to the same results.
  const visited = new Set<number>();
  const assignments = new Array<number>(ships.length).fill(0);
  let nodes = 0;
  let aborted = false;

  // A state is how many ships of each configuration are left at each HP. It
  // uses HP left, not damage dealt, because identical ships can start at
  // different HP.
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
    // Checking the clock every time is slow.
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
