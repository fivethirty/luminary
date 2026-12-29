import { Ship, ShipType } from './ship';
import { AbstractDamagePlanner, DamageScorer } from './abstract-damage-planner';

const DAMAGE_PRIORTY: Record<ShipType, number> = {
  Dreadnought: 0,
  Orbital: 1,
  Cruiser: 3,
  Starbase: 5,
  Interceptor: 8,
  GCDS: 9,
  Guardian: 10,
  Ancient: 11,
};

const MAX_PRI = DAMAGE_PRIORTY.Ancient;

const damageKeys = Object.keys(DAMAGE_PRIORTY) as ShipType[];
const DAMAGE_PRIORITY_WEIGHT: Record<ShipType, number> = {} as Record<
  ShipType,
  number
>;
for (let i = 0; i < damageKeys.length; i++) {
  const key = damageKeys[i];
  DAMAGE_PRIORITY_WEIGHT[key] = 1 << (MAX_PRI - DAMAGE_PRIORTY[key]);
}
const KILL_WEIGHT = 1 << 20;

export class NpcDamagePlanner extends AbstractDamagePlanner {
  readonly overkillPenalty = 0;

  damageScorer(sortedShips: Ship[]): DamageScorer {
    return (shipIndex, hp, damage) => {
      const weight = DAMAGE_PRIORITY_WEIGHT[sortedShips[shipIndex].type];
      if (damage >= hp) return weight * KILL_WEIGHT;
      // The fraction only breaks ties, toward ships closer to being destroyed.
      return (
        weight * damage +
        (1 / (hp - damage) - 1 / hp) / (sortedShips.length + 1)
      );
    };
  }

  optimallySortShips(ships: Ship[]): Ship[] {
    const sortedArr = ships.slice().sort((a, b) => {
      const priorityDiff = DAMAGE_PRIORTY[a.type] - DAMAGE_PRIORTY[b.type];
      if (priorityDiff !== 0) {
        return priorityDiff;
      }
      return a.remainingHP() - b.remainingHP();
    });
    return sortedArr;
  }
}
