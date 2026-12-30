import { ShipType, type ShipConfig, type WeaponType } from '@calc/ship';
import type { FactionId } from '@game/factions';

const PART_IMAGES = import.meta.glob<string>('../assets/ship-parts/*.webp', {
  eager: true,
  import: 'default',
});

function partImage(name: string): string {
  const file = name.toLowerCase().replaceAll(' ', '_');
  return PART_IMAGES[`../assets/ship-parts/${file}.webp`];
}

type PartTier =
  | 'standard'
  | 'technology'
  | 'discovery'
  | 'homebrew'
  | 'chassis';
type DieColor = 'yellow' | 'orange' | 'blue' | 'red' | 'pink';

export interface ShipPart {
  id: string;
  name: string;
  image: string;
  tier: PartTier;
  movement?: number;
  initiative?: number;
  energyUse?: number;
  energySource?: number;
  computer?: number;
  shield?: number;
  cannons?: readonly DieColor[];
  missiles?: readonly DieColor[];
  hull?: number;
  repair?: number;
  external?: boolean;
  drive?: boolean;
  orbitalOnly?: boolean;
}

function part(
  id: string,
  name: string,
  tier: PartTier,
  stats: Partial<ShipPart> = {}
): ShipPart {
  return { id, name, image: partImage(name), tier, ...stats };
}

// Curated from AsyncEclipse/DiscordBot data/parts.json. Duplicate aliases are
// intentionally excluded; community balance variants are isolated as homebrew.
export const SHIP_PARTS: readonly ShipPart[] = [
  part('ioc', 'Ion Cannon', 'standard', {
    energyUse: 1,
    cannons: ['yellow'],
  }),
  part('elc', 'Electron Computer', 'standard', {
    computer: 1,
  }),
  part('nud', 'Nuclear Drive', 'standard', {
    movement: 1,
    initiative: 1,
    energyUse: 1,
    drive: true,
  }),
  part('hul', 'Hull', 'standard', { hull: 1 }),
  part('nus', 'Nuclear Source', 'standard', {
    energySource: 3,
  }),

  part('anc', 'Antimatter Cannon', 'technology', {
    energyUse: 4,
    cannons: ['red'],
  }),
  part('plc', 'Plasma Cannon', 'technology', {
    energyUse: 2,
    cannons: ['orange'],
  }),
  part('rican', 'Rift Cannon', 'technology', {
    energyUse: 2,
    cannons: ['pink'],
  }),
  part('socan', 'Soliton Cannon', 'technology', {
    energyUse: 3,
    cannons: ['blue'],
  }),
  part('poc', 'Positron Computer', 'technology', {
    computer: 2,
    energyUse: 1,
  }),
  part('glc', 'Gluon Computer', 'technology', {
    computer: 3,
    energyUse: 2,
  }),
  part('fud', 'Fusion Drive', 'technology', {
    movement: 2,
    initiative: 2,
    energyUse: 2,
    drive: true,
  }),
  part('tad', 'Tachyon Drive', 'technology', {
    movement: 3,
    initiative: 3,
    energyUse: 3,
    drive: true,
  }),
  part('trd', 'Transition Drive', 'technology', {
    movement: 3,
    drive: true,
  }),
  part('cof', 'Conifold Field', 'technology', {
    hull: 3,
    energyUse: 2,
  }),
  part('imh', 'Improved Hull', 'technology', { hull: 2 }),
  part('seh', 'Sentient Hull', 'technology', {
    hull: 1,
    computer: 1,
  }),
  part('flm', 'Flux Missile', 'technology', {
    initiative: 1,
    missiles: ['yellow', 'yellow'],
  }),
  part('plm', 'Plasma Missile', 'technology', {
    energyUse: 1,
    missiles: ['orange', 'orange'],
  }),
  part('abs', 'Absorption Shield', 'technology', {
    shield: 1,
    energySource: 4,
  }),
  part('gas', 'Gauss Shield', 'technology', { shield: 1 }),
  part('phs', 'Phase Shield', 'technology', {
    shield: 2,
    energyUse: 1,
  }),
  part('fus', 'Fusion Source', 'technology', {
    energySource: 6,
  }),
  part('tas', 'Tachyon Source', 'technology', {
    energySource: 9,
  }),
  part('zes', 'Zero Point Source', 'technology', {
    energySource: 12,
  }),

  part('nod', 'Nonlinear Drive', 'discovery', {
    movement: 2,
    energySource: 2,
    drive: true,
  }),
  part('axc', 'Axion Computer', 'discovery', {
    computer: 2,
    initiative: 1,
  }),
  part('socha', 'Soliton Charger', 'discovery', {
    energyUse: 1,
    cannons: ['blue'],
  }),
  part('iod', 'Ion Disruptor', 'discovery', {
    initiative: 3,
    cannons: ['yellow'],
  }),
  part('cod', 'Conformal Drive', 'discovery', {
    movement: 4,
    initiative: 2,
    energyUse: 2,
    drive: true,
  }),
  part('jud', 'Jump Drive', 'discovery', {
    movement: 1,
    energyUse: 2,
    drive: true,
  }),
  part('shh', 'Shard Hull', 'discovery', { hull: 3 }),
  part('mos', 'Morph Shield', 'discovery', {
    shield: 1,
    repair: 1,
    initiative: 1,
  }),
  part('iot', 'Ion Turret', 'discovery', {
    cannons: ['yellow', 'yellow'],
  }),
  part('anm', 'Antimatter Missile', 'discovery', {
    missiles: ['red'],
  }),
  part('iom', 'Ion Missile', 'discovery', {
    missiles: ['yellow', 'yellow', 'yellow'],
  }),
  part('som', 'Soliton Missile', 'discovery', {
    initiative: 1,
    missiles: ['blue'],
  }),
  part('ricon', 'Rift Conductor', 'discovery', {
    energyUse: 1,
    hull: 1,
    cannons: ['pink'],
  }),
  part('fls', 'Flux Shield', 'discovery', {
    shield: 3,
    initiative: 1,
    energyUse: 2,
  }),
  part('ins', 'Inversion Shield', 'discovery', {
    shield: 2,
    energySource: 2,
  }),
  part('hyg', 'Hypergrid Source', 'discovery', {
    energySource: 11,
  }),
  part('mus', 'Muon Source', 'discovery', {
    initiative: 1,
    energySource: 2,
    external: true,
  }),
  part('plt', 'Plasma Turret', 'discovery', {
    energyUse: 3,
    cannons: ['orange', 'orange'],
  }),

  part('imhmod', 'Improved Hull Mod', 'homebrew', {
    initiative: -1,
    hull: 2,
  }),
  part('phsmod', 'Phase Shield Mod', 'homebrew', {
    initiative: 1,
    energyUse: 1,
    shield: 2,
  }),

  // The Exiles' replaceable starting turret is part of the Orbital chassis,
  // not one of the eighteen discovery tiles.
  part('iotexile', 'Ion Turret', 'chassis', {
    image: partImage('Ion Turret Exile'),
    energyUse: 1,
    cannons: ['yellow', 'yellow'],
    orbitalOnly: true,
  }),
];

