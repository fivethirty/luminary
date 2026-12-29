import { describe, expect, test } from 'bun:test';
import {
  battleSchedule,
  healedHp,
  riftDamage,
  rollHits,
  terminalFromStalemate,
  terminalFromSurvival,
} from './battle-rules';
import { Ship, ShipType } from './ship';

describe('terminalFromSurvival', () => {
  test.each([
    [true, true, null],
    [true, false, 'AttackerWins'],
    [false, true, 'DefenderWins'],
    [false, false, 'Draw'],
  ] as const)(
    'attacker alive=%s, defender alive=%s -> %s',
    (attackerAlive, defenderAlive, expected) => {
      expect(terminalFromSurvival(attackerAlive, defenderAlive)).toBe(expected);
    }
  );
});

describe('terminalFromStalemate', () => {
  test('the defender wins only when neither side has cannons', () => {
    expect(terminalFromStalemate(true, false)).toBeNull();
    expect(terminalFromStalemate(false, true)).toBeNull();
    expect(terminalFromStalemate(false, false)).toBe('DefenderWins');
  });
});

describe('rollHits', () => {
  test('a natural 1 misses and a natural 6 hits whatever the modifiers', () => {
    expect(rollHits(1, 9, 0)).toBe(false);
    expect(rollHits(6, 0, 9)).toBe(true);
  });

  test('other rolls need 6 after computers and shields', () => {
    expect(rollHits(5, 1, 0)).toBe(true);
    expect(rollHits(5, 1, 1)).toBe(false);
  });
});

describe('riftDamage', () => {
  test('each face deals its own target and self damage', () => {
    const faces = [1, 2, 3, 4, 5, 6].map(riftDamage);
    expect(faces.map((face) => face.targetDamage)).toEqual([0, 0, 0, 1, 2, 3]);
    expect(faces.map((face) => face.selfDamage)).toEqual([1, 0, 0, 0, 0, 1]);
  });
});

describe('healedHp', () => {
  test('heals up to full and never revives', () => {
    expect(healedHp(1, 4, 2)).toBe(3);
    expect(healedHp(3, 4, 2)).toBe(4);
    expect(healedHp(0, 4, 2)).toBe(0);
  });
});

describe('battleSchedule', () => {
  test('orders missiles, initiative, defender, then smallest hull', () => {
    const cannons = { ion: 1 };
    const attacker = [
      new Ship(ShipType.Dreadnought, {
        initiative: 2,
        cannons,
        missiles: { ion: 1 },
      }),
      new Ship(ShipType.Interceptor, { initiative: 2, cannons }),
      new Ship(ShipType.Interceptor, { initiative: 2, cannons }),
    ];
    const defender = [
      new Ship(ShipType.Cruiser, { initiative: 2, cannons }),
      new Ship(ShipType.Starbase, { initiative: 1, missiles: { ion: 1 } }),
      new Ship(ShipType.Cruiser, { initiative: 3, cannons }),
    ];
    expect(
      battleSchedule(attacker, defender).map(
        (slot) =>
          `${slot.role}${slot.initiative} ${slot.shipType}${slot.missile ? ' missiles' : ''}`
      )
    ).toEqual([
      'A2 Dreadnought missiles',
      'D1 Starbase missiles',
      'D3 Cruiser',
      'D2 Cruiser',
      'A2 Interceptor',
      'A2 Dreadnought',
      'D1 Starbase',
    ]);
  });
});
