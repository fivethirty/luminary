import { test, expect, beforeEach, describe } from 'bun:test';
import './index';
import type { ShipTypeElement } from './index';
import type { SelectorElement } from '../selector';
import { state, resetFleets } from '@ui/state';
import { ShipType } from '@calc/ship';
import {
  getStartingShipConfig,
  SHIP_QUANTITY_LIMITS,
} from '@game/ship-presets';

describe('ShipType', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    resetFleets();
  });

  test('displays ship data with accessible controls', () => {
    const element = document.createElement('calc-ship-type') as ShipTypeElement;
    element.shipType = {
      id: 'test-ship',
      type: ShipType.Ancient,
      quantity: 2,
      config: getStartingShipConfig('ancient').config,
    };
    element.fleetId = 'fleet-0';
    document.body.appendChild(element);

    expect(element.querySelector('.ship-name')?.textContent).toBe('Ancient');
    expect(
      (element.querySelector('calc-selector') as SelectorElement).value
    ).toBe(2);
    expect(
      element
        .querySelector('calc-selector .selector')
        ?.getAttribute('aria-label')
    ).toBe('Ancient quantity');
  });

  test('names the ship in the header and its version in the footer', () => {
    const shipTypeConfig = {
      id: 'test-ancient-wa-name',
      type: ShipType.Ancient,
      quantity: 1,
      config: {
        hull: 1,
        computers: 2,
        initiative: 3,
        cannons: { ion: 1 },
      },
    };

    const element = document.createElement('calc-ship-type') as ShipTypeElement;
    element.shipType = shipTypeConfig;
    element.fleetId = 'fleet-0';

    document.body.appendChild(element);

    expect(element.querySelector('.ship-name')?.textContent).toBe('Ancient');
    const version = element.querySelector(
      '.version-select'
    ) as HTMLSelectElement;
    expect(version.selectedOptions[0].textContent).toBe('Worlds Afar');
  });

  test('displays every NPC artwork variant accessibly', () => {
    const variants = [
      {
        preset: 'ancient',
        assetName: 'ai-anc',
        accessibleName: 'Ancient ship tile',
      },
      {
        preset: 'ancient-adv',
        assetName: 'ai-ancadv',
        accessibleName: 'Ancient (Advanced) ship tile',
      },
      {
        preset: 'ancient-wa',
        assetName: 'ai-ancwa',
        accessibleName: 'Ancient (Worlds Afar) ship tile',
      },
      {
        preset: 'guardian',
        assetName: 'ai-grd',
        accessibleName: 'Guardian ship tile',
      },
      {
        preset: 'guardian-adv',
        assetName: 'ai-grdadv',
        accessibleName: 'Guardian (Advanced) ship tile',
      },
      {
        preset: 'guardian-wa',
        assetName: 'ai-grdwa',
        accessibleName: 'Guardian (Worlds Afar) ship tile',
      },
      {
        preset: 'gcds',
        assetName: 'ai-gcds',
        accessibleName: 'GCDS ship tile',
      },
      {
        preset: 'gcds-adv',
        assetName: 'ai-gcdsadv',
        accessibleName: 'GCDS (Advanced) ship tile',
      },
      {
        preset: 'gcds-wa',
        assetName: 'ai-gcdswa',
        accessibleName: 'GCDS (Worlds Afar) ship tile',
      },
    ] as const;

    for (const { preset, assetName, accessibleName } of variants) {
      const shipTypeConfig = {
        id: `test-${preset}-tile`,
        type: getStartingShipConfig(preset).type,
        quantity: 1,
        config: getStartingShipConfig(preset).config,
      };
      const element = document.createElement(
        'calc-ship-type'
      ) as ShipTypeElement;
      element.shipType = shipTypeConfig;
      element.fleetId = 'fleet-0';

      document.body.appendChild(element);

      const tile = element.querySelector('.ship-tile') as HTMLElement;
      const image = tile.querySelector('img') as HTMLImageElement;
      expect(image.src).toContain(assetName);
      expect(image.alt).toBe(accessibleName);
    }
  });

  test('updates state on change', async () => {
    const shipTypeConfig = {
      id: 'test-ship-2',
      type: ShipType.Ancient,
      quantity: 1,
      config: {},
    };

    state.fleets[0].shipTypes.push(shipTypeConfig);

    const element = document.createElement('calc-ship-type') as ShipTypeElement;
    element.shipType = shipTypeConfig;
    element.fleetId = 'fleet-0';

    document.body.appendChild(element);

    await customElements.whenDefined('calc-selector');

    const qtySelector = element.querySelector(
      'calc-selector'
    ) as SelectorElement;

    const incrementBtn = qtySelector.querySelectorAll('button')[1];
    incrementBtn.click();

    expect(state.fleets[0].shipTypes[0].quantity).toBe(2);
  });

  test('stops the count at the limit for its type', async () => {
    for (const type of [ShipType.Ancient, ShipType.Interceptor]) {
      const shipTypeConfig = {
        id: `test-${type}`,
        type,
        quantity: SHIP_QUANTITY_LIMITS[type],
        config: {},
      };

      state.fleets[0].shipTypes = [shipTypeConfig];

      const element = document.createElement(
        'calc-ship-type'
      ) as ShipTypeElement;
      element.shipType = shipTypeConfig;
      element.fleetId = 'fleet-0';

      document.body.appendChild(element);
      await customElements.whenDefined('calc-selector');

      const qtySelector = element.querySelector(
        'calc-selector'
      ) as SelectorElement;
      const incrementBtn = qtySelector.querySelectorAll('button')[1];

      expect(qtySelector.max).toBe(SHIP_QUANTITY_LIMITS[type]);
      expect(incrementBtn.disabled).toBe(true);
      incrementBtn.click();
      expect(shipTypeConfig.quantity).toBe(SHIP_QUANTITY_LIMITS[type]);

      element.remove();
    }
  });
});
