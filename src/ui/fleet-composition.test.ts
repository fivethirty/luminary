import { expect, test } from 'bun:test';
import { ShipType } from '@calc/ship';
import { survivorsInFleetOrder } from './fleet-composition';

test('lists survivors in fleet order, whatever order the results use', () => {
  const fleet = {
    shipTypes: [{ type: ShipType.Interceptor }, { type: ShipType.Starbase }],
  };
  expect(
    survivorsInFleetOrder(fleet, {
      [ShipType.Starbase]: 1,
      [ShipType.Cruiser]: 0,
      [ShipType.Interceptor]: 0.1,
    })
  ).toEqual([
    [ShipType.Interceptor, 0.1],
    [ShipType.Starbase, 1],
  ]);
});