export const PART_BY_ID = new Map(SHIP_PARTS.map((entry) => [entry.id, entry]));
type ShipPartId = string;

export type BlueprintShipType =
  | typeof ShipType.Interceptor
  | typeof ShipType.Cruiser
  | typeof ShipType.Dreadnought
  | typeof ShipType.Starbase
  | typeof ShipType.Orbital;

const BLUEPRINT_SHIP_TYPES: readonly ShipType[] = [
  ShipType.Interceptor,
  ShipType.Cruiser,
  ShipType.Dreadnought,
  ShipType.Starbase,
  ShipType.Orbital,
];

export function isBlueprintShipType(type: ShipType): type is BlueprintShipType {
  return BLUEPRINT_SHIP_TYPES.includes(type);
}

export interface ShipBlueprint {
  slots: Array<ShipPartId | null>;
  muonSource: boolean;
}

interface SlotPosition {
  left: number;
  top: number;
  width: number;
  height: number;
  row: number;
  column: number;
}

interface BlueprintLayout {
  slots: number;
  aspectRatio: number;
  positions: readonly SlotPosition[];
}

export const BLUEPRINT_LAYOUTS: Record<BlueprintShipType, BlueprintLayout> = {
  [ShipType.Interceptor]: {
    slots: 4,
    aspectRatio: 817 / 766,
    positions: [
      { left: 0.8, top: 50.9, width: 33.2, height: 37.7, row: 2, column: 1 },
      { left: 32.7, top: 21.5, width: 35.1, height: 35.8, row: 1, column: 2 },
      { left: 66.2, top: 50.9, width: 33.6, height: 37.7, row: 2, column: 3 },
      { left: 32.8, top: 57.3, width: 35.0, height: 36.0, row: 3, column: 2 },
    ],
  },
  [ShipType.Cruiser]: {
    slots: 6,
    aspectRatio: 817 / 769,
    positions: [
      { left: 0.8, top: 27.6, width: 33.4, height: 36.0, row: 2, column: 1 },
      { left: 34.3, top: 22.0, width: 31.7, height: 35.5, row: 1, column: 2 },
      { left: 66.0, top: 27.6, width: 33.0, height: 36.0, row: 2, column: 3 },
      { left: 0.8, top: 63.5, width: 33.4, height: 34.3, row: 4, column: 1 },
      { left: 34.3, top: 57.5, width: 31.7, height: 34.0, row: 3, column: 2 },
      { left: 66.0, top: 63.5, width: 33.0, height: 34.3, row: 4, column: 3 },
    ],
  },
  [ShipType.Dreadnought]: {
    slots: 8,
    aspectRatio: 1088 / 775,
    positions: [
      { left: 1.2, top: 28.1, width: 25.0, height: 36.0, row: 2, column: 1 },
      { left: 25.0, top: 22.6, width: 25.3, height: 35.2, row: 1, column: 2 },
      { left: 50.3, top: 22.6, width: 23.9, height: 35.2, row: 1, column: 3 },
      { left: 74.2, top: 28.1, width: 25.1, height: 36.0, row: 2, column: 4 },
      { left: 1.2, top: 64.0, width: 25.0, height: 35.4, row: 4, column: 1 },
      { left: 26.2, top: 57.8, width: 24.1, height: 33.8, row: 3, column: 2 },
      { left: 50.3, top: 57.8, width: 23.9, height: 33.8, row: 3, column: 3 },
      { left: 74.2, top: 64.0, width: 25.1, height: 33.7, row: 4, column: 4 },
    ],
  },
  [ShipType.Starbase]: {
    slots: 5,
    aspectRatio: 817 / 766,
    positions: [
      { left: 0.8, top: 21.4, width: 35.2, height: 36.0, row: 1, column: 1 },
      { left: 34.3, top: 32.9, width: 31.7, height: 35.6, row: 2, column: 2 },
      { left: 64.4, top: 21.4, width: 35.4, height: 36.0, row: 1, column: 3 },
      { left: 0.8, top: 57.4, width: 35.2, height: 36.0, row: 3, column: 1 },
      { left: 64.4, top: 57.4, width: 35.4, height: 36.0, row: 3, column: 3 },
    ],
  },
  [ShipType.Orbital]: {
    slots: 3,
    aspectRatio: 817 / 766,
    positions: [
      { left: 0.8, top: 56.0, width: 35.2, height: 37.4, row: 3, column: 1 },
      { left: 32.7, top: 38.5, width: 35.1, height: 35.8, row: 2, column: 2 },
      { left: 64.4, top: 21.4, width: 35.4, height: 36.0, row: 1, column: 3 },
    ],
  },
};

