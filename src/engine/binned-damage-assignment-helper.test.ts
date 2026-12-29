import { describe, expect, test } from 'bun:test';
import { Ship, ShipType, Shot } from './ship';
import { DamageType, DICE_VALUES } from 'src/constants';
import { BinnedDamageAssignmentHelper } from './binned-damage-assignment-helper';
import { DpsRemovalDamagePlanner } from './dps-removal-damage-planner';
import { NpcDamagePlanner } from './npc-damage-planner';

describe('BinnedDamageAssignment', () => {
  describe('assignDamage', () => {
    test('destroys highest priority ship it can', () => {
      const dread = new Ship(ShipType.Dreadnought, { hull: 3 });
      const cruiser = new Ship(ShipType.Cruiser, { hull: 2 });
      const interceptor = new Ship(ShipType.Interceptor, { hull: 1 });
      const ships = [dread, cruiser, interceptor];

      const shots: Shot[] = [
        {
          roll: DICE_VALUES.HIT,
          computers: 0,
          damage: 3,
        },
      ];

      new BinnedDamageAssignmentHelper().assignDamage(
        shots,
        ships,
        DamageType.NPC
      );

      expect(interceptor.remainingHP()).toBe(2);
      expect(cruiser.isAlive()).toBe(false);
      expect(dread.remainingHP()).toBe(4);
    });

    test('targets highest priority hit cannot destroy', () => {
      const dread = new Ship(ShipType.Dreadnought, { hull: 3 });
      const cruiser = new Ship(ShipType.Cruiser, { hull: 4 });
      const ships = [cruiser, dread];

      const shots: Shot[] = [
        {
          roll: DICE_VALUES.HIT,
          computers: 0,
          damage: 1,
        },
      ];

      new BinnedDamageAssignmentHelper().assignDamage(
        shots,
        ships,
        DamageType.NPC
      );

      expect(dread.remainingHP()).toBe(3);
      expect(cruiser.remainingHP()).toBe(5);
    });

    test('concentrates NPC damage on larger ships when shields prevent kills', () => {
      const dreadnought = new Ship(ShipType.Dreadnought, {
        hull: 2,
        shields: 2,
      });
      const cruiser = new Ship(ShipType.Cruiser, { hull: 3 });
      const interceptor = new Ship(ShipType.Interceptor, { hull: 3 });

      new BinnedDamageAssignmentHelper().assignDamage(
        [
          { roll: 4, computers: 2, damage: 1 },
          { roll: 4, computers: 2, damage: 1 },
          { roll: DICE_VALUES.HIT, computers: 2, damage: 1 },
        ],
        [dreadnought, cruiser, interceptor],
        DamageType.NPC
      );

      expect(dreadnought.remainingHP()).toBe(2);
      expect(cruiser.remainingHP()).toBe(2);
      expect(interceptor.remainingHP()).toBe(4);
    });

    test('targets lowest hp ship if same priority', () => {
      const dread1 = new Ship(ShipType.Dreadnought, { hull: 3 });
      const dread2 = new Ship(ShipType.Dreadnought, { hull: 3 });
      const ships = [dread1, dread2];

      const shot = { roll: DICE_VALUES.HIT, computers: 0, damage: 1 };
      const shots: Shot[] = [shot, shot];

      new BinnedDamageAssignmentHelper().assignDamage(
        shots,
        ships,
        DamageType.NPC
      );

      const hpPool = new Set()
        .add(dread1.remainingHP())
        .add(dread2.remainingHP());
      expect(hpPool).toContain(2);
      expect(hpPool).toContain(4);
    });

    test('hits nothing if unable', () => {
      const dread = new Ship(ShipType.Dreadnought, { hull: 3 });
      const carrier = new Ship(ShipType.Cruiser, { hull: 2 });
      const interceptor = new Ship(ShipType.Interceptor, { hull: 1 });
      const ships = [dread, carrier, interceptor];

      const shots: Shot[] = [
        {
          roll: 1,
          computers: 0,
          damage: 3,
        },
      ];

      new BinnedDamageAssignmentHelper().assignDamage(
        shots,
        ships,
        DamageType.NPC
      );
      expect(dread.remainingHP()).toBe(4);
      expect(carrier.remainingHP()).toBe(3);
      expect(interceptor.remainingHP()).toBe(2);
    });

    test('processes multiple shots', () => {
      const ship1 = new Ship(ShipType.Interceptor, { hull: 1 });
      const ship2 = new Ship(ShipType.Interceptor, { hull: 1 });
      const ships = [ship1, ship2];

      const shots: Shot[] = [
        { roll: DICE_VALUES.HIT, computers: 0, damage: 2 },
        { roll: DICE_VALUES.HIT, computers: 0, damage: 2 },
      ];

      new BinnedDamageAssignmentHelper().assignDamage(
        shots,
        ships,
        DamageType.NPC
      );

      expect(ship1.isAlive()).toBe(false);
      expect(ship2.isAlive()).toBe(false);
    });

    test('destroys the largest ship if possible', () => {
      const ship1 = new Ship(ShipType.Interceptor, { hull: 1 });
      const ship2 = new Ship(ShipType.Interceptor, { hull: 1 });
      const ship3 = new Ship(ShipType.Cruiser, { hull: 3 });
      const ships = [ship1, ship2, ship3];

      const shots: Shot[] = [
        { roll: DICE_VALUES.HIT, computers: 0, damage: 2 },
        { roll: DICE_VALUES.HIT, computers: 0, damage: 2 },
      ];

      new BinnedDamageAssignmentHelper().assignDamage(
        shots,
        ships,
        DamageType.NPC
      );

      expect(ship1.isAlive()).toBe(true);
      expect(ship2.isAlive()).toBe(true);
      expect(ship3.isAlive()).toBe(false);
    });

    test('destroys all ships if possible', () => {
      const ship1 = new Ship(ShipType.Interceptor, { hull: 2 });
      const ship2 = new Ship(ShipType.Cruiser, { hull: 3 });
      const ships = [ship1, ship2];

      const shots: Shot[] = [
        { roll: DICE_VALUES.HIT, computers: 0, damage: 1 },
        { roll: DICE_VALUES.HIT, computers: 0, damage: 2 },
        { roll: DICE_VALUES.HIT, computers: 0, damage: 4 },
      ];

      new BinnedDamageAssignmentHelper().assignDamage(
        shots,
        ships,
        DamageType.NPC
      );

      expect(ship1.isAlive()).toBe(false);
      expect(ship2.isAlive()).toBe(false);
    });

    test('destroys all ships if shielding allows', () => {
      const ship1 = new Ship(ShipType.Interceptor, { hull: 1, shields: 2 });
      const ship2 = new Ship(ShipType.Cruiser, { hull: 1, shields: 1 });
      const ships = [ship1, ship2];

      const shots: Shot[] = [
        { roll: DICE_VALUES.HIT - 1, computers: 3, damage: 2 },
        { roll: DICE_VALUES.HIT - 1, computers: 2, damage: 2 },
      ];

      new BinnedDamageAssignmentHelper().assignDamage(
        shots,
        ships,
        DamageType.NPC
      );

      expect(ship1.isAlive()).toBe(false);
      expect(ship2.isAlive()).toBe(false);
    });

    test('destroys all ships with smart grouping if shielding allows', () => {
      const ship1 = new Ship(ShipType.Interceptor, { hull: 2, shields: 2 });
      const ship2 = new Ship(ShipType.Cruiser, { hull: 3, shields: 1 });
      const ships = [ship1, ship2];

      const shots: Shot[] = [
        { roll: DICE_VALUES.HIT - 1, computers: 3, damage: 4 }, // Should be assigned to ship1, since it's the only damage that can hit it
        { roll: DICE_VALUES.HIT - 1, computers: 2, damage: 2 },
        { roll: DICE_VALUES.HIT - 1, computers: 2, damage: 2 },
      ];

      new BinnedDamageAssignmentHelper().assignDamage(
        shots,
        ships,
        DamageType.NPC
      );

      expect(ship1.isAlive()).toBe(false);
      expect(ship2.isAlive()).toBe(false);
    });

    test('maximizes damage with shielding', () => {
      const ship1 = new Ship(ShipType.Interceptor, { hull: 1, shields: 1 });
      const ship2 = new Ship(ShipType.Cruiser, { hull: 1, shields: 2 });
      const ships = [ship1, ship2];

      const shots: Shot[] = [
        { roll: DICE_VALUES.HIT - 1, computers: 2, damage: 1 },
        { roll: DICE_VALUES.HIT, computers: 0, damage: 1 },
        { roll: DICE_VALUES.HIT, computers: 0, damage: 1 },
      ];

      new BinnedDamageAssignmentHelper().assignDamage(
        shots,
        ships,
        DamageType.NPC
      );

      expect(ship1.isAlive()).toBe(true);
      expect(ship1.remainingHP()).toBe(1);
      expect(ship2.isAlive()).toBe(false);
      expect(ship2.remainingHP()).toBe(0);
    });

    test('DPS avoids overkill when two same-priority kills are available', () => {
      const woundedAncient = new Ship(ShipType.Ancient, { hull: 1 });
      const fullAncient = new Ship(ShipType.Ancient, { hull: 1 });
      woundedAncient.takeDamage(1);
      const ships = [woundedAncient, fullAncient];

      new BinnedDamageAssignmentHelper().assignDamage(
        [{ roll: DICE_VALUES.HIT, computers: 0, damage: 2 }],
        ships,
        DamageType.DPS
      );

      expect(woundedAncient.remainingHP()).toBe(1);
      expect(fullAncient.isAlive()).toBe(false);
    });

    test('DPS memo keeps differently configured ships of one type distinct', () => {
      const plasmaCruiser = new Ship(ShipType.Cruiser, {
        hull: 3,
        computers: 1,
        cannons: { plasma: 1 },
      });
      const ionCruiser = new Ship(ShipType.Cruiser, {
        hull: 1,
        computers: 1,
        initiative: 3,
        cannons: { ion: 1 },
      });
      const highDpsCruiser = new Ship(ShipType.Cruiser, {
        hull: 1,
        computers: 2,
        initiative: 3,
        cannons: { ion: 2, plasma: 1 },
      });

      new BinnedDamageAssignmentHelper().assignDamage(
        [
          { roll: DICE_VALUES.HIT, computers: 2, damage: 4 },
          { roll: 4, computers: 3, damage: 1 },
          { roll: DICE_VALUES.HIT, computers: 3, damage: 3 },
        ],
        [plasmaCruiser, ionCruiser, highDpsCruiser],
        DamageType.DPS
      );

      expect(highDpsCruiser.isAlive()).toBe(false);
      expect(plasmaCruiser.isAlive()).toBe(false);
      expect(ionCruiser.remainingHP()).toBe(1);
    });

    test('finds the best split, checked against every possible one', () => {
      let seed = 7;
      const random = (limit: number) => {
        seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
        return Math.floor((seed / 2 ** 32) * limit);
      };
      const types = [
        ShipType.Interceptor,
        ShipType.Cruiser,
        ShipType.Dreadnought,
      ];
      for (let round = 0; round < 200; round++) {
        const ships = Array.from({ length: 1 + random(4) }, () => {
          const ship = new Ship(types[random(3)], {
            hull: random(4),
            shields: random(3),
            cannons: { ion: random(3) },
          });
          ship.takeDamage(random(ship.maxHP()));
          return ship;
        });
        const shots = Array.from({ length: 1 + random(5) }, () => ({
          roll: 3 + random(4),
          computers: 1 + random(3),
          damage: 1 + random(4),
        }));
        const dps = random(2) === 0;
        const planner = dps
          ? new DpsRemovalDamagePlanner()
          : new NpcDamagePlanner();
        const score = planner.damageScorer(ships, []);
        const total = (damage: number[]) =>
          ships.reduce(
            (sum, ship, i) =>
              sum + (damage[i] && score(i, ship.remainingHP(), damage[i])),
            0
          );

        let best = -Infinity;
        const tryAll = (next: number, damage: number[]) => {
          if (next === shots.length) {
            best = Math.max(best, total(damage));
            return;
          }
          const targets = ships.filter((ship) => ship.shotHits(shots[next]));
          if (targets.length === 0) tryAll(next + 1, damage);
          ships.forEach((ship, i) => {
            if (!targets.includes(ship)) return;
            const after = damage.slice();
            after[i] += shots[next].damage;
            tryAll(next + 1, after);
          });
        };
        tryAll(
          0,
          ships.map(() => 0)
        );

        const targets = ships.map((ship) => ship.clone());
        new BinnedDamageAssignmentHelper().assignDamage(
          shots,
          targets,
          dps ? DamageType.DPS : DamageType.NPC
        );
        // Fleets do not record overkill, so allow for its small cost.
        const chosen = total(
          ships.map((ship, i) => ship.remainingHP() - targets[i].remainingHP())
        );
        const mostOverkill = shots.reduce((sum, shot) => sum + shot.damage, 0);
        expect(chosen).toBeGreaterThanOrEqual(best - 1e-6);
        expect(chosen).toBeLessThanOrEqual(
          best + mostOverkill * planner.overkillPenalty + 1e-6
        );
      }
    });

    test('continues after an unassignable shot', () => {
      const cruiser = new Ship(ShipType.Cruiser, { shields: 2 });

      new BinnedDamageAssignmentHelper().assignDamage(
        [
          { roll: 2, computers: 0, damage: 1 },
          { roll: DICE_VALUES.HIT, computers: 0, damage: 1 },
        ],
        [cruiser],
        DamageType.DPS
      );

      expect(cruiser.remainingHP()).toBe(0);
    });

    test('ignores dice that cannot hit any target', () => {
      // The battle loop forwards a die that missed every ship when the
      // shooter's computers beat the target fleet's lowest shield. The plan
      // must depend on the landed hits only, as the exact model passes.
      const targets = () => [
        ...Array.from(
          { length: 4 },
          () => new Ship(ShipType.Cruiser, { hull: 3, shields: 2 })
        ),
        new Ship(ShipType.Interceptor),
      ];
      const hit = { roll: 4, computers: 6, damage: 1 };
      const miss = { roll: DICE_VALUES.MISS, computers: 6, damage: 1 };
      const plan = (shots: Shot[]) => {
        const ships = targets();
        new BinnedDamageAssignmentHelper().assignDamage(
          shots,
          ships,
          DamageType.DPS,
          [],
          0
        );
        return ships.map((ship) => ship.remainingHP());
      };

      const hitsOnly = plan(Array(7).fill(hit));
      expect(plan([...Array(7).fill(hit), miss])).toEqual(hitsOnly);
      expect(plan([miss, ...Array(7).fill(hit), miss])).toEqual(hitsOnly);
    });

    test('spreads damage when unable to kill', () => {
      const ship1 = new Ship(ShipType.Interceptor, { hull: 2, shields: 1 });
      const ship2 = new Ship(ShipType.Cruiser, { hull: 2, shields: 2 });
      const ships = [ship1, ship2];

      const shots: Shot[] = [
        { roll: DICE_VALUES.HIT - 1, computers: 2, damage: 1 },
        { roll: DICE_VALUES.HIT, computers: 0, damage: 1 },
      ];

      new BinnedDamageAssignmentHelper().assignDamage(
        shots,
        ships,
        DamageType.NPC
      );

      expect(ship1.isAlive()).toBe(true);
      expect(ship1.remainingHP()).toBe(2);
      expect(ship2.isAlive()).toBe(true);
      expect(ship2.remainingHP()).toBe(2);
    });
  });
});
