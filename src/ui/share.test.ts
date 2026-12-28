import { describe, test, expect } from 'bun:test';
import { ShipType } from '@calc/ship';
import type { FleetState } from '@ui/state';
import {
  encodeBattleQuery,
  parseBattleQuery,
  battleUrl,
  battleLabel,
  formatChatReport,
} from './share';
import { exactResults, monteCarloResults } from './test-helpers';
import { calculateBlueprint, createStartingBlueprint } from './ship-parts';
import { getStartingShipConfig } from './ship-presets';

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

describe('encodeBattleQuery', () => {
  test('produces a short URL-safe query', () => {
    const query = encodeBattleQuery(battle());
    expect(query).toMatch(/^b=4[\w-]+$/);
    expect(query.length).toBeLessThan(20);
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
    const query = encodeBattleQuery(fleets);
    expect(query.length).toBeLessThan(110);
    expect(
      parseBattleQuery(query)!.map((entry) => entry.shipTypes[0].blueprint)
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
    const decoded = parseBattleQuery(encodeBattleQuery(fleets))!;
    expect(battleLabel(decoded)).toBe('Guardian (WA) vs 2× Cruiser');
  });

  test('round-trips NPC targeting for player fleets', () => {
    const fleets = battle();
    fleets[1].plannerType = 'npc';

    const query = encodeBattleQuery(fleets);
    expect(parseBattleQuery(query)?.[1].plannerType).toBe('npc');
  });

  test('returns an empty string when there is nothing to share', () => {
    expect(encodeBattleQuery([fleet(), fleet({ id: 'fleet-1' })])).toBe('');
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
    const decoded = parseBattleQuery(encodeBattleQuery(fleets))!;
    expect(decoded[2].shipTypes[0]).toMatchObject({
      type: ShipType.Interceptor,
      quantity: 4,
    });
  });

  test('round-trips faction and non-default board colors', () => {
    const fleets = battle();
    fleets[0].factionId = 'terran';
    fleets[1].factionId = 'rho-indi';
    fleets[1].colorId = 'red';

    const decoded = parseBattleQuery(encodeBattleQuery(fleets))!;
    expect(decoded.map((entry) => entry.factionId)).toEqual([
      'terran',
      'rho-indi',
    ]);
    expect(decoded[1].colorId).toBe('red');
  });

  test('persists a manually selected color even when it matches the positional default', () => {
    const fleets = battle();
    fleets[1].colorId = 'blue';
    fleets[1].colorIsManual = true;

    const query = encodeBattleQuery(fleets);
    expect(parseBattleQuery(query)?.[1].colorIsManual).toBe(true);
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

    const query = encodeBattleQuery(fleets);
    expect(parseBattleQuery(query)).toHaveLength(7);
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

    const query = encodeBattleQuery(fleets);
    const decoded = parseBattleQuery(query)![1].shipTypes[0];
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

    const query = encodeBattleQuery(fleets);
    const decoded = parseBattleQuery(query)![1].shipTypes[0];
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

describe('parseBattleQuery', () => {
  test('drops the Antimatter Splitter from NPC fleets', () => {
    const decoded = parseBattleQuery(
      '?v=3&d.guardian-adv=1&d.ams=1&a.interceptor=3&a.ams=1'
    )!;

    expect(decoded[0].antimatterSplitter).toBe(false);
    expect(decoded[1].antimatterSplitter).toBe(true);
    expect(
      parseBattleQuery(encodeBattleQuery(decoded))![0].antimatterSplitter
    ).toBe(false);
  });

  test('round-trips a battle', () => {
    const decoded = parseBattleQuery(`?${encodeBattleQuery(battle())}`)!;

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
    expect(decoded[0].colorId).toBe('neutral');
    expect(decoded[1].colorId).toBe('blue');
    expect(decoded.map((f) => f.id)).toEqual(['fleet-0', 'fleet-1']);
    expect(decoded.every((f) => f.name === '')).toBe(true);
  });

  test('expands a preset variant into its full config', () => {
    const decoded = parseBattleQuery('v=3&d.ancient-adv=2&a.cruiser=1')!;
    expect(decoded[0].shipTypes[0].type).toBe(ShipType.Ancient);
    expect(decoded[0].shipTypes[0].quantity).toBe(2);
    expect(decoded[0].shipTypes[0].config.hull).toBe(2);
    expect(decoded[0].shipTypes[0].config.cannons?.plasma).toBe(1);
  });

  test('clamps quantities to the UI limits', () => {
    const decoded = parseBattleQuery('v=3&a.interceptor=20&d.guardian=0')!;
    expect(decoded[1].shipTypes[0].quantity).toBe(8);
    expect(decoded[0].shipTypes[0].quantity).toBe(1);
  });

  test('requires a supported version', () => {
    expect(parseBattleQuery('d.guardian=1')).toBeNull();
    expect(parseBattleQuery('v=5&d.guardian=1')).toBeNull();
    // Older links carried free-form stats that would load with wrong odds.
    expect(parseBattleQuery('v=1&d.guardian=1')).toBeNull();
    expect(parseBattleQuery('v=2&a.cruiser=1&a.cruiser.hull=9')).toBeNull();
  });

  test('decodes faction defaults independent of parameter order', () => {
    const factionFirst = parseBattleQuery('v=3&a.faction=orion&a.cruiser=1')!;
    const factionLast = parseBattleQuery('v=3&a.cruiser=1&a.faction=orion')!;
    const expected = getStartingShipConfig('cruiser', 'orion').config;

    expect(factionFirst[1].shipTypes[0].config).toEqual(expected);
    expect(factionLast[1].shipTypes[0].config).toEqual(expected);
  });

  test('version 3 links survive being rewritten as version 4', () => {
    for (const query of [
      'v=3&d.guardian-wa=1&a.cruiser=2&a.planner=dps',
      'v=3&d.gcds-adv=1&a.interceptor=8&a.faction=planta&a.ams=1',
      'v=3&d.orbital=1&d.faction=exiles&a.dreadnought=2&a.faction=orion' +
        '&a.dreadnought.parts=glc-plc-anc-gas-tas-imh-seh-fud',
      'v=3&d.starbase=3&d.starbase.parts=poc-shh-socan-hul-imhmod' +
        '&d.starbase.muon=1&a3.interceptor=1&a3.color=black',
    ]) {
      const decoded = parseBattleQuery(query)!;
      const rewritten = encodeBattleQuery(decoded);
      expect(rewritten).toStartWith('b=4');
      expect(parseBattleQuery(rewritten)).toEqual(decoded);
    }
  });

  test('rejects a missing or damaged code', () => {
    const query = encodeBattleQuery(battle());
    expect(parseBattleQuery('b=')).toBeNull();
    expect(parseBattleQuery('b=4')).toBeNull();
    expect(parseBattleQuery(query.replace('b=4', 'b=5'))).toBeNull();
    expect(parseBattleQuery(query.slice(0, -1))).toBeNull();
    expect(parseBattleQuery(`${query}AA`)).toBeNull();
  });

  test('returns null when nothing battle-related is present', () => {
    expect(parseBattleQuery('')).toBeNull();
    expect(parseBattleQuery('v=3')).toBeNull();
    expect(parseBattleQuery('v=3&utm_source=discord&d.unknown=1')).toBeNull();
  });

  test('ignores unknown params alongside valid ones', () => {
    const decoded = parseBattleQuery(
      'v=3&utm_source=discord&a.cruiser=2&a.cruiser.warp=9'
    )!;
    expect(decoded[1].shipTypes[0].quantity).toBe(2);
    expect(decoded[1].shipTypes[0].config).toEqual(
      parseBattleQuery('v=3&a.cruiser=2')![1].shipTypes[0].config
    );
  });

  test('drops NPCs, starbases, and orbitals from attacker fleets', () => {
    const decoded = parseBattleQuery(
      'v=3&a.ancient=2&a.starbase=1&a.cruiser=1'
    )!;
    expect(decoded[1].shipTypes.map((s) => s.type)).toEqual([ShipType.Cruiser]);
  });

  test('does not mix player and NPC ships in the defender fleet', () => {
    const decoded = parseBattleQuery('v=3&d.cruiser=1&d.ancient=2')!;
    expect(decoded[0].shipTypes.map((s) => s.type)).toEqual([ShipType.Cruiser]);
  });

  test('keeps only one entry per ship type', () => {
    const decoded = parseBattleQuery('v=3&d.ancient=2&d.ancient-wa=1')!;
    expect(decoded[0].shipTypes).toHaveLength(1);
    expect(decoded[0].shipTypes[0].quantity).toBe(2);
  });

  test('creates intermediate empty fleets for high attacker keys', () => {
    const decoded = parseBattleQuery('v=3&a3.cruiser=1')!;
    expect(decoded).toHaveLength(4);
    expect(decoded[3].shipTypes[0].type).toBe(ShipType.Cruiser);
    expect(decoded[1].shipTypes).toHaveLength(0);
  });

  test('round-trips faction and board color metadata', () => {
    const decoded = parseBattleQuery(
      'v=3&d.faction=terran&d.color=green&a.faction=rho-indi&a.color=blue'
    )!;

    expect(decoded[0].factionId).toBe('terran');
    expect(decoded[0].colorId).toBe('green');
    expect(decoded[1].factionId).toBe('rho-indi');
    expect(decoded[1].colorId).toBe('blue');
  });

  test('drops dreadnoughts from Rho Indi fleets while decoding', () => {
    const decoded = parseBattleQuery(
      'v=3&a.dreadnought=2&a.cruiser=1&a.faction=rho-indi'
    )!;

    expect(decoded[1].shipTypes.map((ship) => ship.type)).toEqual([
      ShipType.Cruiser,
    ]);
  });

  test('reconciles faction-invalid structures while decoding', () => {
    const exiles = parseBattleQuery('v=3&d.starbase=3&d.faction=exiles')!;
    expect(exiles[0].shipTypes).toEqual([
      expect.objectContaining({
        type: ShipType.Orbital,
        quantity: 1,
        config: expect.objectContaining({ initiative: 0 }),
      }),
    ]);

    const terran = parseBattleQuery('v=3&d.orbital=1&d.faction=terran')!;
    expect(terran[0].shipTypes).toEqual([
      expect.objectContaining({
        type: ShipType.Starbase,
        quantity: 1,
        config: expect.objectContaining({ initiative: 4 }),
      }),
    ]);
  });

  test('decodes parts independent of parameter order', () => {
    const first = parseBattleQuery(
      'v=3&a.interceptor=2&a.interceptor.parts=nus-plc-_-nud'
    )!;
    const second = parseBattleQuery(
      'v=3&a.interceptor.parts=nus-plc-_-nud&a.interceptor=2'
    )!;
    expect(second).toEqual(first);
    expect(second[1].shipTypes[0].quantity).toBe(2);
    expect(second[1].shipTypes[0].blueprint?.slots).toEqual([
      'nus',
      'plc',
      null,
      'nud',
    ]);
    expect(second[1].shipTypes[0].config.cannons?.plasma).toBe(1);
  });

  test('falls back to the starting blueprint for missing or malformed parts', () => {
    const starting = createStartingBlueprint(ShipType.Interceptor, 'orion');
    for (const parts of ['', '&a.interceptor.parts=nus-community-_-nud']) {
      const ship = parseBattleQuery(
        `v=3&a.faction=orion&a.interceptor=1${parts}`
      )![1].shipTypes[0];
      expect(ship.blueprint).toEqual(starting);
      expect(ship.config).toEqual(
        calculateBlueprint(ShipType.Interceptor, starting, 'orion').config
      );
    }

    const driveOnStructure = parseBattleQuery(
      'v=3&d.starbase=1&d.starbase.parts=elc-_-ioc-hul-nud'
    )!;
    expect(driveOnStructure[0].shipTypes[0].blueprint).toEqual(
      createStartingBlueprint(ShipType.Starbase)
    );
  });
});

describe('battleLabel', () => {
  test('uses full ship names by default', () => {
    expect(battleLabel(battle())).toBe('Guardian vs 2× Cruiser');
  });

  test('short uses single-letter player hulls and named NPCs', () => {
    expect(battleLabel(battle(), true)).toBe('Guard vs 2C');
  });

  test('short uses the surviving-fleet composition format', () => {
    const fleets = battle();
    fleets[1].shipTypes.push(
      {
        id: 'ship-3',
        type: ShipType.Interceptor,
        quantity: 2,
        config: { initiative: 3 },
      },
      {
        id: 'ship-4',
        type: ShipType.Dreadnought,
        quantity: 1,
        config: { initiative: 1 },
      }
    );

    expect(battleLabel(fleets, true)).toBe('Guard vs D,2C,2I');
  });

  test('tags NPC variants by their preset in both forms', () => {
    const fleets = battle();
    // A stock Guardian (WA): matches the guardian-wa preset exactly.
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
    expect(battleLabel(fleets)).toBe('Guardian (WA) vs 2× Cruiser');
    expect(battleLabel(fleets, true)).toBe('Guard (WA) vs 2C');
  });

  test('abbreviates every fleet in a multi-fleet matchup', () => {
    const fleets = battle();
    fleets.push(
      fleet({
        id: 'fleet-2',
        name: 'Attacker 2',
        shipTypes: [
          {
            id: 'ship-3',
            type: ShipType.Dreadnought,
            quantity: 2,
            config: {},
          },
        ],
      })
    );
    expect(battleLabel(fleets, true)).toBe('Guard vs 2C vs 2D');
  });
});

describe('battleUrl', () => {
  test('builds a full URL from the current location', () => {
    const url = battleUrl(battle());
    expect(url.startsWith(window.location.origin)).toBe(true);
    expect(url).toContain(`?${encodeBattleQuery(battle())}`);
  });
});

describe('formatChatReport', () => {
  const results = exactResults({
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
    expect(report).toContain('Exact · optimal targeting · deterministic');
    expect(report.endsWith('https://example.com/?v=1')).toBe(true);
  });

  test('labels fallback and sampled results with their method', () => {
    const fallback = formatChatReport(
      battle(),
      exactResults({ ...results, methodLabel: 'Exact · DPS targeting' })
    );
    expect(fallback).toContain('Exact · DPS targeting · deterministic');

    const sampled = formatChatReport(
      battle(),
      monteCarloResults({
        victoryProbability: results.victoryProbability,
        drawProbability: results.drawProbability,
        expectedSurvivors: results.expectedSurvivors,
        iterations: 1063,
      })
    );
    const lines = sampled.split('\n');
    expect(lines[lines.length - 2]).toBe(
      `Monte Carlo · DPS targeting · ${(1063).toLocaleString()} iterations`
    );
    expect(lines[lines.length - 1]).toBe('```');
  });

  test('wraps the odds table in a code fence for chat clients', () => {
    const report = formatChatReport(battle(), results);
    const lines = report.split('\n');
    expect(lines[1]).toBe('```');
    expect(lines[lines.length - 1]).toBe('```');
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
      exactResults({
        victoryProbability: { Defender: 1, Attacker: 0 },
        drawProbability: 0,
        expectedSurvivors: {},
      })
    );
    expect(report).not.toContain('Draw');
    expect(report).not.toContain('Avg survivors');
    expect(report).toContain('Attacker    0.0%');
    expect(report).toContain('Exact · optimal targeting · deterministic');
  });
});
