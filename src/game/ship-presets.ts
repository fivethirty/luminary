import { ShipType, type ShipConfig } from '@calc/ship';
import { cloneShipConfig, shipConfigsEqual } from '@game/ship-config';

export type ShipDropdownOption =
  | 'interceptor'
  | 'cruiser'
  | 'dreadnought'
  | 'starbase'
  | 'orbital'
  | 'ancient'
  | 'ancient-adv'
  | 'ancient-wa'
  | 'guardian'
  | 'guardian-adv'
  | 'guardian-wa'
  | 'gcds'
  | 'gcds-adv'
  | 'gcds-wa';

interface ShipVariantData {
  type: ShipType;
  config: Required<ShipConfig>;
}

function createEmptyConfig(initiative: number): Required<ShipConfig> {
  return {
    hull: 0,
    computers: 0,
    shields: 0,
    initiative,
    cannons: { ion: 0, plasma: 0, soliton: 0, antimatter: 0 },
    missiles: { ion: 0, plasma: 0, soliton: 0, antimatter: 0 },
    rift: 0,
    heal: 0,
  };
}

// Base variants (plain `ancient`, `guardian`, `gcds`) must come before their
// -adv/-wa siblings: the first key for a ship type is its default.
const SHIP_PRESETS: Record<ShipDropdownOption, ShipVariantData> = {
  interceptor: {
    type: ShipType.Interceptor,
    config: {
      ...createEmptyConfig(3),
      cannons: { ion: 1, plasma: 0, soliton: 0, antimatter: 0 },
    },
  },
  cruiser: {
    type: ShipType.Cruiser,
    config: {
      ...createEmptyConfig(2),
      hull: 1,
      computers: 1,
      cannons: { ion: 1, plasma: 0, soliton: 0, antimatter: 0 },
    },
  },
  dreadnought: {
    type: ShipType.Dreadnought,
    config: {
      ...createEmptyConfig(1),
      hull: 2,
      computers: 1,
      cannons: { ion: 2, plasma: 0, soliton: 0, antimatter: 0 },
    },
  },
  starbase: {
    type: ShipType.Starbase,
    config: {
      ...createEmptyConfig(4),
      hull: 2,
      computers: 1,
      cannons: { ion: 1, plasma: 0, soliton: 0, antimatter: 0 },
    },
  },
  orbital: {
    type: ShipType.Orbital,
    config: {
      ...createEmptyConfig(0),
      hull: 3,
      computers: 1,
      cannons: { ion: 2, plasma: 0, soliton: 0, antimatter: 0 },
    },
  },
  ancient: {
    type: ShipType.Ancient,
    config: {
      hull: 1,
      computers: 1,
      shields: 0,
      initiative: 2,
      cannons: { ion: 2, plasma: 0, soliton: 0, antimatter: 0 },
      missiles: { ion: 0, plasma: 0, soliton: 0, antimatter: 0 },
      rift: 0,
      heal: 0,
    },
  },
  'ancient-adv': {
    type: ShipType.Ancient,
    config: {
      hull: 2,
      computers: 1,
      shields: 0,
      initiative: 1,
      cannons: { ion: 0, plasma: 1, soliton: 0, antimatter: 0 },
      missiles: { ion: 0, plasma: 0, soliton: 0, antimatter: 0 },
      rift: 0,
      heal: 0,
    },
  },
  'ancient-wa': {
    type: ShipType.Ancient,
    config: {
      hull: 1,
      computers: 2,
      shields: 0,
      initiative: 3,
      cannons: { ion: 1, plasma: 0, soliton: 0, antimatter: 0 },
      missiles: { ion: 0, plasma: 0, soliton: 0, antimatter: 0 },
      rift: 0,
      heal: 0,
    },
  },
  guardian: {
    type: ShipType.Guardian,
    config: {
      hull: 2,
      computers: 2,
      shields: 0,
      initiative: 3,
      cannons: { ion: 3, plasma: 0, soliton: 0, antimatter: 0 },
      missiles: { ion: 0, plasma: 0, soliton: 0, antimatter: 0 },
      rift: 0,
      heal: 0,
    },
  },
  'guardian-adv': {
    type: ShipType.Guardian,
    config: {
      hull: 3,
      computers: 1,
      shields: 0,
      initiative: 1,
      cannons: { ion: 0, plasma: 0, soliton: 0, antimatter: 1 },
      missiles: { ion: 0, plasma: 2, soliton: 0, antimatter: 0 },
      rift: 0,
      heal: 0,
    },
  },
  'guardian-wa': {
    type: ShipType.Guardian,
    config: {
      hull: 3,
      computers: 1,
      shields: 1,
      initiative: 2,
      cannons: { ion: 0, plasma: 2, soliton: 0, antimatter: 0 },
      missiles: { ion: 0, plasma: 0, soliton: 0, antimatter: 0 },
      rift: 0,
      heal: 0,
    },
  },
  gcds: {
    type: ShipType.GCDS,
    config: {
      hull: 7,
      computers: 2,
      shields: 0,
      initiative: 0,
      cannons: { ion: 4, plasma: 0, soliton: 0, antimatter: 0 },
      missiles: { ion: 0, plasma: 0, soliton: 0, antimatter: 0 },
      rift: 0,
      heal: 0,
    },
  },
  'gcds-adv': {
    type: ShipType.GCDS,
    config: {
      hull: 3,
      computers: 2,
      shields: 0,
      initiative: 2,
      cannons: { ion: 0, plasma: 0, soliton: 0, antimatter: 1 },
      missiles: { ion: 4, plasma: 0, soliton: 0, antimatter: 0 },
      rift: 0,
      heal: 0,
    },
  },
  'gcds-wa': {
    type: ShipType.GCDS,
    config: {
      hull: 4,
      computers: 2,
      shields: 2,
      initiative: 3,
      cannons: { ion: 0, plasma: 2, soliton: 0, antimatter: 0 },
      missiles: { ion: 0, plasma: 0, soliton: 0, antimatter: 0 },
      rift: 0,
      heal: 0,
    },
  },
};

