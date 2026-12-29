import type { CombatRunResult } from '@calc/combat-runner';
import type { Fleet } from '@calc/fleet';
import { DamageType } from 'src/constants';

const TARGETING_NAMES: Record<DamageType, string> = {
  [DamageType.OPTIMAL]: 'Optimal',
  [DamageType.DPS]: 'Max DPS removal',
  [DamageType.NPC]: 'NPC',
};

// Says how the odds were worked out, and what had to give if the battle was too
// complex to solve the way its fleets asked.
export function methodNote(
  result: CombatRunResult,
  engineFleets: readonly Fleet[]
): string {
  const asked = engineFleets.map((fleet) => fleet.getDamageType());
  const used = asked.map((type) =>
    type === DamageType.OPTIMAL && result.tier !== 'exact-optimal'
      ? DamageType.DPS
      : type
  );
  const targeting = (Object.keys(TARGETING_NAMES) as DamageType[])
    .filter((type) => used.includes(type))
    .map((type) => TARGETING_NAMES[type])
    .join(' and ');

  if (result.tier === 'monte-carlo-dps') {
    const count = result.iterations ?? 0;
    const battles = `${count.toLocaleString('en-US')} simulated ${count === 1 ? 'battle' : 'battles'}`;
    const seconds = (result.timeTaken / 1000).toFixed(1);
    return `Estimated from ${battles} in ${seconds} seconds, using ${targeting} targeting. Too complex to solve exactly.`;
  }
  const note = `Exact odds, using ${targeting} targeting.`;
  return asked.includes(DamageType.OPTIMAL) && result.tier !== 'exact-optimal'
    ? `${note} Too complex for Optimal.`
    : note;
}