const DEFAULT_SLOTS: Record<BlueprintShipType, Array<ShipPartId | null>> = {
  [ShipType.Interceptor]: ['nus', 'ioc', null, 'nud'],
  [ShipType.Cruiser]: ['elc', 'ioc', null, 'nus', 'hul', 'nud'],
  [ShipType.Dreadnought]: [
    'elc',
    'ioc',
    'ioc',
    null,
    'nus',
    'hul',
    'hul',
    'nud',
  ],
  [ShipType.Starbase]: ['elc', null, 'ioc', 'hul', 'hul'],
  [ShipType.Orbital]: ['hul', 'iotexile', 'elc'],
};

function factionStartingSlots(
  type: BlueprintShipType,
  factionId: FactionId | undefined
): Array<ShipPartId | null> {
  const slots = [...DEFAULT_SLOTS[type]];
  if (factionId === 'orion') {
    const empty = slots.indexOf(null);
    if (empty >= 0) slots[empty] = 'gas';
  } else if (factionId === 'exiles' && type !== ShipType.Orbital) {
    const empty = slots.indexOf(null);
    if (empty >= 0) slots[empty] = 'elc';
  } else if (factionId === 'planta') {
    if (type === ShipType.Interceptor) {
      return ['nus', 'ioc', 'nud', null];
    }
    if (type === ShipType.Cruiser) {
      return ['nus', 'ioc', null, null, 'hul', 'nud'];
    }
    if (type === ShipType.Dreadnought) {
      return ['nus', 'ioc', 'ioc', null, null, 'hul', 'hul', 'nud'];
    }
    if (type === ShipType.Starbase) {
      return ['elc', 'hul', 'ioc', null, 'hul'];
    }
  }
  return slots;
}

