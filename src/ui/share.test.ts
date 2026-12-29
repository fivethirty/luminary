import { describe, test, expect } from 'bun:test';
import { ShipType } from '@calc/ship';
import {
  isNpcFleet,
  replaceFleets,
  resetFleets,
  setDefenderSide,
  setFleetFaction,
  state,
  type FleetState,
} from '@ui/state';
import {
  encodeBattleHash,
  parseBattleHash,
  battleUrl,
  formatChatReport,
} from './share';
import { battleLink, simulationResults } from './test-helpers';
import { calculateBlueprint, createStartingBlueprint } from './ship-parts';
import {
  getStartingShipConfig,
  matchShipPreset,
  SHIP_QUANTITY_LIMITS,
} from './ship-presets';

function fleet(overrides: Partial<FleetState> = {}): FleetState {
  return {
    id: 'fleet-0',
    name: 'Defender',
    shipTypes: [],
    antimatterSplitter: false,
    plannerType: 'optimal',
    ...overrides,
  };
}

function battle(): FleetState[] {
  return [
    fleet({
      shipTypes: [
        {
          id: 'ship-1',
          type: ShipType.Guardian,
          quantity: 1,
          config: {
            hull: 2,
            computers: 2,
            shields: 0,
            initiative: 3,
            heal: 0,
            rift: 0,
            cannons: { ion: 3, plasma: 0, soliton: 0, antimatter: 0 },
            missiles: { ion: 0, plasma: 0, soliton: 0, antimatter: 0 },
          },
        },
      ],
    }),
    fleet({
      id: 'fleet-1',
      name: 'Attacker',
      antimatterSplitter: true,
      plannerType: 'dps',
      shipTypes: [
        {
          id: 'ship-2',
          type: ShipType.Cruiser,
          quantity: 2,
          blueprint: createStartingBlueprint(ShipType.Cruiser),
          config: getStartingShipConfig('cruiser').config,
        },
      ],
    }),
  ];
}

