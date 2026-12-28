import { describe, test, expect, beforeEach } from 'bun:test';
import { ShipType } from '@calc/ship';
import type { FleetState } from '@ui/state';
import { saveSetup, loadSetup } from './storage';

function fleets(attackerQuantity: number): FleetState[] {
  return [
    {
      id: 'fleet-0',
      name: 'Defender',
      shipTypes: [
        {
          id: 'ship-1',
          type: ShipType.Guardian,
          quantity: 1,
          config: { initiative: 3 },
        },
      ],
      antimatterSplitter: false,
      plannerType: 'optimal',
    },
    {
      id: 'fleet-1',
      name: 'Attacker',
      shipTypes: [
        {
          id: 'ship-2',
          type: ShipType.Cruiser,
          quantity: attackerQuantity,
          config: { initiative: 2 },
        },
      ],
      antimatterSplitter: false,
      plannerType: 'optimal',
    },
  ];
}

const EMPTY_FLEETS: FleetState[] = [
  {
    id: 'fleet-0',
    name: 'Defender',
    shipTypes: [],
    antimatterSplitter: false,
    plannerType: 'optimal',
  },
  {
    id: 'fleet-1',
    name: 'Attacker',
    shipTypes: [],
    antimatterSplitter: false,
    plannerType: 'optimal',
  },
];

describe('setup persistence', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  test('round-trips the current setup', () => {
    saveSetup(fleets(2));
    const restored = loadSetup()!;
    expect(restored[0].shipTypes[0].type).toBe(ShipType.Guardian);
    expect(restored[1].shipTypes[0].quantity).toBe(2);
  });

  test('an empty setup restores as nothing', () => {
    saveSetup(fleets(2));
    saveSetup(EMPTY_FLEETS);
    expect(loadSetup()).toBeNull();
  });

  test('missing or corrupt storage restores as nothing', () => {
    expect(loadSetup()).toBeNull();
    localStorage.setItem('luminary:setup', '!!!');
    expect(loadSetup()).toBeNull();
  });
});