const SHIP_PRESET_KEYS = Object.keys(SHIP_PRESETS) as ShipDropdownOption[];

// A player ship's stats here are the generic board's; its blueprint applies the
// faction's.
export function getStartingShipConfig(
  preset: ShipDropdownOption
): ShipVariantData {
  const { type, config } = SHIP_PRESETS[preset];
  return { type, config: cloneShipConfig(config) };
}

export function presetKeysForType(type: ShipType): ShipDropdownOption[] {
  return SHIP_PRESET_KEYS.filter((key) => SHIP_PRESETS[key].type === type);
}

export function matchShipPreset(
  type: ShipType,
  config: Partial<ShipConfig>
): ShipDropdownOption {
  const candidates = presetKeysForType(type);
  return (
    candidates.find((candidate) =>
      shipConfigsEqual(config, SHIP_PRESETS[candidate].config)
    ) ?? candidates[0]
  );
}

// Player ships stop at what comes in the box. Share codes have room for 16.
export const SHIP_QUANTITY_LIMITS: Record<ShipType, number> = {
  [ShipType.Interceptor]: 8,
  [ShipType.Cruiser]: 4,
  [ShipType.Dreadnought]: 2,
  [ShipType.Starbase]: 4,
  [ShipType.Orbital]: 1,
  [ShipType.Ancient]: 9,
  [ShipType.Guardian]: 9,
  [ShipType.GCDS]: 9,
};

// Full ship display names, keyed by preset variant so an NPC's variant shows
// (e.g. "Guardian (Worlds Afar)").
export const SHIP_NAMES: Record<ShipDropdownOption, string> = {
  interceptor: 'Interceptor',
  cruiser: 'Cruiser',
  dreadnought: 'Dreadnought',
  starbase: 'Starbase',
  orbital: 'Orbital',
  ancient: 'Ancient',
  'ancient-adv': 'Ancient (Advanced)',
  'ancient-wa': 'Ancient (Worlds Afar)',
  guardian: 'Guardian',
  'guardian-adv': 'Guardian (Advanced)',
  'guardian-wa': 'Guardian (Worlds Afar)',
  gcds: 'GCDS',
  'gcds-adv': 'GCDS (Advanced)',
  'gcds-wa': 'GCDS (Worlds Afar)',
};

export const SHIP_ABBREVIATIONS: Record<ShipDropdownOption, string> = {
  interceptor: 'I',
  cruiser: 'C',
  dreadnought: 'D',
  starbase: 'S',
  orbital: 'O',
  ancient: 'Anc',
  'ancient-adv': 'Anc (A)',
  'ancient-wa': 'Anc (WA)',
  guardian: 'Guard',
  'guardian-adv': 'Guard (A)',
  'guardian-wa': 'Guard (WA)',
  gcds: 'GCDS',
  'gcds-adv': 'GCDS (A)',
  'gcds-wa': 'GCDS (WA)',
};
