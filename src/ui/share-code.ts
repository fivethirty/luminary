import { ANCIENTS, type FactionId } from '@game/factions';
import {
  createStartingBlueprint,
  isBlueprintShipType,
  type ShipBlueprint,
} from '@game/ship-parts';
import {
  getStartingShipConfig,
  type ShipDropdownOption,
} from '@game/ship-presets';
import type { PlannerType } from '@ui/state';

// Packs a battle into a short URL-safe code (share version 5). Fields are
// written as fixed-width bit groups and the result is spelled in base64url, six
// bits per character. Each blueprint slot costs one bit while it holds its
// starting part and seven once it is changed.
//
// Published links depend on everything below. The tables are append-only: never
// reorder or remove an entry. Changing a field's width or order, or the parts a
// ship starts with, changes what existing codes mean and needs a new version.
const ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export const CODE_PRESETS: readonly ShipDropdownOption[] = [
  'interceptor',
  'cruiser',
  'dreadnought',
  'starbase',
  'orbital',
  'ancient',
  'ancient-adv',
  'ancient-wa',
  'guardian',
  'guardian-adv',
  'guardian-wa',
  'gcds',
  'gcds-adv',
  'gcds-wa',
];

export const CODE_FACTIONS: readonly CodedFaction[] = [
  '',
  'terran',
  'eridani',
  'planta',
  'mechanema',
  'hydran',
  'draco',
  'orion',
  'rho-indi',
  'lyra',
  'exiles',
  'magellan',
  ANCIENTS,
];

const CODE_PLANNERS: readonly PlannerType[] = ['optimal', 'dps', 'npc'];

// Index 0 is an empty slot. Muon Source is a flag on the ship, not a slot part.
export const CODE_PARTS: readonly (string | null)[] = [
  null,
  ...'ioc elc nud hul nus anc plc rican socan poc glc fud tad trd cof'.split(
    ' '
  ),
  ...'imh seh flm plm abs gas phs fus tas zes nod axc socha iod cod'.split(' '),
  ...'jud shh mos iot anm iom som ricon fls ins hyg plt imhmod phsmod'.split(
    ' '
  ),
  'iotexile',
];

// Wider than today's tables need, so entries can be added without a new version.
const BITS = {
  fleetCount: 4,
  faction: 5,
  planner: 3,
  shipCount: 4,
  preset: 5,
  quantity: 4,
  part: 6,
} as const;

export interface CodedShip {
  preset: ShipDropdownOption;
  quantity: number;
  /** Present for player ships only. */
  blueprint?: ShipBlueprint;
}

type CodedFaction = FactionId | typeof ANCIENTS;

export interface CodedFleet {
  factionId: CodedFaction;
  antimatterSplitter: boolean;
  plannerType: PlannerType;
  ships: CodedShip[];
}

class BitWriter {
  private bits = '';

  write(value: number, width: number) {
    if (!Number.isInteger(value) || value < 0 || value >= 2 ** width) {
      throw new Error(`Cannot encode ${value} in ${width} bits`);
    }
    this.bits += value.toString(2).padStart(width, '0');
  }

  flag(value: boolean) {
    this.write(value ? 1 : 0, 1);
  }

  toCode(): string {
    return (this.bits.match(/.{1,6}/g) ?? [])
      .map((group) => ALPHABET[parseInt(group.padEnd(6, '0'), 2)])
      .join('');
  }
}

class BitReader {
  private readonly bits: string;
  private position = 0;

  constructor(code: string) {
    this.bits = Array.from(code, (character) => {
      const value = ALPHABET.indexOf(character);
      if (value < 0) throw new Error('Invalid character in battle code');
      return value.toString(2).padStart(6, '0');
    }).join('');
  }

  read(width: number): number {
    const end = this.position + width;
    if (end > this.bits.length) throw new Error('Battle code is cut short');
    const value = parseInt(this.bits.slice(this.position, end), 2);
    this.position = end;
    return value;
  }

  flag(): boolean {
    return this.read(1) === 1;
  }

  entry<T>(table: readonly T[], width: number): T {
    const index = this.read(width);
    if (index >= table.length) throw new Error('Unknown battle code entry');
    return table[index];
  }

  // Only the zero padding of the final character may be left over.
  finish() {
    const rest = this.bits.slice(this.position);
    if (rest.length >= 6 || rest.includes('1')) {
      throw new Error('Unexpected data after battle code');
    }
  }
}

function startingSlots(preset: ShipDropdownOption, faction: CodedFaction) {
  const factionId = faction === ANCIENTS ? '' : faction;
  const { type } = getStartingShipConfig(preset);
  return isBlueprintShipType(type)
    ? createStartingBlueprint(type, factionId).slots
    : null;
}

export function encodeBattleCode(fleets: readonly CodedFleet[]): string {
  const out = new BitWriter();
  out.write(fleets.length, BITS.fleetCount);
  for (const fleet of fleets) {
    out.write(CODE_FACTIONS.indexOf(fleet.factionId), BITS.faction);
    out.flag(fleet.antimatterSplitter);
    out.write(CODE_PLANNERS.indexOf(fleet.plannerType), BITS.planner);
    out.write(fleet.ships.length, BITS.shipCount);
    for (const ship of fleet.ships) {
      out.write(CODE_PRESETS.indexOf(ship.preset), BITS.preset);
      out.write(ship.quantity - 1, BITS.quantity);
      const starting = startingSlots(ship.preset, fleet.factionId);
      if (!starting) continue;
      const slots = ship.blueprint?.slots ?? starting;
      out.flag(ship.blueprint?.muonSource ?? false);
      starting.forEach((startingPart, slot) => {
        const changed = slots[slot] !== startingPart;
        out.flag(changed);
        if (changed) out.write(CODE_PARTS.indexOf(slots[slot]), BITS.part);
      });
    }
  }
  return out.toCode();
}

/** Returns null for a malformed code rather than guessing at a battle. */
export function decodeBattleCode(code: string): CodedFleet[] | null {
  try {
    const input = new BitReader(code);
    const fleets = Array.from(
      { length: input.read(BITS.fleetCount) },
      (): CodedFleet => {
        const factionId = input.entry(CODE_FACTIONS, BITS.faction);
        const antimatterSplitter = input.flag();
        const plannerType = input.entry(CODE_PLANNERS, BITS.planner);
        const ships = Array.from(
          { length: input.read(BITS.shipCount) },
          (): CodedShip => {
            const preset = input.entry(CODE_PRESETS, BITS.preset);
            const quantity = input.read(BITS.quantity) + 1;
            const starting = startingSlots(preset, factionId);
            if (!starting) return { preset, quantity };
            const muonSource = input.flag();
            const slots = starting.map((startingPart) =>
              input.flag() ? input.entry(CODE_PARTS, BITS.part) : startingPart
            );
            return { preset, quantity, blueprint: { slots, muonSource } };
          }
        );
        return { factionId, antimatterSplitter, plannerType, ships };
      }
    );
    input.finish();
    return fleets;
  } catch {
    return null;
  }
}
