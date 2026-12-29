import { describe, test, expect, beforeEach } from 'bun:test';
import {
  state,
  addFleet,
  addOrSwapShipPreset,
  removeFleet,
  setFleetFaction,
  setFleetPlannerType,
  updateShipType,
  replaceFleets,
  resetFleets,
  setDefenderSide,
  setDetailedOutcomesExpanded,
  setSectorPopulation,
  setSimulationResults,
  onFleetsChanged,
  replaceBlueprintPart,
  setBlueprintMuonSource,
  toggleAntimatterSplitter,
} from './state';
import { calculateBlueprint, createStartingBlueprint } from '@game/ship-parts';
import { encodeBattleHash, parseBattleHash } from './share';
import { SHIP_QUANTITY_LIMITS } from '@game/ship-presets';
import {
  addShipType,
  battleLink,
  fieldedShips,
  simulationResults,
} from './test-helpers';
import { ShipType, type ShipConfig } from '@calc/ship';

describe('State', () => {
  beforeEach(() => {
    resetFleets();
    setSimulationResults(null);
  });

  describe('initial state', () => {
    test('has default fleets', () => {
      expect(state.fleets).toHaveLength(2);
      expect(state.fleets[0].id).toBe('fleet-0');
      expect(state.fleets[0].name).toBe('Defender');
      expect(state.fleets[0].plannerType).toBe('optimal');
      expect(state.fleets[0].factionId).toBe('');
      expect(state.fleets[1].id).toBe('fleet-1');
      expect(state.fleets[1].name).toBe('Attacker');
      expect(state.fleets[1].plannerType).toBe('optimal');
    });

    test('has no simulation results', () => {
      expect(state.simulationResults).toBeNull();
    });

    test('defaults sector population to two', () => {
      expect(state.sectorPopulation).toBe(2);
    });

    test('defaults detailed outcomes to collapsed', () => {
      expect(state.detailedOutcomesExpanded).toBe(false);
    });
  });

  describe('addFleet', () => {
    test('adds new fleet to state', () => {
      const newFleet = addFleet();
      expect(state.fleets).toHaveLength(3);
      expect(newFleet.shipTypes).toEqual([]);
      expect(newFleet.name).toBe('');
      expect(newFleet.id).toBe('fleet-2');
      expect(newFleet.plannerType).toBe('optimal');
    });

    test('caps fleets at six players plus neutrals', () => {
      addFleet();
      addFleet();
      addFleet();
      addFleet();
      addFleet();

      expect(state.fleets).toHaveLength(7);
      expect(() => addFleet()).toThrow('At most 7 fleets are supported');
    });

    test('returns a newly created fleet', () => {
      const newFleet = addFleet();
      const lastFleet = state.fleets[state.fleets.length - 1];
      expect(newFleet).toBe(lastFleet);
    });
  });

  describe('removeFleet', () => {
    test('removes fleet by id', () => {
      removeFleet('fleet-1');
      expect(state.fleets).toHaveLength(1);
      expect(state.fleets[0].id).toBe('fleet-0');
    });

    test('does nothing if fleet not found', () => {
      removeFleet('non-existent');
      expect(state.fleets).toHaveLength(2);
    });
  });

  describe('addOrSwapShipPreset', () => {
    test('rejects ships unavailable to the selected faction', () => {
      setFleetFaction('fleet-0', 'exiles');
      setFleetFaction('fleet-1', 'rho-indi');

      expect(addOrSwapShipPreset('fleet-0', 'starbase')).toBeNull();
      expect(addOrSwapShipPreset('fleet-0', 'orbital')?.type).toBe(
        ShipType.Orbital
      );
      expect(addOrSwapShipPreset('fleet-1', 'dreadnought')).toBeNull();
    });

    test('keeps the Antimatter Splitter choice through an NPC round trip', () => {
      addOrSwapShipPreset('fleet-0', 'interceptor');
      toggleAntimatterSplitter('fleet-0');
      expect(state.fleets[0].antimatterSplitter).toBe(true);

      // NPC fleets cannot toggle the technology; the player's choice is kept
      // (the card hides it, the codec drops it and the engine ignores it).
      addOrSwapShipPreset('fleet-0', 'guardian-adv');
      expect(state.fleets[0].shipTypes.map((ship) => ship.type)).toEqual([
        ShipType.Guardian,
      ]);
      toggleAntimatterSplitter('fleet-0');
      expect(state.fleets[0].antimatterSplitter).toBe(true);

      addOrSwapShipPreset('fleet-0', 'interceptor');
      expect(state.fleets[0].shipTypes.map((ship) => ship.type)).toEqual([
        ShipType.Interceptor,
      ]);
      expect(state.fleets[0].antimatterSplitter).toBe(true);
    });

    test('adds player ships with their operating blueprint', () => {
      const cruiser = addOrSwapShipPreset('fleet-0', 'cruiser')!;

      expect(cruiser.config).toMatchObject({
        hull: 1,
        computers: 1,
        initiative: 2,
        cannons: { ion: 1 },
      });
    });

    test('replaces an incompatible composition with one notification', () => {
      addOrSwapShipPreset('fleet-0', 'cruiser');
      addOrSwapShipPreset('fleet-0', 'interceptor');
      let changes = 0;
      const unsubscribe = onFleetsChanged(() => changes++);

      addOrSwapShipPreset('fleet-0', 'ancient');

      expect(changes).toBe(1);
      expect(state.fleets[0].shipTypes.map((ship) => ship.type)).toEqual([
        ShipType.Ancient,
      ]);
      unsubscribe();
    });

    test('swaps NPC layouts in place, keeping the count', () => {
      const ancient = addOrSwapShipPreset('fleet-0', 'ancient')!;
      updateShipType('fleet-0', ancient.id, { quantity: 2 });
      addOrSwapShipPreset('fleet-0', 'ancient-wa');

      expect(state.fleets[0].shipTypes).toHaveLength(1);
      expect(state.fleets[0].shipTypes[0]).toBe(ancient);
      expect(ancient.quantity).toBe(2);
      expect(ancient.config.computers).toBe(2);
      expect(ancient.config.initiative).toBe(3);
      expect(ancient.config.cannons?.ion).toBe(1);
    });

    test('ignores a defender-only preset selected for an attacker', () => {
      expect(addOrSwapShipPreset('fleet-1', 'ancient')).toBeNull();
      expect(state.fleets[1].shipTypes).toEqual([]);
    });
  });

  describe('updateShipType', () => {
    test('updates the quantity within its component limit', () => {
      const ship = addShipType('fleet-0', ShipType.Interceptor);

      updateShipType('fleet-0', ship.id, { quantity: 5 });
      expect(ship.quantity).toBe(5);

      updateShipType('fleet-0', ship.id, { quantity: 99 });
      expect(ship.quantity).toBe(SHIP_QUANTITY_LIMITS[ShipType.Interceptor]);
    });

    test('only applies quantity from an update', () => {
      const ship = addOrSwapShipPreset('fleet-0', 'interceptor')!;
      const { id, blueprint, config } = ship;
      const unsafeUpdates = {
        id: 'replacement-id',
        type: ShipType.Ancient,
        quantity: 3,
        config: { hull: 9 },
      };

      updateShipType('fleet-0', ship.id, unsafeUpdates);

      expect(ship).toEqual({
        id,
        type: ShipType.Interceptor,
        quantity: 3,
        blueprint,
        config,
      });
    });
  });

  describe('ship blueprints', () => {
    test('adds a tile-backed ship and derives stats in the same transaction', () => {
      const cruiser = addOrSwapShipPreset('fleet-0', 'cruiser')!;

      expect(cruiser.blueprint?.slots).toEqual([
        'elc',
        'ioc',
        null,
        'nus',
        'hul',
        'nud',
      ]);
      expect(cruiser.config).toMatchObject({
        hull: 1,
        computers: 1,
        initiative: 2,
        cannons: { ion: 1 },
      });
    });

    test('replacing a tile re-derives config and notifies once', () => {
      const ship = addOrSwapShipPreset('fleet-0', 'interceptor')!;
      let changes = 0;
      const unsubscribe = onFleetsChanged(() => changes++);

      expect(replaceBlueprintPart('fleet-0', ship.id, 1, 'anc')).toBe(true);

      expect(changes).toBe(1);
      expect(ship.blueprint?.slots[1]).toBe('anc');
      expect(ship.config.cannons?.ion).toBe(0);
      expect(ship.config.cannons?.antimatter).toBe(1);
      unsubscribe();
    });

    test('installs repeatable homebrew parts and derives their initiative changes', () => {
      const ship = addOrSwapShipPreset('fleet-0', 'cruiser')!;

      expect(replaceBlueprintPart('fleet-0', ship.id, 1, 'imhmod')).toBe(true);
      expect(replaceBlueprintPart('fleet-0', ship.id, 2, 'phsmod')).toBe(true);

      expect(ship.blueprint?.slots).toEqual([
        'elc',
        'imhmod',
        'phsmod',
        'nus',
        'hul',
        'nud',
      ]);
      expect(ship.config).toMatchObject({
        hull: 3,
        shields: 2,
        initiative: 2,
        cannons: { ion: 0 },
      });
    });

    test('does not clear a starting part', () => {
      const ship = addOrSwapShipPreset('fleet-0', 'interceptor')!;

      expect(replaceBlueprintPart('fleet-0', ship.id, 1, null)).toBe(false);
      expect(ship.blueprint?.slots[1]).toBe('ioc');
      expect(replaceBlueprintPart('fleet-0', ship.id, 2, 'anc')).toBe(true);
      expect(replaceBlueprintPart('fleet-0', ship.id, 2, null)).toBe(true);
      expect(ship.blueprint?.slots[2]).toBeNull();
    });

    test('does not install parts in Planta blocked slots', () => {
      setFleetFaction('fleet-0', 'planta');
      const ship = addOrSwapShipPreset('fleet-0', 'interceptor')!;

      expect(ship.blueprint?.slots).toEqual(['nus', 'ioc', 'nud', null]);
      expect(replaceBlueprintPart('fleet-0', ship.id, 3, 'hul')).toBe(false);
      expect(ship.blueprint?.slots[3]).toBeNull();
    });

    test('lets several ships in a fleet use the same discovery', () => {
      for (const preset of ['interceptor', 'cruiser'] as const) {
        const ship = addOrSwapShipPreset('fleet-0', preset)!;
        expect(replaceBlueprintPart('fleet-0', ship.id, 2, 'shh')).toBe(true);
        expect(setBlueprintMuonSource('fleet-0', ship.id, true)).toBe(true);
      }
    });

    test('migrates untouched faction tiles but preserves customized slots', () => {
      const untouched = addOrSwapShipPreset('fleet-0', 'interceptor')!;
      setFleetFaction('fleet-0', 'orion');
      expect(untouched.blueprint?.slots[2]).toBe('gas');
      expect(untouched.config).toMatchObject({ initiative: 4, shields: 1 });

      setFleetFaction('fleet-1', 'terran');
      const custom = addOrSwapShipPreset('fleet-1', 'interceptor')!;
      replaceBlueprintPart('fleet-1', custom.id, 2, 'hul');
      setFleetFaction('fleet-1', 'orion');
      expect(custom.blueprint?.slots[2]).toBe('hul');
      expect(custom.config.hull).toBe(1);
      expect(custom.config.shields).toBe(0);
    });

    test('resets tile geometry when faction conversion changes structure type', () => {
      setFleetFaction('fleet-0', 'terran');
      const structure = addOrSwapShipPreset('fleet-0', 'starbase')!;

      setFleetFaction('fleet-0', 'exiles');

      expect(structure.type).toBe(ShipType.Orbital);
      expect(structure.blueprint?.slots).toEqual(['hul', 'iotexile', 'elc']);
      expect(structure.config).toMatchObject({
        hull: 3,
        computers: 1,
        initiative: 0,
        cannons: { ion: 2 },
      });
    });
  });

  describe('replaceFleets', () => {
    test('deduplicates ship types and owns imported objects', () => {
      const config: Partial<ShipConfig> = {
        hull: 1,
        cannons: { ion: 1 },
      };
      const first = {
        id: 'imported-1',
        type: ShipType.Interceptor,
        quantity: 99,
        config,
      };
      const duplicate = {
        id: 'imported-2',
        type: ShipType.Interceptor,
        quantity: 1,
        config: { hull: 3 },
      };
      const belowLimit = {
        id: 'imported-3',
        type: ShipType.Cruiser,
        quantity: 0,
        config: {},
      };
      const nonFinite = {
        id: 'imported-4',
        type: ShipType.Dreadnought,
        quantity: Number.NaN,
        config: {},
      };
      const fleets = state.fleets.map((fleet, index) => ({
        ...fleet,
        shipTypes: index === 0 ? [first, duplicate, belowLimit, nonFinite] : [],
      }));

      replaceFleets(fleets);
      config.hull = 9;
      config.cannons!.ion = 9;
      first.quantity = 7;
      fleets[0].shipTypes.push(duplicate);

      expect(state.fleets[0].shipTypes.map((ship) => ship.type)).toEqual([
        ShipType.Interceptor,
        ShipType.Cruiser,
        ShipType.Dreadnought,
        ShipType.Starbase,
        ShipType.Orbital,
      ]);
      expect(state.fleets[0].shipTypes[0]).not.toBe(first);
      // Loose stats are not a setup: the row gets its starting blueprint.
      expect(state.fleets[0].shipTypes[0]).toEqual({
        id: 'imported-1',
        type: ShipType.Interceptor,
        quantity: SHIP_QUANTITY_LIMITS[ShipType.Interceptor],
        blueprint: createStartingBlueprint(ShipType.Interceptor),
        config: calculateBlueprint(
          ShipType.Interceptor,
          createStartingBlueprint(ShipType.Interceptor)
        ).config,
      });
      expect(state.fleets[0].shipTypes.map((ship) => ship.quantity)).toEqual([
        SHIP_QUANTITY_LIMITS[ShipType.Interceptor],
        0,
        0,
        0,
        0,
      ]);
    });

    test('reconciles an imported structure with its faction', () => {
      const fleets = state.fleets.map((fleet, index) => ({
        ...fleet,
        factionId: index === 0 ? ('exiles' as const) : fleet.factionId,
        shipTypes:
          index === 0
            ? [
                {
                  id: 'imported-starbase',
                  type: ShipType.Starbase,
                  quantity: 3,
                  config: { initiative: 9 },
                },
              ]
            : [],
      }));

      replaceFleets(fleets);

      expect(fieldedShips(0)).toEqual([
        expect.objectContaining({
          id: 'imported-starbase',
          type: ShipType.Orbital,
          quantity: 1,
          config: expect.objectContaining({ initiative: 0 }),
        }),
      ]);
    });
  });

  describe('fleet metadata', () => {
    test('allows NPC targeting for a player fleet', () => {
      setFleetPlannerType('fleet-1', 'npc');

      expect(state.fleets[1].plannerType).toBe('npc');
    });

    test('migrates an untouched operating blueprint when faction changes', () => {
      const interceptor = addOrSwapShipPreset('fleet-1', 'interceptor')!;

      setFleetFaction('fleet-1', 'orion');

      expect(interceptor.config).toMatchObject({
        shields: 1,
        initiative: 4,
        cannons: { ion: 1 },
      });
    });

    test('switches structures when their faction availability changes', () => {
      const orbital = addOrSwapShipPreset('fleet-0', 'orbital')!;
      expect(orbital.config.initiative).toBe(0);

      setFleetFaction('fleet-0', 'terran');
      expect(fieldedShips(0)).toEqual([
        expect.objectContaining({
          id: orbital.id,
          type: ShipType.Starbase,
          quantity: 1,
          config: expect.objectContaining({ initiative: 4 }),
        }),
      ]);

      setFleetFaction('fleet-0', 'exiles');
      expect(fieldedShips(0)).toEqual([
        expect.objectContaining({
          id: orbital.id,
          type: ShipType.Orbital,
          quantity: 1,
          config: expect.objectContaining({ initiative: 0 }),
        }),
      ]);
    });

    test('removes an existing dreadnought when changing to Rho Indi', () => {
      const dreadnought = addOrSwapShipPreset('fleet-1', 'dreadnought')!;
      dreadnought.quantity = 2;
      addOrSwapShipPreset('fleet-1', 'cruiser');

      setFleetFaction('fleet-1', 'rho-indi');

      expect(fieldedShips(1).map((ship) => ship.type)).toEqual([
        ShipType.Cruiser,
      ]);
    });

    test('preserves a customized blueprint when faction changes', () => {
      const interceptor = addOrSwapShipPreset('fleet-1', 'interceptor')!;
      replaceBlueprintPart('fleet-1', interceptor.id, 2, 'hul');

      setFleetFaction('fleet-1', 'orion');

      expect(interceptor.config.hull).toBe(1);
      expect(interceptor.config.shields).toBe(0);
      expect(interceptor.config.initiative).toBe(4);
    });
  });

  describe('roster', () => {
    const roster = (fleet: number) =>
      state.fleets[fleet].shipTypes.map((ship) => [ship.type, ship.quantity]);

    test('lists every ship a faction can field, in one order', () => {
      setFleetFaction('fleet-1', 'exiles');
      expect(roster(1)).toEqual([
        [ShipType.Interceptor, 0],
        [ShipType.Cruiser, 0],
        [ShipType.Dreadnought, 0],
        [ShipType.Orbital, 0],
      ]);

      setFleetFaction('fleet-1', 'rho-indi');
      expect(roster(1)).toEqual([
        [ShipType.Interceptor, 0],
        [ShipType.Cruiser, 0],
        [ShipType.Starbase, 0],
      ]);
      expect(state.fleets[1].shipTypes.every((ship) => ship.blueprint)).toBe(
        true
      );
    });

    test('fills in around the ships of a link, keeping their counts', () => {
      replaceFleets(
        parseBattleHash(
          battleLink(
            { ships: [{ preset: 'gcds', quantity: 1 }] },
            {
              factionId: 'terran',
              ships: [
                { preset: 'starbase', quantity: 1 },
                { preset: 'cruiser', quantity: 2 },
              ],
            }
          )
        )!
      );
      expect(roster(0)).toEqual([
        [ShipType.Ancient, 0],
        [ShipType.Guardian, 0],
        [ShipType.GCDS, 1],
      ]);
      expect(roster(1)).toEqual([
        [ShipType.Interceptor, 0],
        [ShipType.Cruiser, 2],
        [ShipType.Dreadnought, 0],
        [ShipType.Starbase, 1],
      ]);
    });

    test('leaves ships at 0 out of links', () => {
      setFleetFaction('fleet-1', 'terran');
      const cruiser = state.fleets[1].shipTypes[1];
      updateShipType('fleet-1', cruiser.id, { quantity: 1 });
      expect(
        parseBattleHash(encodeBattleHash(state.fleets))![1].shipTypes
      ).toHaveLength(1);
    });
  });

  describe('setDefenderSide', () => {
    test('starts each side fresh', () => {
      const types = () => state.fleets[0].shipTypes.map((ship) => ship.type);
      addOrSwapShipPreset('fleet-0', 'cruiser');
      setDefenderSide('fleet-0', 'npc');
      expect(types()).toEqual([
        ShipType.Ancient,
        ShipType.Guardian,
        ShipType.GCDS,
      ]);
      expect(state.fleets[0].shipTypes.every((ship) => !ship.quantity)).toBe(
        true
      );

      setDefenderSide('fleet-0', 'player');
      expect(types()).toEqual([]);
    });
  });

  describe('resetFleets', () => {
    test('resets to default fleets', () => {
      addFleet();
      addShipType('fleet-0', ShipType.Interceptor);

      resetFleets();

      expect(state.fleets).toHaveLength(2);
      expect(state.fleets[0].shipTypes).toHaveLength(0);
      expect(state.fleets[1].shipTypes).toHaveLength(0);
    });

    test('creates new fleet objects', () => {
      const originalDefender = state.fleets[0];

      resetFleets();

      expect(state.fleets[0]).not.toBe(originalDefender);
      expect(state.fleets[0].id).toBe('fleet-0');
    });
  });

  describe('setSimulationResults', () => {
    test('sets simulation results', () => {
      const results = simulationResults({
        victoryProbability: { 'fleet-0': 0.6, 'fleet-1': 0.4 },
      });

      setSimulationResults(results);

      expect(state.simulationResults).toBe(results);
    });

    test('can set results to null', () => {
      setSimulationResults(
        simulationResults({
          victoryProbability: {},
        })
      );

      setSimulationResults(null);

      expect(state.simulationResults).toBeNull();
    });
  });

  describe('setSectorPopulation', () => {
    test('stores a valid sector population', () => {
      setSectorPopulation(7);

      expect(state.sectorPopulation).toBe(7);
    });

    test('rejects populations outside the modeled damage range', () => {
      expect(() => setSectorPopulation(0)).toThrow();
      expect(() => setSectorPopulation(8)).toThrow();
      expect(() => setSectorPopulation(2.5)).toThrow();
      expect(state.sectorPopulation).toBe(2);
    });
  });

  describe('setDetailedOutcomesExpanded', () => {
    test('remembers the detailed outcomes disclosure state', () => {
      setDetailedOutcomesExpanded(true);

      expect(state.detailedOutcomesExpanded).toBe(true);

      setDetailedOutcomesExpanded(false);

      expect(state.detailedOutcomesExpanded).toBe(false);
    });
  });

  describe('fleet subscriptions', () => {
    test('returns an idempotent disposer', () => {
      let changes = 0;
      const unsubscribe = onFleetsChanged(() => changes++);

      addFleet();
      expect(changes).toBe(1);

      unsubscribe();
      unsubscribe();
      addFleet();
      expect(changes).toBe(1);
    });

    test('a listener can dispose itself without skipping later listeners', () => {
      const calls: string[] = [];
      let unsubscribeFirst = () => {};
      unsubscribeFirst = onFleetsChanged(() => {
        calls.push('first');
        unsubscribeFirst();
      });
      const unsubscribeSecond = onFleetsChanged(() => calls.push('second'));

      addFleet();
      addFleet();

      expect(calls).toEqual(['first', 'second', 'second']);
      unsubscribeSecond();
    });
  });
});
