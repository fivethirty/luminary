import { describe, expect, test } from 'bun:test';
import { DpsRemovalDamagePlanner } from './dps-removal-damage-planner';
import { Ship, ShipType } from './ship';
import { Phase } from './battle';
import { Fleet } from './fleet';

describe('DpsRemovalDamagePlanner', () => {
  describe('optimallySortsShips', () => {
    test('sorts by ship dps', () => {
      const int = new Ship(ShipType.Interceptor, {
        initiative: 1,
        cannons: {
          antimatter: 1,
        },
      });
      const cruiser = new Ship(ShipType.Cruiser, {
        initiative: 2,
        computers: 1,
        cannons: {
          ion: 1,
        },
      });
      const dread = new Ship(ShipType.Dreadnought, {
        initiative: 3,
        cannons: {
          ion: 1,
        },
      });

      const ships = [int, dread, cruiser];

      const sortedShips = new DpsRemovalDamagePlanner().optimallySortShips(
        ships,
        []
      );
      expect(sortedShips[0]).toBe(int);
      expect(sortedShips[1]).toBe(cruiser);
      expect(sortedShips[2]).toBe(dread);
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

      const sortedShips = new DpsRemovalDamagePlanner().optimallySortShips(
        ships,
        []
      );
      expect(sortedShips[0]).toBe(cruiser);
      expect(sortedShips[1]).toBe(intDamaged);
      expect(sortedShips[2]).toBe(int);
    });
    test('does not reuse priority across same-type ships with different weapons', () => {
      const planner = new DpsRemovalDamagePlanner();
      const weaponlessInterceptor = new Ship(ShipType.Interceptor, {
        hull: 2,
      });
      const armedInterceptor = new Ship(ShipType.Interceptor, {
        hull: 2,
        cannons: { ion: 1 },
      });
      const weaponlessCruiser = new Ship(ShipType.Cruiser, {
        hull: 2,
      });

      planner.optimallySortShips([weaponlessInterceptor], []);

      const sortedShips = planner.optimallySortShips(
        [weaponlessCruiser, armedInterceptor],
        []
      );
      expect(sortedShips[0]).toBe(armedInterceptor);
    });
    test('discounts weapon priority when computers cannot beat target shields', () => {
      const starbase = new Ship(ShipType.Starbase, {
        cannons: { antimatter: 2 },
      });
      const dread = new Ship(ShipType.Dreadnought, {
        computers: 2,
        cannons: { antimatter: 1 },
      });

      const sortedShips = new DpsRemovalDamagePlanner().optimallySortShips(
        [dread, starbase],
        [],
        3
      );

      expect(sortedShips[0]).toBe(starbase);
    });
    test('counts a natural 1 as a miss however many computers a ship has', () => {
      // Hits on 2-6 for 2.5 expected damage.
      const accurate = new Ship(ShipType.Cruiser, {
        computers: 5,
        cannons: { soliton: 1 },
      });
      // Hits on 3-6 for 2.67 expected damage.
      const heavier = new Ship(ShipType.Cruiser, {
        computers: 3,
        cannons: { antimatter: 1 },
      });
      expect(
        new DpsRemovalDamagePlanner().optimallySortShips(
          [accurate, heavier],
          [],
          0
        )
      ).toEqual([heavier, accurate]);
    });

    test('weights a rift cannon by its expected damage', () => {
      // Two antimatter cannons at +1 computer against shield 0 deal 2.67
      // expected damage per round; one rift die deals 1 on average, whatever
      // the shields.
      const riftCruiser = new Ship(ShipType.Cruiser, { hull: 1, rift: 1 });
      const dread = new Ship(ShipType.Dreadnought, {
        hull: 3,
        computers: 1,
        cannons: { antimatter: 2 },
      });
      const planner = new DpsRemovalDamagePlanner();

      expect(planner.optimallySortShips([riftCruiser, dread], [], 0)[0]).toBe(
        dread
      );
      // Without a target shield cannons count at nominal damage: two ion
      // cannons (2) still outrank one rift die (1), where the old weight of 6
      // would not.
      const ionInterceptor = new Ship(ShipType.Interceptor, {
        cannons: { ion: 2 },
      });
      expect(
        planner.optimallySortShips([riftCruiser, ionInterceptor], [])[0]
      ).toBe(ionInterceptor);
    });
    test('handles no ships', () => {
      const sortedShips = new DpsRemovalDamagePlanner().optimallySortShips(
        [],
        []
      );
      expect(sortedShips.length).toBe(0);
    });
  });

  describe('damageScorer', () => {
    test('a kill beats any damage, and less overkill beats more', () => {
      const ships = [
        new Ship(ShipType.Dreadnought, { hull: 3, cannons: { ion: 1 } }),
        new Ship(ShipType.Interceptor, { cannons: { ion: 1 } }),
      ];
      const score = new DpsRemovalDamagePlanner().damageScorer(ships, []);
      expect(score(1, 1, 1)).toBeGreaterThan(score(0, 4, 3));
      expect(score(1, 1, 1)).toBeGreaterThan(score(1, 1, 2));
    });

    test('damage is worth more on a ship closer to being destroyed', () => {
      const ship = new Ship(ShipType.Cruiser, { hull: 3 });
      const score = new DpsRemovalDamagePlanner().damageScorer([ship], []);
      expect(score(0, 2, 1)).toBeGreaterThan(score(0, 4, 1));
    });

    test('counts missiles only while they are still to be fired', () => {
      const waiting = new Ship(ShipType.Cruiser, { missiles: { plasma: 1 } });
      const fired = new Ship(ShipType.Cruiser, { missiles: { plasma: 1 } });
      const fleet = new Fleet('Target', [waiting, fired]);
      const phase = {
        initiative: 1,
        shootingFleet: fleet,
        targetFleet: fleet,
      };
      const phases: Phase[] = [
        { ...phase, ships: [waiting], missilePhase: true },
        { ...phase, ships: [], missilePhase: false },
      ];
      const score = new DpsRemovalDamagePlanner().damageScorer(
        [waiting, fired],
        phases
      );
      expect(score(0, 1, 1)).toBeGreaterThan(score(1, 1, 1));
    });
  });
});
