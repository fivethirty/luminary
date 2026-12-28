import { describe, expect, test } from 'bun:test';
import {
  FACTIONS,
  PLAYER_FLEET_COLORS,
  type FactionId,
} from './fleet-metadata';
import {
  CODE_COLORS,
  CODE_FACTIONS,
  CODE_PARTS,
  CODE_PRESETS,
  decodeBattleCode,
  encodeBattleCode,
  type CodedFleet,
} from './share-code';
import {
  createStartingBlueprint,
  SHIP_PARTS,
  type BlueprintShipType,
} from './ship-parts';
import {
  getStartingShipConfig,
  SHIP_NAMES,
  type ShipDropdownOption,
} from './ship-presets';

const BATTLE: CodedFleet[] = [
  {
    factionId: '',
    colorId: undefined,
    antimatterSplitter: false,
    plannerType: 'optimal',
    ships: [{ preset: 'guardian-wa', quantity: 1 }],
  },
  {
    factionId: 'orion',
    colorId: 'red',
    antimatterSplitter: true,
    plannerType: 'dps',
    ships: [
      {
        preset: 'cruiser',
        quantity: 2,
        blueprint: {
          slots: ['elc', 'plc', null, 'nus', 'hul', 'nud'],
          muonSource: true,
        },
      },
      {
        preset: 'interceptor',
        quantity: 8,
        blueprint: { slots: ['nus', 'ioc', 'gas', 'nud'], muonSource: false },
      },
    ],
  },
];
// A published link. If this changes, existing links break: add a new version.
const BATTLE_CODE = 'QAaDxUJo8ABwA';

describe('battle code', () => {
  test('keeps published codes stable', () => {
    expect(encodeBattleCode(BATTLE)).toBe(BATTLE_CODE);
    expect(decodeBattleCode(BATTLE_CODE)).toEqual(BATTLE);
  });

  // Codes store only the parts that differ from these. If one changes, existing
  // links would load a different ship: add a new version.
  test('keeps the starting blueprints that codes depend on', () => {
    const starting = (factionId: FactionId) =>
      CODE_PRESETS.slice(0, 5).map((preset) =>
        createStartingBlueprint(
          getStartingShipConfig(preset).type as BlueprintShipType,
          factionId
        )
          .slots.map((part) => part ?? '_')
          .join('-')
      );
    const standard = [
      'nus-ioc-_-nud',
      'elc-ioc-_-nus-hul-nud',
      'elc-ioc-ioc-_-nus-hul-hul-nud',
      'elc-_-ioc-hul-hul',
      'hul-iotexile-elc',
    ];
    const special: Partial<Record<FactionId, string[]>> = {
      orion: [
        'nus-ioc-gas-nud',
        'elc-ioc-gas-nus-hul-nud',
        'elc-ioc-ioc-gas-nus-hul-hul-nud',
        'elc-gas-ioc-hul-hul',
        'hul-iotexile-elc',
      ],
      exiles: [
        'nus-ioc-elc-nud',
        'elc-ioc-elc-nus-hul-nud',
        'elc-ioc-ioc-elc-nus-hul-hul-nud',
        'elc-elc-ioc-hul-hul',
        'hul-iotexile-elc',
      ],
      planta: [
        'nus-ioc-nud-_',
        'nus-ioc-_-_-hul-nud',
        'nus-ioc-ioc-_-_-hul-hul-nud',
        'elc-hul-ioc-_-hul',
        'hul-iotexile-elc',
      ],
    };
    for (const factionId of CODE_FACTIONS) {
      expect(starting(factionId)).toEqual(special[factionId] ?? standard);
    }
  });

  test('can encode every preset, faction, color, and part', () => {
    expect([...CODE_PRESETS].sort()).toEqual(
      (Object.keys(SHIP_NAMES) as ShipDropdownOption[]).sort()
    );
    expect([...CODE_FACTIONS].sort()).toEqual(
      FACTIONS.map((faction) => faction.id).sort()
    );
    expect([...CODE_COLORS].sort()).toEqual(
      ['neutral' as const, ...PLAYER_FLEET_COLORS.map(({ id }) => id)].sort()
    );
    expect(CODE_PARTS.filter((part) => part !== null).sort()).toEqual(
      SHIP_PARTS.filter((part) => !part.external)
        .map((part) => part.id)
        .sort()
    );
    expect(CODE_PARTS.length).toBeLessThanOrEqual(64);
  });

  test('rejects codes that are cut short, extended, or misspelled', () => {
    for (let length = 0; length < BATTLE_CODE.length; length++) {
      expect(decodeBattleCode(BATTLE_CODE.slice(0, length))).toBeNull();
    }
    expect(decodeBattleCode(`${BATTLE_CODE}A`)).toBeNull();
    expect(decodeBattleCode(`${BATTLE_CODE.slice(0, -1)}!`)).toBeNull();
  });
});
