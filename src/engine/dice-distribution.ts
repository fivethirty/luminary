import { DICE_VALUES } from 'src/constants';
import { riftDamage, rollHits } from './battle-rules';
import { Ship, Shot, WEAPON_TYPES, WeaponDamage } from './ship';

// One result of all the dice in a slot. Rolls that hit the same ships count as
// one.
export type SlotOutcome = {
  prob: number;
  shots: Shot[];
  selfDamage: number;
};

type DieClass = { prob: number; shots: Shot[]; selfDamage: number };

type DieGroup = { count: number; classes: DieClass[] };

type AbortCheck = (force?: boolean) => boolean;

const ABORT_CHECK_INTERVAL = 128;

function makeAbortCheck(shouldAbort?: () => boolean): AbortCheck {
  let workSinceCheck = 0;
  return (force = false): boolean => {
    if (!shouldAbort) return false;
    workSinceCheck++;
    if (!force && workSinceCheck < ABORT_CHECK_INTERVAL) return false;
    workSinceCheck = 0;
    return shouldAbort();
  };
}

function weaponDieClasses(
  computers: number,
  damage: number,
  splitter: boolean,
  shieldSet: number[]
): DieClass[] {
  const bySignature = new Map<string, number[]>();
  for (let roll = 1; roll <= DICE_VALUES.NUM_SIDES; roll++) {
    const signature = shieldSet
      .map((s) => (rollHits(roll, computers, s) ? '1' : '0'))
      .join('');
    const rolls = bySignature.get(signature);
    if (rolls) {
      rolls.push(roll);
    } else {
      bySignature.set(signature, [roll]);
    }
  }

  const classes: DieClass[] = [];
  for (const [signature, rolls] of bySignature) {
    const prob = rolls.length / DICE_VALUES.NUM_SIDES;
    if (!signature.includes('1')) {
      classes.push({ prob, shots: [], selfDamage: 0 });
      continue;
    }
    // Any roll in the class hits the same ships.
    const roll = Math.min(...rolls);
    const shots: Shot[] =
      splitter && damage > 1
        ? Array.from({ length: damage }, () => ({ roll, computers, damage: 1 }))
        : [{ roll, computers, damage }];
    classes.push({ prob, shots, selfDamage: 0 });
  }
  return classes;
}

function riftDieClasses(): DieClass[] {
  const classes: DieClass[] = [];
  const prob = 1 / DICE_VALUES.NUM_SIDES;
  let missProb = 0;
  for (let roll = 1; roll <= DICE_VALUES.NUM_SIDES; roll++) {
    const { selfDamage, targetDamage } = riftDamage(roll);
    if (selfDamage === 0 && targetDamage === 0) {
      missProb += prob;
      continue;
    }
    const shots: Shot[] =
      targetDamage > 0
        ? [{ roll: DICE_VALUES.HIT, computers: 0, damage: targetDamage }]
        : [];
    classes.push({ prob, shots, selfDamage });
  }
  return [{ prob: missProb, shots: [], selfDamage: 0 }, ...classes];
}

// Every mix of results from `count` identical dice.
function multisetOutcomeCount(
  dieCount: number,
  classCount: number,
  limit: number
): number | null {
  if (classCount <= 1 || dieCount === 0) return 1;

  // C(dieCount + classCount - 1, classCount - 1), stopping once past the limit.
  const choose = Math.min(classCount - 1, dieCount);
  const total = dieCount + classCount - 1;
  let result = 1;
  for (let i = 1; i <= choose; i++) {
    result = (result * (total - choose + i)) / i;
    if (!Number.isFinite(result) || result > limit) return null;
  }
  return result;
}

function expandGroup(
  group: DieGroup,
  maxOutcomes: number,
  abortCheck: AbortCheck
): DieClass[] | null {
  const { count, classes } = group;
  if (multisetOutcomeCount(count, classes.length, maxOutcomes) === null) {
    return null;
  }
  if (classes.length === 0) {
    return [{ prob: 1, shots: [], selfDamage: 0 }];
  }
  if (classes.length === 1) {
    const cls = classes[0];
    const shots = repeatShots(cls.shots, count, abortCheck);
    if (shots === null) return null;
    return [
      {
        prob: Math.pow(cls.prob, count),
        shots,
        selfDamage: cls.selfDamage * count,
      },
    ];
  }
  const results: DieClass[] = [];
  let aborted = false;

  const recurse = (
    classIdx: number,
    remaining: number,
    prob: number,
    multinomial: number,
    shots: Shot[],
    self: number
  ) => {
    if (aborted) return;
    if (abortCheck()) {
      aborted = true;
      return;
    }
    if (classIdx === classes.length - 1) {
      if (results.length >= maxOutcomes) {
        aborted = true;
        return;
      }
      const n = remaining;
      const cls = classes[classIdx];
      const p = prob * Math.pow(cls.prob, n);
      const coeff = multinomial / factorial(n);
      const repeatedShots = repeatShots(cls.shots, n, abortCheck);
      if (repeatedShots === null) {
        aborted = true;
        return;
      }
      const allShots = shots.concat(repeatedShots);
      results.push({
        prob: p * coeff,
        shots: allShots,
        selfDamage: self + cls.selfDamage * n,
      });
      return;
    }
    const cls = classes[classIdx];
    for (let n = 0; n <= remaining; n++) {
      const repeatedShots = repeatShots(cls.shots, n, abortCheck);
      if (repeatedShots === null) {
        aborted = true;
        return;
      }
      recurse(
        classIdx + 1,
        remaining - n,
        prob * Math.pow(cls.prob, n),
        multinomial / factorial(n),
        shots.concat(repeatedShots),
        self + cls.selfDamage * n
      );
      if (aborted) return;
    }
  };

  recurse(0, count, 1, factorial(count), [], 0);
  return aborted ? null : results;
}

