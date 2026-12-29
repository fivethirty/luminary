import { describe, expect, test } from 'bun:test';
import { getStartingShipConfig } from './ship-presets';

describe('starting player blueprints', () => {
  test('uses the generic operating configurations', () => {
    expect(getStartingShipConfig('interceptor').config).toMatchObject({
      hull: 0,
      computers: 0,
      initiative: 3,
      cannons: { ion: 1 },
    });
    expect(getStartingShipConfig('cruiser').config).toMatchObject({
      hull: 1,
      computers: 1,
      initiative: 2,
      cannons: { ion: 1 },
    });
    expect(getStartingShipConfig('dreadnought').config).toMatchObject({
      hull: 2,
      computers: 1,
      initiative: 1,
      cannons: { ion: 2 },
    });
    expect(getStartingShipConfig('orbital').config).toMatchObject({
      hull: 3,
      computers: 1,
      initiative: 0,
      cannons: { ion: 2 },
    });
    expect(getStartingShipConfig('starbase').config).toMatchObject({
      hull: 2,
      computers: 1,
      initiative: 4,
      cannons: { ion: 1 },
    });
  });
});