const PLANTA_BLOCKED_SLOTS: Partial<Record<BlueprintShipType, number>> = {
  [ShipType.Interceptor]: 3,
  [ShipType.Cruiser]: 3,
  [ShipType.Dreadnought]: 4,
  [ShipType.Starbase]: 3,
};

export function isBlueprintSlotBlocked(
  type: BlueprintShipType,
  slot: number,
  factionId: FactionId | undefined = ''
): boolean {
  return factionId === 'planta' && PLANTA_BLOCKED_SLOTS[type] === slot;
}

export function createStartingBlueprint(
  type: BlueprintShipType,
  factionId: FactionId | undefined = ''
): ShipBlueprint {
  return { slots: factionStartingSlots(type, factionId), muonSource: false };
}

export function cloneShipBlueprint(blueprint: ShipBlueprint): ShipBlueprint {
  return { slots: [...blueprint.slots], muonSource: blueprint.muonSource };
}

export function partAllowedInSlot(
  type: BlueprintShipType,
  entry: ShipPart
): boolean {
  if (entry.external) return false;
  if (entry.orbitalOnly && type !== ShipType.Orbital) return false;
  if (
    entry.drive &&
    (type === ShipType.Starbase || type === ShipType.Orbital)
  ) {
    return false;
  }
  return true;
}

export function normalizeShipBlueprint(
  type: BlueprintShipType,
  value: unknown,
  factionId: FactionId | undefined = ''
): ShipBlueprint | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const candidate = value as Partial<ShipBlueprint>;
  if (!Array.isArray(candidate.slots)) return undefined;
  if (candidate.slots.length !== BLUEPRINT_LAYOUTS[type].slots)
    return undefined;

  const slots: Array<ShipPartId | null> = [];
  for (const [slot, partId] of candidate.slots.entries()) {
    if (isBlueprintSlotBlocked(type, slot, factionId)) {
      slots.push(null);
      continue;
    }
    if (partId === null) {
      slots.push(null);
      continue;
    }
    if (typeof partId !== 'string') return undefined;
    const entry = PART_BY_ID.get(partId);
    if (!entry || !partAllowedInSlot(type, entry)) return undefined;
    slots.push(partId);
  }

  return { slots, muonSource: candidate.muonSource === true };
}

interface ChassisStats {
  initiative: number;
  energy: number;
  computers: number;
  shields: number;
  hull: number;
}

function chassisStats(
  type: BlueprintShipType,
  factionId: FactionId | undefined = ''
): ChassisStats {
  const stats: ChassisStats = {
    initiative:
      type === ShipType.Interceptor
        ? 2
        : type === ShipType.Cruiser
          ? 1
          : type === ShipType.Starbase
            ? 4
            : 0,
    energy: type === ShipType.Starbase ? 3 : 0,
    computers: 0,
    shields: 0,
    hull: 0,
  };

  if (
    factionId === 'eridani' &&
    type !== ShipType.Starbase &&
    type !== ShipType.Orbital
  ) {
    stats.energy = 1;
  } else if (factionId === 'orion') {
    stats.initiative += 1;
    stats.energy =
      type === ShipType.Interceptor
        ? 1
        : type === ShipType.Cruiser
          ? 2
          : type === ShipType.Dreadnought
            ? 3
            : stats.energy;
  } else if (factionId === 'planta') {
    stats.initiative =
      type === ShipType.Interceptor || type === ShipType.Cruiser
        ? 0
        : type === ShipType.Starbase
          ? 2
          : stats.initiative;
    stats.energy = type === ShipType.Starbase ? 5 : 2;
    stats.computers = 1;
  } else if (factionId === 'rho-indi') {
    stats.shields = 1;
    if (type === ShipType.Interceptor || type === ShipType.Cruiser) {
      stats.initiative += 1;
    }
  }

  if (type === ShipType.Orbital) {
    stats.initiative = 0;
    stats.energy = 4;
    stats.hull = 2;
  }

  return stats;
}

function emptyWeaponCounts(): Record<WeaponType, number> {
  return { ion: 0, plasma: 0, soliton: 0, antimatter: 0 };
}

function weaponForColor(color: Exclude<DieColor, 'pink'>): WeaponType {
  return color === 'yellow'
    ? 'ion'
    : color === 'orange'
      ? 'plasma'
      : color === 'blue'
        ? 'soliton'
        : 'antimatter';
}

interface BlueprintReadout {
  config: Required<ShipConfig>;
  energySource: number;
  energyUse: number;
  energyBalance: number;
  movement: number;
}