function repeatShots(
  shots: Shot[],
  n: number,
  abortCheck: AbortCheck
): Shot[] | null {
  if (n === 0 || shots.length === 0) return [];
  const out: Shot[] = [];
  for (let i = 0; i < n; i++) {
    if (abortCheck()) return null;
    for (const shot of shots) out.push({ ...shot });
  }
  return out;
}

const FACTORIALS = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800];
function factorial(n: number): number {
  if (n < FACTORIALS.length) return FACTORIALS[n];
  let f = FACTORIALS[FACTORIALS.length - 1];
  for (let i = FACTORIALS.length; i <= n; i++) f *= i;
  return f;
}

/** Null past `maxOutcomes`, or if told to abort. */
export function enumerateSlotOutcomes(
  shooters: Ship[],
  missilePhase: boolean,
  enemyShields: number[],
  antimatterSplitter: boolean,
  maxOutcomes: number,
  shouldAbort?: () => boolean,
  ordinaryDamageCeiling: number = Infinity
): SlotOutcome[] | null {
  const abortCheck = makeAbortCheck(shouldAbort);
  if (abortCheck(true)) return null;
  const shieldSet = Array.from(new Set(enemyShields)).sort((a, b) => a - b);
  const effectiveDamageCeiling = Math.max(1, ordinaryDamageCeiling);

  const groupCounts = new Map<string, DieGroup>();
  const addDice = (
    key: string,
    count: number,
    makeClasses: () => DieClass[]
  ) => {
    if (count <= 0) return;
    const existing = groupCounts.get(key);
    if (existing) {
      existing.count += count;
    } else {
      groupCounts.set(key, { count, classes: makeClasses() });
    }
  };

  for (const ship of shooters) {
    if (abortCheck()) return null;
    if (missilePhase) {
      for (const wt of WEAPON_TYPES) {
        const count = ship.missiles[wt];
        const damage = Math.min(WeaponDamage[wt], effectiveDamageCeiling);
        addDice(`m|${ship.computers}|d${damage}`, count, () =>
          weaponDieClasses(ship.computers, damage, false, shieldSet)
        );
      }
    } else {
      for (const wt of WEAPON_TYPES) {
        const count = ship.cannons[wt];
        const splitter = wt === 'antimatter' && antimatterSplitter;
        // Split antimatter is one die that gives four 1-damage shots.
        const damage = splitter
          ? WeaponDamage[wt]
          : Math.min(WeaponDamage[wt], effectiveDamageCeiling);
        const behavior = splitter ? `split${damage}` : `d${damage}`;
        addDice(`c|${ship.computers}|${behavior}`, count, () =>
          weaponDieClasses(ship.computers, damage, splitter, shieldSet)
        );
      }
      addDice('rift', ship.rift, riftDieClasses);
    }
  }

  const groups = Array.from(groupCounts.values());
  if (groups.length === 0) {
    return [{ prob: 1, shots: [], selfDamage: 0 }];
  }

  let outcomes: SlotOutcome[] = [{ prob: 1, shots: [], selfDamage: 0 }];
  for (const group of groups) {
    // Checked before building the list, which could be huge.
    const groupLimit = Math.floor(maxOutcomes / outcomes.length);
    if (groupLimit < 1) return null;
    const expanded = expandGroup(group, groupLimit, abortCheck);
    if (expanded === null) return null;
    const next: SlotOutcome[] = [];
    for (const base of outcomes) {
      for (const add of expanded) {
        if (abortCheck()) return null;
        next.push({
          prob: base.prob * add.prob,
          shots: base.shots.concat(add.shots),
          selfDamage: base.selfDamage + add.selfDamage,
        });
      }
      if (next.length > maxOutcomes) return null;
    }
    outcomes = next;
  }
  return outcomes;
}
