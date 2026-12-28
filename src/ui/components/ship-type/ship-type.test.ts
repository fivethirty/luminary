import { test, expect, beforeEach, describe } from 'bun:test';
import './index';
import type { ShipTypeElement } from './index';
import type { SelectorElement } from '../selector';
import { state, resetFleets } from '@ui/state';
import { ShipType } from '@calc/ship';
import { getStartingShipConfig } from '@ui/ship-presets';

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

    expect(element.querySelector('.ship-type-name')?.textContent).toBe(
      'Ancient'
    );
    expect(
      (element.querySelector('calc-selector') as SelectorElement).value
    ).toBe(2);
    expect(
      element
        .querySelector('calc-selector .selector')
        ?.getAttribute('aria-label')
    ).toBe('Ancient quantity');
    expect(
      element.querySelector('.remove-btn')?.getAttribute('aria-label')
    ).toBe('Remove Ancient');
  });

  test('displays NPC variant names', () => {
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

    expect(element.querySelector('.ship-type-name')?.textContent).toBe(
      'Ancient (WA)'
    );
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
        accessibleName: 'Ancient (A) ship tile',
      },
      {
        preset: 'ancient-wa',
        assetName: 'ai-ancwa',
        accessibleName: 'Ancient (WA) ship tile',
      },
      {
        preset: 'guardian',
        assetName: 'ai-grd',
        accessibleName: 'Guardian ship tile',
      },
      {
        preset: 'guardian-adv',
        assetName: 'ai-grdadv',
        accessibleName: 'Guardian (A) ship tile',
      },
      {
        preset: 'guardian-wa',
        assetName: 'ai-grdwa',
        accessibleName: 'Guardian (WA) ship tile',
      },
      {
        preset: 'gcds',
        assetName: 'ai-gcds',
        accessibleName: 'GCDS ship tile',
      },
      {
        preset: 'gcds-adv',
        assetName: 'ai-gcdsadv',
        accessibleName: 'GCDS (A) ship tile',
      },
      {
        preset: 'gcds-wa',
        assetName: 'ai-gcdswa',
        accessibleName: 'GCDS (WA) ship tile',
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

  test('enforces every NPC quantity limit', async () => {
    const limits = [
      [ShipType.Ancient, 2],
      [ShipType.Guardian, 1],
      [ShipType.GCDS, 1],
    ] as const;

    for (const [type, max] of limits) {
      const shipTypeConfig = {
        id: `test-${type}`,
        type,
        quantity: max,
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

      expect(qtySelector.max).toBe(max);
      expect(incrementBtn.disabled).toBe(true);
      incrementBtn.click();
      expect(shipTypeConfig.quantity).toBe(max);

      element.remove();
    }
  });

  test('removes itself from state', () => {
    const shipTypeConfig = {
      id: 'test-ship-3',
      type: ShipType.Ancient,
      quantity: 1,
      config: {},
    };

    state.fleets[0].shipTypes.push(shipTypeConfig);

    const element = document.createElement('calc-ship-type') as ShipTypeElement;
    element.shipType = shipTypeConfig;
    element.fleetId = 'fleet-0';

    document.body.appendChild(element);

    expect(state.fleets[0].shipTypes.length).toBe(1);

    const removeBtn = element.querySelector('.remove-btn') as HTMLButtonElement;
    removeBtn.click();

    expect(state.fleets[0].shipTypes.length).toBe(0);
    expect(element.parentNode).toBe(null);
  });
});
