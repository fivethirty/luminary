import { describe, expect, test } from 'bun:test';
import { Ship, ShipType, Shot } from './ship';
import { enumerateCandidates } from './candidate-enumerator';
import { DICE_VALUES } from 'src/constants';

const hit = (damage: number, computers = 0): Shot => ({
  roll: DICE_VALUES.HIT,
  computers,
  damage,
});

describe('enumerateCandidates', () => {
  test('deduplicates permutations of identical shots on identical ships', () => {
    // Both hits on one ship, or one each.
    const ships = [
      new Ship(ShipType.Interceptor),
      new Ship(ShipType.Interceptor),
    ];
    const shots = [hit(1), hit(1)];

    const candidates = enumerateCandidates(shots, ships);
    expect(candidates).not.toBeNull();

    const keys = new Set(candidates!.map((c) => c.stateCode));
    expect(keys.size).toBe(2);
    expect(candidates!.length).toBe(2);
  });

  test('only assigns shots to ships they can hit', () => {
    // 6 to hit: 2 + 4 is enough against no shield, but not against 1.
    const shielded = new Ship(ShipType.Interceptor, { shields: 1 });
    const unshielded = new Ship(ShipType.Interceptor, { shields: 0 });
    const shot: Shot = { roll: 2, computers: 4, damage: 1 };

    const candidates = enumerateCandidates([shot], [shielded, unshielded]);
    expect(candidates).not.toBeNull();
    expect(candidates!.length).toBe(1);
    expect(candidates![0].damageAssignments).toEqual([0, 1]);
  });

  test('collapses overkill onto a low-HP ship to a single state', () => {
    // Either shot leaves the ship dead.
    const ship = new Ship(ShipType.Interceptor); // 1 HP
    const candidates = enumerateCandidates([hit(4), hit(1)], [ship]);
    expect(candidates).not.toBeNull();
    expect(candidates!.length).toBe(1);
  });

  test('same-config ships at different HP keep every distinct outcome', () => {
    // The results are {1,2} and {0,3}. Tracking damage dealt instead of HP left
    // once lost the second.
    const cruiser = (hp: number): Ship => {
      const ship = new Ship(ShipType.Cruiser, { hull: 2, cannons: { ion: 1 } });
      ship.takeDamage(ship.maxHP() - hp);
      return ship;
    };
    const resultingHp = (ships: Ship[]): string[] =>
      enumerateCandidates([hit(1), hit(1)], ships)!
        .map((candidate) =>
          ships
            .map((ship, index) =>
              Math.max(
                0,
                ship.remainingHP() - candidate.damageAssignments[index]
              )
            )
            .sort()
            .join(',')
        )
        .sort();

    expect(resultingHp([cruiser(3), cruiser(2)])).toEqual(['0,3', '1,2']);
    expect(resultingHp([cruiser(2), cruiser(3)])).toEqual(['0,3', '1,2']);
  });

  test('returns [] when no shot can damage any ship', () => {
    const shielded = new Ship(ShipType.Interceptor, { shields: 2 });
    const shot: Shot = { roll: 2, computers: 0, damage: 1 };
    const candidates = enumerateCandidates([shot], [shielded]);
    expect(candidates).toEqual([]);
  });

  test('returns [] for empty shots or empty ships', () => {
    const ship = new Ship(ShipType.Interceptor);
    expect(enumerateCandidates([], [ship])).toEqual([]);
    expect(enumerateCandidates([hit(1)], [])).toEqual([]);
  });

  test('returns null when the candidate limit is exceeded', () => {
    const ships = Array.from(
      { length: 6 },
      (_, i) => new Ship(ShipType.Interceptor, { hull: i })
    );
    const shots = [hit(1), hit(1), hit(1), hit(1)];
    const candidates = enumerateCandidates(shots, ships, { maxCandidates: 3 });
    expect(candidates).toBeNull();
  });

  test('interrupts a large assignment search when its shared deadline expires', () => {
    const ships = Array.from(
      { length: 8 },
      (_, i) => new Ship(ShipType.Interceptor, { hull: i })
    );
    const shots = Array.from({ length: 6 }, () => hit(1));
    let deadlineChecks = 0;

    const candidates = enumerateCandidates(shots, ships, {
      shouldAbort: () => {
        deadlineChecks++;
        return deadlineChecks >= 2;
      },
    });

    expect(candidates).toBeNull();
    expect(deadlineChecks).toBe(2);
  });

  test('distinct-config ships produce distinct targeted states', () => {
    const cruiser = new Ship(ShipType.Cruiser, { hull: 1 }); // 2 HP
    const interceptor = new Ship(ShipType.Interceptor); // 1 HP
    const candidates = enumerateCandidates([hit(1)], [cruiser, interceptor]);
    expect(candidates).not.toBeNull();
    expect(candidates!.length).toBe(2);
  });
});
