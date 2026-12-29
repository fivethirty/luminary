/**
 * Combat rules shared by both engines. `Battle` applies them to rolled dice and
 * `BattleModel` to every possible outcome, so this file holds no dice rolling
 * and no state.
 */
import { DICE_VALUES, HIT_AFTER_MODIFIERS } from 'src/constants';
import type { RiftShot, Ship, ShipType } from './ship';

// Attacker or defender.
export type Role = 'A' | 'D';

export type Terminal = 'AttackerWins' | 'DefenderWins' | 'Draw';

export function terminalFromSurvival(
  attackerAlive: boolean,
  defenderAlive: boolean
): Terminal | null {
  if (!attackerAlive && !defenderAlive) return 'Draw';
  if (!attackerAlive) return 'DefenderWins';
  if (!defenderAlive) return 'AttackerWins';
  return null;
}

// Checked at the end of each round, after healing: if nobody left can shoot,
// the attacker has to retreat.
export function terminalFromStalemate(
  attackerHasCannons: boolean,
  defenderHasCannons: boolean
): Terminal | null {
  return attackerHasCannons || defenderHasCannons ? null : 'DefenderWins';
}

export function rollHits(
  roll: number,
  computers: number,
  shields: number
): boolean {
  if (roll === DICE_VALUES.MISS) return false;
  if (roll === DICE_VALUES.HIT) return true;
  return roll + computers - shields >= HIT_AFTER_MODIFIERS;
}

// Rift dice ignore computers and shields.
export function riftDamage(roll: number): RiftShot {
  return {
    selfDamage:
      roll === DICE_VALUES.HIT || roll === DICE_VALUES.RIFT_SELF_DAMAGE ? 1 : 0,
    targetDamage: Math.max(0, roll - 3),
  };
}

export function healedHp(hp: number, maxHp: number, heal: number): number {
  return hp > 0 ? Math.min(maxHp, hp + heal) : hp;
}

// Each ship type attacks on its own activation: "In Initiative order, each Ship
// type may make an Attack ... All dice of all colors for each Ship type are
// rolled simultaneously" (RB p.19). Ties between one owner's types are the
// owner's choice ("you choose the order of Attack for your Ships that are tied
// for Initiative", RB p.18); both engines fix that order to the one the
// rulebook's combat example uses, smallest hull first (the reverse of the NPC
// "largest to smallest" size order).
const TIED_INITIATIVE_ORDER: readonly ShipType[] = [
  'Interceptor',
  'Starbase',
  'Cruiser',
  'Orbital',
  'Dreadnought',
  'Ancient',
  'Guardian',
  'GCDS',
];

// One activation: a ship type of one fleet firing its missiles or its cannons.
export type Slot = {
  role: Role;
  initiative: number;
  shipType: ShipType;
  missile: boolean;
};

// Every activation in firing order: missiles before cannons, then highest
// initiative, then the defender, then TIED_INITIATIVE_ORDER. Missile slots fire
// once; cannon slots repeat each round.
export function battleSchedule(
  attackerShips: readonly Ship[],
  defenderShips: readonly Ship[]
): Slot[] {
  const slots = new Map<string, Slot>();
  const add = (role: Role, ship: Ship, missile: boolean) => {
    const { initiative, type: shipType } = ship;
    const key = `${role}:${initiative}:${shipType}:${missile}`;
    if (!slots.has(key))
      slots.set(key, { role, initiative, shipType, missile });
  };
  const addFleet = (role: Role, ships: readonly Ship[]) => {
    for (const ship of ships) {
      if (ship.hasMissiles()) add(role, ship, true);
      add(role, ship, false);
    }
  };
  addFleet('D', defenderShips);
  addFleet('A', attackerShips);

  return Array.from(slots.values()).sort((a, b) => {
    if (a.missile !== b.missile) return a.missile ? -1 : 1;
    if (a.initiative !== b.initiative) return b.initiative - a.initiative;
    if (a.role !== b.role) return a.role === 'D' ? -1 : 1;
    return (
      TIED_INITIATIVE_ORDER.indexOf(a.shipType) -
      TIED_INITIATIVE_ORDER.indexOf(b.shipType)
    );
  });
}
