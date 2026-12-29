import type { CombatRunResult } from '@calc/combat-runner';
import type { Fleet } from '@calc/fleet';
import { DamageType } from 'src/constants';

export function methodNote(
  result: CombatRunResult,
  engineFleets: readonly Fleet[]
): string {
  const player =
    result.tier === 'exact-optimal' ? 'Optimal' : 'Max DPS removal';
  const npc = engineFleets.some(
    (fleet) => fleet.getDamageType() === DamageType.NPC
  );
  const targeting = npc ? `${player} and NPC` : player;

  if (result.tier === 'monte-carlo-dps') {
    const count = result.iterations ?? 0;
    const battles = `${count.toLocaleString('en-US')} simulated ${count === 1 ? 'battle' : 'battles'}`;
    const seconds = (result.timeTaken / 1000).toFixed(1);
    return `Estimated from ${battles} in ${seconds} seconds, using ${targeting} targeting. Too complex to solve exactly.`;
  }
  const note = `Exact odds, using ${targeting} targeting.`;
  return result.tier === 'exact-optimal'
    ? note
    : `${note} Too complex for Optimal.`;
}