describe('encodeBattleHash', () => {
  test('produces a short URL-safe hash', () => {
    const hash = encodeBattleHash(battle());
    expect(hash).toMatch(/^#5[\w-]+$/);
    expect(hash.length).toBeLessThan(20);
  });

  test('stays short for a seven-fleet battle with every slot changed', () => {
    const slots = ['anc', 'anc', 'anc', 'anc', 'zes', 'seh', 'seh', 'trd'];
    const fleets = Array.from({ length: 7 }, (_, index) =>
      fleet({
        id: `fleet-${index}`,
        shipTypes: [
          {
            id: `ship-${index}`,
            type: ShipType.Dreadnought,
            quantity: 2,
            blueprint: { slots, muonSource: true },
            config: {},
          },
        ],
      })
    );
    const hash = encodeBattleHash(fleets);
    expect(hash.length).toBeLessThan(110);
    expect(
      parseBattleHash(hash)!.map((entry) => entry.shipTypes[0].blueprint)
    ).toEqual(fleets.map(() => ({ slots, muonSource: true })));
  });

  test('names an NPC variant when the config matches it exactly', () => {
    const fleets = battle();
    fleets[0].shipTypes[0].config = {
      hull: 3,
      computers: 1,
      shields: 1,
      initiative: 2,
      heal: 0,
      rift: 0,
      cannons: { ion: 0, plasma: 2, soliton: 0, antimatter: 0 },
      missiles: { ion: 0, plasma: 0, soliton: 0, antimatter: 0 },
    };
    const decoded = parseBattleHash(encodeBattleHash(fleets))!;
    const [guardian] = decoded[0].shipTypes;
    expect(matchShipPreset(guardian.type, guardian.config)).toBe('guardian-wa');
  });

  test('round-trips NPC targeting for player fleets', () => {
    const fleets = battle();
    fleets[1].plannerType = 'npc';

    const hash = encodeBattleHash(fleets);
    expect(parseBattleHash(hash)?.[1].plannerType).toBe('npc');
  });

  test('returns an empty string when there is nothing to share', () => {
    expect(encodeBattleHash([fleet(), fleet({ id: 'fleet-1' })])).toBe('');
  });

  test('round-trips additional attackers', () => {
    const fleets = battle();
    fleets.push(
      fleet({
        id: 'fleet-2',
        name: 'Attacker 2',
        shipTypes: [
          {
            id: 'ship-3',
            type: ShipType.Interceptor,
            quantity: 4,
            config: { initiative: 3 },
          },
        ],
      })
    );
    const decoded = parseBattleHash(encodeBattleHash(fleets))!;
    expect(decoded[2].shipTypes[0]).toMatchObject({
      type: ShipType.Interceptor,
      quantity: 4,
    });
  });

  test('round-trips factions', () => {
    const fleets = [
      fleet({ factionId: 'terran' }),
      fleet({ id: 'fleet-1', factionId: 'rho-indi' }),
    ];

    const decoded = parseBattleHash(encodeBattleHash(fleets))!;
    expect(decoded.map((entry) => entry.factionId)).toEqual([
      'terran',
      'rho-indi',
    ]);
  });

  test('supports six player attackers plus neutrals', () => {
    const fleets = battle();
    for (let index = 2; index < 7; index++) {
      fleets.push(
        fleet({
          id: `fleet-${index}`,
          name: `Attacker ${index}`,
          shipTypes: [
            {
              id: `ship-${index}`,
              type: ShipType.Interceptor,
              quantity: 1,
              config: { initiative: 3 },
            },
          ],
        })
      );
    }

    const hash = encodeBattleHash(fleets);
    expect(parseBattleHash(hash)).toHaveLength(7);
  });

  test('round-trips ordered slots and the external Muon Source', () => {
    const fleets = battle();
    const blueprint = createStartingBlueprint(ShipType.Cruiser);
    blueprint.muonSource = true;
    fleets[1].shipTypes[0] = {
      id: 'tile-cruiser',
      type: ShipType.Cruiser,
      quantity: 1,
      blueprint,
      config: calculateBlueprint(ShipType.Cruiser, blueprint).config,
    };

    const hash = encodeBattleHash(fleets);
    const decoded = parseBattleHash(hash)![1].shipTypes[0];
    expect(decoded.blueprint).toEqual(blueprint);
    expect(decoded.config).toEqual(
      calculateBlueprint(ShipType.Cruiser, blueprint).config
    );
  });

  test('round-trips homebrew part IDs and their derived combat stats', () => {
    const fleets = battle();
    const blueprint = createStartingBlueprint(ShipType.Cruiser);
    blueprint.slots[1] = 'imhmod';
    blueprint.slots[2] = 'phsmod';
    fleets[1].shipTypes[0] = {
      id: 'homebrew-cruiser',
      type: ShipType.Cruiser,
      quantity: 1,
      blueprint,
      config: calculateBlueprint(ShipType.Cruiser, blueprint).config,
    };

    const hash = encodeBattleHash(fleets);
    const decoded = parseBattleHash(hash)![1].shipTypes[0];
    expect(decoded.blueprint).toEqual(blueprint);
    expect(decoded.config).toEqual(
      calculateBlueprint(ShipType.Cruiser, blueprint).config
    );
    expect(decoded.config).toMatchObject({
      hull: 3,
      shields: 2,
      initiative: 2,
    });
  });
});

describe('parseBattleHash', () => {
  test('remembers the Ancients before any of their ships are added', () => {
    resetFleets();
    setFleetFaction('fleet-0', 'eridani');
    setDefenderSide('fleet-0', 'npc');
    const hash = encodeBattleHash(state.fleets);
    expect(hash).not.toBe('');

    replaceFleets(parseBattleHash(hash)!);
    expect(isNpcFleet(state.fleets[0])).toBe(true);
    expect(state.fleets[0].shipTypes.map((ship) => ship.quantity)).toEqual([
      0, 0, 0,
    ]);
    expect(encodeBattleHash(state.fleets)).toBe(hash);
  });

  test('drops the Antimatter Splitter from NPC fleets', () => {
    const decoded = parseBattleHash(
      battleLink(
        {
          antimatterSplitter: true,
          ships: [{ preset: 'guardian-adv', quantity: 1 }],
        },
        {
          antimatterSplitter: true,
          ships: [{ preset: 'interceptor', quantity: 3 }],
        }
      )
    )!;

    expect(decoded[0].antimatterSplitter).toBe(false);
    expect(decoded[1].antimatterSplitter).toBe(true);
    expect(
      parseBattleHash(encodeBattleHash(decoded))![0].antimatterSplitter
    ).toBe(false);
  });

  test('round-trips a battle', () => {
    const decoded = parseBattleHash(encodeBattleHash(battle()))!;

    expect(decoded).toHaveLength(2);
    expect(decoded[0].shipTypes[0].type).toBe(ShipType.Guardian);
    expect(decoded[0].shipTypes[0].quantity).toBe(1);
    expect(decoded[0].shipTypes[0].config).toEqual(
      battle()[0].shipTypes[0].config
    );
    expect(decoded[1].shipTypes[0].type).toBe(ShipType.Cruiser);
    expect(decoded[1].shipTypes[0].quantity).toBe(2);
    expect(decoded[1].shipTypes[0].config).toEqual(
      battle()[1].shipTypes[0].config
    );
    expect(decoded[1].antimatterSplitter).toBe(true);
    expect(decoded[1].plannerType).toBe('dps');
    expect(decoded.map((f) => f.id)).toEqual(['fleet-0', 'fleet-1']);
    expect(decoded.every((f) => f.name === '')).toBe(true);
  });

  test('expands a preset variant into its full config', () => {
    const decoded = parseBattleHash(
      battleLink({ ships: [{ preset: 'ancient-adv', quantity: 2 }] })
    )!;
    expect(decoded[0].shipTypes[0].type).toBe(ShipType.Ancient);
    expect(decoded[0].shipTypes[0].quantity).toBe(2);
    expect(decoded[0].shipTypes[0].config.hull).toBe(2);
    expect(decoded[0].shipTypes[0].config.cannons?.plasma).toBe(1);
  });

  test('clamps quantities to the UI limit', () => {
    const decoded = parseBattleHash(
      battleLink({ ships: [{ preset: 'guardian', quantity: 16 }] })
    )!;
    expect(decoded[0].shipTypes[0].quantity).toBe(
      SHIP_QUANTITY_LIMITS[ShipType.Guardian]
    );
  });

  test('rejects links from other versions', () => {
    const hash = encodeBattleHash(battle());
    expect(parseBattleHash(hash)).not.toBeNull();
    expect(parseBattleHash(hash.replace('#5', '#4'))).toBeNull();
    expect(parseBattleHash(hash.slice(1))).toBeNull();
  });

  test('rejects a missing or damaged code', () => {
    const hash = encodeBattleHash(battle());
    expect(parseBattleHash('#')).toBeNull();
    expect(parseBattleHash('#5')).toBeNull();
    expect(parseBattleHash(hash.slice(0, -1))).toBeNull();
    expect(parseBattleHash(`${hash}AA`)).toBeNull();
  });

  test('returns null when nothing battle-related is present', () => {
    expect(parseBattleHash('')).toBeNull();
    expect(parseBattleHash('#results')).toBeNull();
  });

  test('drops NPCs from attacker fleets', () => {
    const decoded = parseBattleHash(
      battleLink(
        {},
        {
          ships: [
            { preset: 'ancient', quantity: 2 },
            { preset: 'starbase', quantity: 1 },
            { preset: 'cruiser', quantity: 1 },
          ],
        }
      )
    )!;
    expect(decoded[1].shipTypes.map((s) => s.type)).toEqual([
      ShipType.Starbase,
      ShipType.Cruiser,
    ]);
  });

  test('does not mix player and NPC ships in the defender fleet', () => {
    const decoded = parseBattleHash(
      battleLink({
        ships: [
          { preset: 'cruiser', quantity: 1 },
          { preset: 'ancient', quantity: 2 },
        ],
      })
    )!;
    expect(decoded[0].shipTypes.map((s) => s.type)).toEqual([ShipType.Cruiser]);
  });

  test('drops dreadnoughts from Rho Indi fleets while decoding', () => {
    const decoded = parseBattleHash(
      battleLink(
        {},
        {
          factionId: 'rho-indi',
          ships: [
            { preset: 'dreadnought', quantity: 2 },
            { preset: 'cruiser', quantity: 1 },
          ],
        }
      )
    )!;

    expect(decoded[1].shipTypes.map((ship) => ship.type)).toEqual([
      ShipType.Cruiser,
    ]);
  });

  test('reconciles faction-invalid structures while decoding', () => {
    const exiles = parseBattleHash(
      battleLink({
        factionId: 'exiles',
        ships: [{ preset: 'starbase', quantity: 3 }],
      })
    )!;
    expect(exiles[0].shipTypes).toEqual([
      expect.objectContaining({
        type: ShipType.Orbital,
        quantity: 1,
        config: expect.objectContaining({ initiative: 0 }),
      }),
    ]);

    const terran = parseBattleHash(
      battleLink({
        factionId: 'terran',
        ships: [{ preset: 'orbital', quantity: 1 }],
      })
    )!;
    expect(terran[0].shipTypes).toEqual([
      expect.objectContaining({
        type: ShipType.Starbase,
        quantity: 1,
        config: expect.objectContaining({ initiative: 4 }),
      }),
    ]);
  });

  test('falls back to the starting blueprint for parts a ship cannot use', () => {
    const [defender] = parseBattleHash(
      battleLink({
        ships: [
          {
            preset: 'starbase',
            quantity: 1,
            // Structures cannot carry a drive.
            blueprint: {
              slots: ['elc', 'nud', 'ioc', 'hul', 'hul'],
              muonSource: false,
            },
          },
        ],
      })
    )!;
    expect(defender.shipTypes[0].blueprint).toEqual(
      createStartingBlueprint(ShipType.Starbase)
    );
  });

  test('keeps the same discovery on several ships in a fleet', () => {
    const blueprints = [
      { slots: ['nus', 'ioc', 'shh', 'nud'], muonSource: true },
      { slots: ['elc', 'ioc', 'shh', 'nus', 'hul', 'nud'], muonSource: true },
    ];
    const [defender] = parseBattleHash(
      battleLink({
        ships: [
          { preset: 'interceptor', quantity: 1, blueprint: blueprints[0] },
          { preset: 'cruiser', quantity: 1, blueprint: blueprints[1] },
        ],
      })
    )!;
    expect(defender.shipTypes.map((ship) => ship.blueprint!)).toEqual(
      blueprints
    );
  });
});

describe('battleUrl', () => {
  test('builds a full URL from the current location', () => {
    const url = battleUrl(battle());
    expect(url.startsWith(window.location.origin)).toBe(true);
    expect(url).toContain(encodeBattleHash(battle()));
  });
});

describe('formatChatReport', () => {
  const results = simulationResults({
    victoryProbability: { 'fleet-0': 0.218, 'fleet-1': 0.734 },
    drawProbability: 0.048,
    expectedSurvivors: {
      'fleet-0': {},
      'fleet-1': { Cruiser: 1.4 },
    },
  });

  test('includes the matchup, odds rows, and share link', () => {
    const report = formatChatReport(
      battle(),
      results,
      'https://example.com/?v=1'
    );

    expect(report).toContain('⚔ Guardian  vs  2× Cruiser');
    expect(report).toContain('Defender   21.8%');
    expect(report).toContain('Attacker   73.4%');
    expect(report).toContain('Draw        4.8%');
    expect(report).toContain('Avg survivors (wins): Attacker 1.4× Cruiser');
    expect(report.endsWith('https://example.com/?v=1')).toBe(true);
  });

  test('wraps the odds table in a code fence for chat clients', () => {
    const report = formatChatReport(battle(), results);
    const lines = report.split('\n');
    expect(lines[1]).toBe('```');
    expect(lines[lines.length - 1]).toBe('```');
  });

  test('says when the odds come from a fallback', () => {
    const fallbackNote = 'Too complex for Optimal. Used Max DPS removal.';
    expect(formatChatReport(battle(), { ...results, fallbackNote })).toContain(
      `\n\n${fallbackNote}\n\`\`\``
    );
  });

  test('draws bars proportional to the odds', () => {
    const report = formatChatReport(battle(), results);
    const attackerLine = report
      .split('\n')
      .find((line) => line.startsWith('Attacker'))!;
    expect(attackerLine).toContain('█'.repeat(15) + '░'.repeat(5));
  });

  test('omits the draw row and survivors when empty', () => {
    const report = formatChatReport(
      battle(),
      simulationResults({
        victoryProbability: { 'fleet-0': 1, 'fleet-1': 0 },
        drawProbability: 0,
        expectedSurvivors: {},
      })
    );
    expect(report).not.toContain('Draw');
    expect(report).not.toContain('Avg survivors');
    expect(report).toContain('Attacker    0.0%');
  });
});