export function calculateBlueprint(
  type: BlueprintShipType,
  blueprint: ShipBlueprint,
  factionId: FactionId | undefined = ''
): BlueprintReadout {
  const chassis = chassisStats(type, factionId);
  const config: Required<ShipConfig> = {
    hull: chassis.hull,
    computers: chassis.computers,
    shields: chassis.shields,
    initiative: chassis.initiative,
    cannons: emptyWeaponCounts(),
    missiles: emptyWeaponCounts(),
    rift: 0,
    heal: 0,
  };
  let energySource = chassis.energy;
  let energyUse = 0;
  let movement = 0;
  const ids = [
    ...blueprint.slots.map((id, slot) =>
      isBlueprintSlotBlocked(type, slot, factionId) ? null : id
    ),
    blueprint.muonSource ? 'mus' : null,
  ];

  for (const id of ids) {
    if (!id) continue;
    const entry = PART_BY_ID.get(id);
    if (!entry) continue;
    config.hull += entry.hull ?? 0;
    config.computers += entry.computer ?? 0;
    config.shields += entry.shield ?? 0;
    config.initiative += entry.initiative ?? 0;
    config.heal += entry.repair ?? 0;
    energySource += entry.energySource ?? 0;
    energyUse += entry.energyUse ?? 0;
    movement = Math.max(movement, entry.movement ?? 0);
    entry.cannons?.forEach((color) => {
      if (color === 'pink') config.rift += 1;
      else {
        const weapon = weaponForColor(color);
        config.cannons![weapon] = (config.cannons![weapon] ?? 0) + 1;
      }
    });
    entry.missiles?.forEach((color) => {
      if (color !== 'pink') {
        const weapon = weaponForColor(color);
        config.missiles![weapon] = (config.missiles![weapon] ?? 0) + 1;
      }
    });
  }

  return {
    config,
    energySource,
    energyUse,
    energyBalance: energySource - energyUse,
    movement,
  };
}

type PartGroupLabel =
  | 'Weapons'
  | 'Computers'
  | 'Shields'
  | 'Hull'
  | 'Drives'
  | 'Energy'
  | 'Homebrew';

interface PartGroup {
  label: PartGroupLabel;
  parts: readonly ShipPart[];
}

const PART_GROUP_ORDER: readonly PartGroupLabel[] = [
  'Weapons',
  'Computers',
  'Shields',
  'Hull',
  'Drives',
  'Energy',
  'Homebrew',
];

const DAMAGE_TYPE_ORDER: Record<DieColor, number> = {
  yellow: 1,
  orange: 2,
  blue: 3,
  red: 4,
  pink: 5,
};

function damageTypeOrder(entry: ShipPart): number {
  const dice = [...(entry.cannons ?? []), ...(entry.missiles ?? [])];
  return dice.length === 0
    ? 0
    : Math.min(...dice.map((color) => DAMAGE_TYPE_ORDER[color]));
}

function damageDiceCount(entry: ShipPart): number {
  return (entry.cannons?.length ?? 0) + (entry.missiles?.length ?? 0);
}

function partGroupLabel(entry: ShipPart): PartGroupLabel {
  if (entry.tier === 'homebrew') return 'Homebrew';
  if (entry.drive) return 'Drives';
  if (entry.cannons || entry.missiles) return 'Weapons';
  if (entry.shield) return 'Shields';
  if (entry.hull) return 'Hull';
  if (entry.computer) return 'Computers';
  return 'Energy';
}

/** Cannons before missiles, then weakest to strongest. */
function partSortValues(entry: ShipPart): number[] {
  return [
    entry.missiles ? 1 : 0,
    damageTypeOrder(entry),
    damageDiceCount(entry),
    entry.movement ?? 0,
    entry.shield ?? 0,
    entry.hull ?? 0,
    entry.computer ?? 0,
    entry.initiative ?? 0,
    entry.energySource ?? 0,
    entry.energyUse ?? 0,
  ];
}

function compareParts(left: ShipPart, right: ShipPart): number {
  const rightValues = partSortValues(right);
  return (
    partSortValues(left)
      .map((value, index) => value - rightValues[index])
      .find((difference) => difference !== 0) ?? 0
  );
}

export function partGroups(type: BlueprintShipType): PartGroup[] {
  const available = SHIP_PARTS.filter(
    (entry) => entry.tier !== 'chassis' && partAllowedInSlot(type, entry)
  );
  if (type === ShipType.Orbital) {
    available.push(PART_BY_ID.get('iotexile')!);
  }
  return PART_GROUP_ORDER.map((label) => ({
    label,
    parts: available
      .filter((entry) => partGroupLabel(entry) === label)
      .sort(compareParts),
  })).filter((group) => group.parts.length > 0);
}
