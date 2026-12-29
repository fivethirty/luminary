import { describe, expect, test } from 'bun:test';
import { NpcDamagePlanner } from './npc-damage-planner';
import { Ship, ShipType } from './ship';

describe('NpcDamagePlanner', () => {
  describe('optimallySortsShips', () => {
    test('sorts by ship type', () => {
      const int = new Ship(ShipType.Interceptor, {
        initiative: 1,
      });
      const cruiser = new Ship(ShipType.Cruiser, {
        initiative: 2,
      });
      const dread = new Ship(ShipType.Dreadnought, {
        initiative: 3,
      });

      const ships = [int, dread, cruiser];

      const sortedShips = new NpcDamagePlanner().optimallySortShips(ships);
      expect(sortedShips[0]).toBe(dread);
      expect(sortedShips[1]).toBe(cruiser);
      expect(sortedShips[2]).toBe(int);
    });
    test('sorts by ship damage', () => {
      const int = new Ship(ShipType.Interceptor, {
        hull: 2,
      });
      const intDamaged = new Ship(ShipType.Interceptor, {
        hull: 2,
      });
      const cruiser = new Ship(ShipType.Cruiser, {
        hull: 1,
      });
      intDamaged.takeDamage(1);

      const ships = [int, intDamaged, cruiser];

      const sortedShips = new NpcDamagePlanner().optimallySortShips(ships);
      expect(sortedShips[0]).toBe(cruiser);
      expect(sortedShips[1]).toBe(intDamaged);
      expect(sortedShips[2]).toBe(int);
    });
    test('handles no ships', () => {
      const sortedShips = new NpcDamagePlanner().optimallySortShips([]);
      expect(sortedShips.length).toBe(0);
    });
  });

  describe('damageScorer', () => {
    test('a bigger kill beats every smaller one together, whatever the overkill', () => {
      const ships = [
        new Ship(ShipType.Cruiser),
        ...Array.from({ length: 8 }, () => new Ship(ShipType.Interceptor)),
      ];
      const score = new NpcDamagePlanner().damageScorer(ships);
      expect(score(0, 1, 1)).toBeGreaterThan(8 * score(1, 1, 1));
      expect(score(0, 1, 4)).toBe(score(0, 1, 1));
    });

    test('any kill beats damage to a bigger ship', () => {
      const ships = [
        new Ship(ShipType.Dreadnought, { hull: 3 }),
        new Ship(ShipType.Interceptor),
      ];
      const score = new NpcDamagePlanner().damageScorer(ships);
      expect(score(1, 1, 1)).toBeGreaterThan(score(0, 4, 3));
    });

    test('existing damage breaks ties but does not outrank ship size', () => {
      const ships = [
        new Ship(ShipType.Dreadnought, { hull: 3 }),
        new Ship(ShipType.Cruiser, { hull: 3 }),
      ];
      const score = new NpcDamagePlanner().damageScorer(ships);
      expect(score(0, 2, 1)).toBeGreaterThan(score(0, 4, 1));
      expect(score(0, 4, 1)).toBeGreaterThan(score(1, 2, 1));
    });
  });
});
