import { expect, test } from 'bun:test';
import type { CombatRunResult } from '@calc/combat-runner';
import { Fleet } from '@calc/fleet';
import { Ship, ShipType } from '@calc/ship';
import { DamageType } from 'src/constants';
import { methodNote } from './method-note';

const note = (result: Partial<CombatRunResult>, ...ships: ShipType[]): string =>
  methodNote(
    { iterations: 5_000, timeTaken: 1_400, ...result } as CombatRunResult,
    ships.map(
      (type, index) =>
        new Fleet(`${index}`, [new Ship(type)], false, DamageType.OPTIMAL)
    )
  );
const { Ancient, Cruiser } = ShipType;

test('names the targeting that was used', () => {
  const exact = { tier: 'exact-optimal' } as const;
  expect(note(exact, Cruiser, Cruiser)).toBe(
    'Exact odds, using Optimal targeting.'
  );
  expect(note(exact, Ancient, Cruiser)).toBe(
    'Exact odds, using Optimal and NPC targeting.'
  );
});

test('says when a battle was too complex for Optimal', () => {
  expect(note({ tier: 'exact-dps' }, Cruiser, Cruiser)).toBe(
    'Exact odds, using Max DPS removal targeting. Too complex for Optimal.'
  );
});

test('says how many battles an estimate comes from', () => {
  const simulated = { tier: 'monte-carlo-dps' } as const;
  expect(note(simulated, Cruiser, Cruiser)).toBe(
    'Estimated from 5,000 simulated battles in 1.4 seconds, using Max DPS removal targeting. Too complex to solve exactly.'
  );
  expect(note({ ...simulated, iterations: 1 }, Cruiser, Cruiser)).toContain(
    '1 simulated battle in'
  );
});
