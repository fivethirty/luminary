import { Ship, ShipType, WeaponDamage } from './ship';
import { AbstractDamagePlanner, DamageScorer } from './abstract-damage-planner';
import { DICE_VALUES, EXPECTED_RIFT_DIE_DAMAGE } from 'src/constants';
import { Phase } from './battle';
import { rollHits } from './battle-rules';

const DAMAGE_PRIORTY: Record<ShipType, number> = {
  Dreadnought: 0,
  GCDS: 1,
  Cruiser: 2,
  Guardian: 3,
  Starbase: 4,
  Interceptor: 5,
  Orbital: 6,
  Ancient: 7,
};

const KILL_WEIGHT = 10_000;

const MIN_PRIORITY = 0.1;

type Firepower = { total: number; cannons: number };

export class DpsRemovalDamagePlanner extends AbstractDamagePlanner {
  readonly overkillPenalty = 1;
  // By target shield, then by ship configuration.
  private readonly firepower = new Map<
    number | undefined,
    Map<string, Firepower>
  >();

  private getShipPriority(
    ship: Ship,
    upcomingPhases: Phase[],
    targetShield?: number
  ): number {
    const priority = this.getFirepower(ship, targetShield);
    for (const phase of upcomingPhases) {
      if (!phase.missilePhase) {
        return priority.cannons;
      }
      if (phase.ships.includes(ship)) {
        return priority.total;
      }
    }
    return priority.cannons;
  }

  private getFirepower(ship: Ship, targetShield?: number): Firepower {
    let byConfig = this.firepower.get(targetShield);
    if (!byConfig) {
      byConfig = new Map();
      this.firepower.set(targetShield, byConfig);
    }
    const key = ship.configKey();
    const known = byConfig.get(key);
    if (known) return known;

    // Rift dice ignore computers and shields, so a rift die is worth its
    // expected damage whether or not the target shield is known.
    const riftDamage = ship.rift * EXPECTED_RIFT_DIE_DAMAGE;
    const hitChance =
      targetShield === undefined
        ? 1
        : this.getHitChance(ship.computers, targetShield);
    const cannonDamage =
      hitChance *
      (ship.cannons.antimatter * WeaponDamage.antimatter +
        ship.cannons.soliton * WeaponDamage.soliton +
        ship.cannons.plasma * WeaponDamage.plasma +
        ship.cannons.ion * WeaponDamage.ion);
    const missileDamage =
      hitChance *
      (ship.missiles.antimatter * WeaponDamage.antimatter +
        ship.missiles.soliton * WeaponDamage.soliton +
        ship.missiles.plasma * WeaponDamage.plasma +
        ship.missiles.ion * WeaponDamage.ion);
    const firepower = {
      total: riftDamage + cannonDamage + missileDamage,
      cannons: riftDamage + cannonDamage,
    };
    byConfig.set(key, firepower);
    return firepower;
  }

  private getHitChance(computers: number, targetShield: number): number {
    let hits = 0;
    for (let roll = 1; roll <= DICE_VALUES.NUM_SIDES; roll++) {
      if (rollHits(roll, computers, targetShield)) hits++;
    }
    return hits / DICE_VALUES.NUM_SIDES;
  }

  damageScorer(
    sortedShips: Ship[],
    upcomingPhases: Phase[],
    targetShield?: number
  ): DamageScorer {
    const weights = sortedShips.map((ship) =>
      Math.max(
        MIN_PRIORITY,
        this.getShipPriority(ship, upcomingPhases, targetShield)
      )
    );
    return (shipIndex, hp, damage) => {
      const weight = weights[shipIndex];
      if (damage >= hp) {
        return weight * KILL_WEIGHT - (damage - hp) * this.overkillPenalty;
      }
      // Prioritize damage to ships that are closer to being destroyed
      return weight + 2 ** (sortedShips[shipIndex].maxHP() - (hp - damage));
    };
  }

  optimallySortShips(
    ships: Ship[],
    upcomingPhases: Phase[],
    targetShield?: number
  ): Ship[] {
    const priorities = new Map(
      ships.map((ship) => [
        ship,
        this.getShipPriority(ship, upcomingPhases, targetShield),
      ])
    );
    const sortedArr = ships.slice().sort((a, b) => {
      const priorityDiff = priorities.get(b)! - priorities.get(a)!;
      if (priorityDiff !== 0) {
        return priorityDiff;
      }
      const hpDiff = a.remainingHP() - b.remainingHP();
      if (hpDiff !== 0) {
        return hpDiff;
      }
      const compDiff = b.computers - a.computers;
      if (compDiff !== 0) {
        return compDiff;
      }
      const initDiff = a.initiative - b.initiative;
      if (initDiff !== 0) {
        return initDiff;
      }
      // Reputation
      return DAMAGE_PRIORTY[a.type] - DAMAGE_PRIORTY[b.type];
    });
    return sortedArr;
  }
}
