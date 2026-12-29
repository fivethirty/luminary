import { expect, test } from 'bun:test';
import type { CombatRunResult } from '@calc/combat-runner';
import { Fleet } from '@calc/fleet';
import { Ship, ShipType } from '@calc/ship';
import { DamageType } from 'src/constants';
import { methodNote } from './method-note';

const note = (
  result: Partial<CombatRunResult>,
  ...targeting: DamageType[]
): string =>
  methodNote(
    { iterations: 5_000, timeTaken: 1_400, ...result } as CombatRunResult,
    targeting.map(
      (type, index) =>
        new Fleet(`${index}`, [new Ship(ShipType.Cruiser)], false, type)
    )
  );
const { OPTIMAL, DPS, NPC } = DamageType;

test('names every targeting that was used', () => {
  const exact = { tier: 'exact-optimal', method: 'exact' } as const;
  expect(note(exact, OPTIMAL, OPTIMAL)).toBe(
    'Exact odds, using Optimal targeting.'
  );
  expect(note(exact, NPC, OPTIMAL)).toBe(
    'Exact odds, using Optimal and NPC targeting.'
  );
});

test('says when Optimal was given up, but only if a fleet asked for it', () => {
  const dps = { tier: 'exact-dps', method: 'exact' } as const;
  expect(note(dps, OPTIMAL, DPS)).toBe(
    'Exact odds, using Max DPS removal targeting. Too complex for Optimal.'
  );
  expect(note(dps, DPS, DPS)).toBe(
    'Exact odds, using Max DPS removal targeting.'
  );
});

test('says how many battles an estimate comes from', () => {
  const simulated = { tier: 'monte-carlo-dps', method: 'monte-carlo' } as const;
  expect(note(simulated, OPTIMAL, OPTIMAL)).toBe(
    'Estimated from 5,000 simulated battles in 1.4 seconds, using Max DPS removal targeting. Too complex to solve exactly.'
  );
  expect(note({ ...simulated, iterations: 1 }, DPS, DPS)).toContain(
    '1 simulated battle in'
  );
});
