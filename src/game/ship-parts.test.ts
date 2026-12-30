import { describe, expect, test } from 'vitest';
import { ShipType } from '@calc/ship';
import {
  BLUEPRINT_LAYOUTS,
  calculateBlueprint,
  createStartingBlueprint,
  isBlueprintSlotBlocked,
  partGroups,
  SHIP_PARTS,
  type BlueprintShipType,
} from './ship-parts';

describe('ship parts', () => {
  test('every part has its own picture', () => {
    const images = SHIP_PARTS.map((part) => part.image);
    expect(images.every(Boolean)).toBe(true);
    expect(new Set(images).size).toBe(SHIP_PARTS.length);
  });

  test('keeps the official inventory counts and identifies homebrew variants', () => {
    expect(SHIP_PARTS.filter((part) => part.tier === 'standard')).toHaveLength(
      5
    );
    expect(
      SHIP_PARTS.filter((part) => part.tier === 'technology')
    ).toHaveLength(20);
    expect(SHIP_PARTS.filter((part) => part.tier === 'discovery')).toHaveLength(
      18
    );
    expect(
      SHIP_PARTS.filter((part) => part.tier === 'homebrew').map((part) => ({
        id: part.id,
        hull: part.hull,
        shield: part.shield,
        initiative: part.initiative,
        energyUse: part.energyUse,
      }))
    ).toEqual([
      {
        id: 'imhmod',
        hull: 2,
        shield: undefined,
        initiative: -1,
        energyUse: undefined,
      },
      {
        id: 'phsmod',
        hull: undefined,
        shield: 2,
        initiative: 1,
        energyUse: 1,
      },
    ]);
  });

  test('uses the requested slot order for all standard blueprints', () => {
    expect(createStartingBlueprint(ShipType.Interceptor).slots).toEqual([
      'nus',
      'ioc',
      null,
      'nud',
    ]);
    expect(createStartingBlueprint(ShipType.Cruiser).slots).toEqual([
      'elc',
      'ioc',
      null,
      'nus',
      'hul',
      'nud',
    ]);
    expect(createStartingBlueprint(ShipType.Dreadnought).slots).toEqual([
      'elc',
      'ioc',
      'ioc',
      null,
      'nus',
      'hul',
      'hul',
      'nud',
    ]);
    expect(createStartingBlueprint(ShipType.Starbase).slots).toEqual([
      'elc',
      null,
      'ioc',
      'hul',
      'hul',
    ]);
    expect(createStartingBlueprint(ShipType.Orbital).slots).toEqual([
      'hul',
      'iotexile',
      'elc',
    ]);
  });

  test('maps the numbered slots to the four requested stagger rows', () => {
    expect(
      BLUEPRINT_LAYOUTS[ShipType.Interceptor].positions.map((slot) => slot.row)
    ).toEqual([2, 1, 2, 3]);
    expect(
      BLUEPRINT_LAYOUTS[ShipType.Cruiser].positions.map((slot) => slot.row)
    ).toEqual([2, 1, 2, 4, 3, 4]);
    expect(
      BLUEPRINT_LAYOUTS[ShipType.Dreadnought].positions.map((slot) => slot.row)
    ).toEqual([2, 1, 1, 2, 4, 3, 3, 4]);
    expect(
      BLUEPRINT_LAYOUTS[ShipType.Starbase].positions.map((slot) => slot.row)
    ).toEqual([1, 2, 1, 3, 3]);
    expect(
      BLUEPRINT_LAYOUTS[ShipType.Orbital].positions.map((slot) => slot.row)
    ).toEqual([3, 2, 1]);
  });

  test('blocks the printed unavailable slots on Planta blueprints', () => {
    expect(
      createStartingBlueprint(ShipType.Interceptor, 'planta').slots
    ).toEqual(['nus', 'ioc', 'nud', null]);
    expect(createStartingBlueprint(ShipType.Cruiser, 'planta').slots).toEqual([
      'nus',
      'ioc',
      null,
      null,
      'hul',
      'nud',
    ]);
    expect(
      createStartingBlueprint(ShipType.Dreadnought, 'planta').slots
    ).toEqual(['nus', 'ioc', 'ioc', null, null, 'hul', 'hul', 'nud']);
    expect(createStartingBlueprint(ShipType.Starbase, 'planta').slots).toEqual([
      'elc',
      'hul',
      'ioc',
      null,
      'hul',
    ]);
    expect(
      [
        ShipType.Interceptor,
        ShipType.Cruiser,
        ShipType.Dreadnought,
        ShipType.Starbase,
      ].map((type) =>
        BLUEPRINT_LAYOUTS[type].positions.findIndex((_, slot) =>
          isBlueprintSlotBlocked(type, slot, 'planta')
        )
      )
    ).toEqual([3, 3, 4, 3]);
  });

  test('derives combat and energy readouts without enforcing them', () => {
    const interceptor = calculateBlueprint(
      ShipType.Interceptor,
      createStartingBlueprint(ShipType.Interceptor)
    );
    expect(interceptor.config.initiative).toBe(3);
    expect(interceptor.config.cannons.ion).toBe(1);
    expect(interceptor.energyBalance).toBe(1);

    const invalid = calculateBlueprint(ShipType.Interceptor, {
      slots: ['anc', null, null, null],
      muonSource: false,
    });
    expect(invalid.energyBalance).toBe(-4);
    expect(invalid.config.cannons.antimatter).toBe(1);

    const plantaBlockedPart = calculateBlueprint(
      ShipType.Interceptor,
      { slots: ['nus', 'ioc', 'nud', 'hul'], muonSource: false },
      'planta'
    );
    expect(plantaBlockedPart.config.hull).toBe(0);
  });

  test('derives the orbital chassis and replaceable starting tiles', () => {
    const orbital = calculateBlueprint(
      ShipType.Orbital,
      createStartingBlueprint(ShipType.Orbital),
      'exiles'
    );
    expect(orbital.config).toMatchObject({
      hull: 3,
      computers: 1,
      initiative: 0,
      cannons: { ion: 2 },
    });
    expect(orbital.energySource).toBe(4);
    expect(orbital.energyUse).toBe(1);
  });

  test('derives Rho Indi starting blueprints using faction defaults', () => {
    const config = (type: BlueprintShipType) =>
      calculateBlueprint(
        type,
        createStartingBlueprint(type, 'rho-indi'),
        'rho-indi'
      ).config;
    expect(config(ShipType.Interceptor)).toMatchObject({
      shields: 1,
      initiative: 4,
      cannons: { ion: 1 },
    });
    expect(config(ShipType.Cruiser)).toMatchObject({
      hull: 1,
      computers: 1,
      shields: 1,
      initiative: 3,
      cannons: { ion: 1 },
    });
    expect(config(ShipType.Starbase)).toMatchObject({
      hull: 2,
      computers: 1,
      shields: 1,
      initiative: 4,
      cannons: { ion: 1 },
    });
  });

  test('lists every part once, weakest first, with homebrew last', () => {
    expect(
      partGroups(ShipType.Cruiser).map(({ label, parts }) => [
        label,
        parts.map((part) => part.id).join(' '),
      ])
    ).toEqual([
      [
        'Weapons',
        'ioc iod iot plc plt socha socan anc rican ricon flm iom plm som anm',
      ],
      ['Computers', 'elc poc axc glc'],
      ['Shields', 'gas abs mos phs ins fls'],
      ['Hull', 'hul seh imh shh cof'],
      ['Drives', 'jud nud nod fud trd tad cod'],
      ['Energy', 'nus fus tas hyg zes'],
      ['Homebrew', 'imhmod phsmod'],
    ]);
  });

  test('omits drives from stationary structures', () => {
    for (const type of [ShipType.Starbase, ShipType.Orbital] as const) {
      expect(partGroups(type).map((group) => group.label)).not.toContain(
        'Drives'
      );
    }
  });
});
