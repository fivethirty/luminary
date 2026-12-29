import {
  isPlayerShipType,
  ShipType,
  type ShipConfig,
  type ShipType as ShipTypeValue,
} from '@calc/ship';
import type { FactionId } from '@ui/fleet-metadata';
import {
  getStartingShipConfig,
  presetKeysForType,
  SHIP_QUANTITY_LIMITS,
} from '@ui/ship-presets';

interface FleetShip {
  type: ShipTypeValue;
}

export function isNpcComposition(ships: readonly FleetShip[]): boolean {
  return (
    ships.length > 0 && ships.every((ship) => !isPlayerShipType(ship.type))
  );
}

/**
 * NPC ships may only defend. Structures cannot move, so in the game they only
 * defend too, but either side may field them here.
 */
export function isShipTypeAllowedForRole(
  type: ShipTypeValue,
  isDefender: boolean
): boolean {
  return isDefender || isPlayerShipType(type);
}

export function factionStructureType(
  factionId: FactionId | undefined
): ShipTypeValue | null {
  if (!factionId) return null;
  return factionId === 'exiles' ? ShipType.Orbital : ShipType.Starbase;
}

export function isShipTypeAllowedForFleet(
  type: ShipTypeValue,
  isDefender: boolean,
  factionId: FactionId | undefined
): boolean {
  if (!isShipTypeAllowedForRole(type, isDefender)) return false;
  if (factionId === 'rho-indi' && type === ShipType.Dreadnought) return false;

  const allowedStructure = factionStructureType(factionId);
  if (
    !allowedStructure ||
    (type !== ShipType.Starbase && type !== ShipType.Orbital)
  ) {
    return true;
  }
  return type === allowedStructure;
}

const PLAYER_SHIP_TYPES = [
  ShipType.Interceptor,
  ShipType.Cruiser,
  ShipType.Dreadnought,
  ShipType.Starbase,
  ShipType.Orbital,
];
const NPC_SHIP_TYPES = [ShipType.Ancient, ShipType.Guardian, ShipType.GCDS];

/** Every ship a fleet can field, in the order its cards are shown. */
export function rosterTypes(
  side: 'player' | 'npc',
  isDefender: boolean,
  factionId: FactionId | undefined
): ShipTypeValue[] {
  if (side === 'npc') return NPC_SHIP_TYPES;
  return PLAYER_SHIP_TYPES.filter((type) =>
    isShipTypeAllowedForFleet(type, isDefender, factionId)
  );
}

interface ConfiguredFleetShip extends FleetShip {
  quantity: number;
  config: Partial<ShipConfig>;
}

export function reconcileFactionStructure<T extends ConfiguredFleetShip>(
  ships: T[],
  factionId: FactionId | undefined
): T[] {
  const allowedType = factionStructureType(factionId);
  if (!allowedType) return ships;

  const invalidType =
    allowedType === ShipType.Orbital ? ShipType.Starbase : ShipType.Orbital;
  const invalidShip: ConfiguredFleetShip | undefined = ships.find(
    (ship) => ship.type === invalidType
  );
  if (!invalidShip) return ships;

  const allowedShip: ConfiguredFleetShip | undefined = ships.find(
    (ship) => ship.type === allowedType
  );
  if (allowedShip) {
    allowedShip.quantity = Math.min(
      allowedShip.quantity + invalidShip.quantity,
      SHIP_QUANTITY_LIMITS[allowedType]
    );
    return ships.filter((ship) => ship !== invalidShip);
  }

  invalidShip.type = allowedType;
  invalidShip.quantity = Math.min(
    invalidShip.quantity,
    SHIP_QUANTITY_LIMITS[allowedType]
  );
  const preset = presetKeysForType(allowedType)[0];
  if (preset) {
    invalidShip.config = getStartingShipConfig(preset).config;
  }
  return ships;
}

/** A fleet is either a player's or the Ancients'; each side's ships may mix. */
export function areShipTypesCompatible(
  existingType: ShipTypeValue,
  addedType: ShipTypeValue
): boolean {
  return isPlayerShipType(existingType) === isPlayerShipType(addedType);
}

export function incompatibleShipsForType<T extends FleetShip>(
  ships: readonly T[],
  addedType: ShipTypeValue
): T[] {
  return ships.filter((ship) => !areShipTypesCompatible(ship.type, addedType));
}

/**
 * Returns the legal first-valid composition for a fleet. Input order matters:
 * after role-invalid ships are removed, the first remaining type determines
 * whether the fleet is a player or NPC fleet; the first row for each ship type
 * owns that type's one fleet configuration.
 */
export function sanitizeFleetComposition<T extends FleetShip>(
  ships: readonly T[],
  isDefender: boolean,
  factionId?: FactionId
): T[] {
  const roleAllowed = ships.filter((ship) =>
    isShipTypeAllowedForFleet(ship.type, isDefender, factionId)
  );
  const first = roleAllowed[0];
  if (!first) return [];
  const seenTypes = new Set<ShipTypeValue>();
  return roleAllowed.filter((ship) => {
    if (!areShipTypesCompatible(first.type, ship.type)) return false;
    if (seenTypes.has(ship.type)) return false;
    seenTypes.add(ship.type);
    return true;
  });
}
