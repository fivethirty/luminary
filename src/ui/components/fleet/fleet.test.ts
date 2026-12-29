import { test, expect, beforeEach, describe } from 'bun:test';
import './index';
import type { FleetElement } from './index';
import { addOrSwapShipPreset, state, resetFleets } from '@ui/state';
import { ShipType } from '@calc/ship';

describe('Fleet', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    resetFleets();
  });

  test('colors the header by position', () => {
    const colors = [0, 1].map((index) => {
      const element = document.createElement('calc-fleet') as FleetElement;
      element.fleet = state.fleets[index];
      element.setAttribute('fleet-index', String(index));
      document.body.appendChild(element);
      return (
        element.querySelector('.fleet') as HTMLElement
      ).style.getPropertyValue('--fleet-accent-source');
    });
    expect(colors).toEqual(['#ff9e64', '#6183bb']);
  });

  test('stays with the Ancients when every ship is at 0', () => {
    const element = document.createElement('calc-fleet') as FleetElement;
    element.fleet = state.fleets[0];
    element.setAttribute('is-defender', 'true');
    document.body.appendChild(element);

    chooseFaction(element, 'ancients');
    step(element, 0, '+');
    expect(state.fleets[0].shipTypes[0].quantity).toBe(1);
    step(element, 0, '−');

    expect(state.fleets[0].shipTypes[0].quantity).toBe(0);
    element.refreshMetadata();
    expect(factionSelect(element).value).toBe('ancients');
  });

  test('fields a ship by raising its count from 0', () => {
    const element = document.createElement('calc-fleet') as FleetElement;
    element.fleet = state.fleets[0];
    document.body.appendChild(element);
    chooseFaction(element, 'terran');
    const unfielded = () =>
      Array.from(element.querySelectorAll('.fleet-ships > *')).map((card) =>
        card.classList.contains('ship--unfielded')
      );
    expect(unfielded()).toEqual([true, true, true, true]);

    step(element, 1, '+');
    expect(quantities(0)).toEqual([0, 1, 0, 0]);
    expect(unfielded()).toEqual([true, false, true, true]);

    step(element, 1, '−');
    expect(quantities(0)).toEqual([0, 0, 0, 0]);
    expect(unfielded()).toEqual([true, true, true, true]);
  });

  test('uses blueprint editors for players and tile artwork for NPCs', () => {
    const player = document.createElement('calc-fleet') as FleetElement;
    player.fleet = state.fleets[0];
    document.body.appendChild(player);
    chooseFaction(player, 'terran');
    const blueprint = player.querySelector('calc-ship-blueprint')!;
    expect(blueprint.classList.contains('ship-blueprint-card')).toBe(true);
    expect(state.fleets[0].shipTypes[0].blueprint).toBeDefined();

    document.body.innerHTML = '';
    resetFleets();
    state.fleets[0].shipTypes.push({
      id: 'ancient',
      type: ShipType.Ancient,
      quantity: 1,
      config: {},
    });
    const npc = document.createElement('calc-fleet') as FleetElement;
    npc.fleet = state.fleets[0];
    document.body.appendChild(npc);
    const ancient = npc.querySelector('calc-ship-type') as HTMLElement;
    expect(ancient).not.toBeNull();
    expect(ancient.classList.contains('ship-blueprint-card')).toBe(true);
    expect(npc.querySelector('calc-ship-blueprint')).toBeNull();
    expect(
      (ancient.querySelector('.ship-tile-image') as HTMLImageElement).src
    ).toContain('ai-anc');
  });

  test('respects can-remove attribute', () => {
    const element = document.createElement('calc-fleet') as FleetElement;
    element.fleet = state.fleets[0];
    element.setAttribute('can-remove', 'false');

    document.body.appendChild(element);

    const removeBtn = element.querySelector('.remove-btn') as HTMLButtonElement;
    expect(removeBtn.disabled).toBe(true);
  });

  test('removes itself from state', () => {
    const element = document.createElement('calc-fleet') as FleetElement;
    element.fleet = state.fleets[1];
    element.setAttribute('can-remove', 'true');

    document.body.appendChild(element);

    expect(state.fleets.length).toBe(2);

    let eventFired = false;
    element.addEventListener('fleet-removed', (e) => {
      eventFired = true;
      expect((e as CustomEvent).detail.fleetId).toBe('fleet-1');
    });

    const removeBtn = element.querySelector('.remove-btn') as HTMLButtonElement;
    removeBtn.click();

    expect(state.fleets.length).toBe(1);
    expect(eventFired).toBe(true);
  });

  const plannerSelect = (element: FleetElement): HTMLSelectElement =>
    element.querySelector('.planner-type-select') as HTMLSelectElement;

  const npcPlannerOption = (
    select: HTMLSelectElement
  ): HTMLOptionElement | null =>
    select.querySelector('option[value="npc"]') as HTMLOptionElement | null;

  const choose = (picker: HTMLSelectElement, value: string) => {
    picker.value = value;
    picker.dispatchEvent(new Event('change'));
  };

  const factionSelect = (element: FleetElement): HTMLSelectElement =>
    element.querySelector('.faction-select') as HTMLSelectElement;

  const chooseFaction = (element: FleetElement, value: string) =>
    choose(factionSelect(element), value);

  const step = (element: FleetElement, card: number, button: '+' | '−') => {
    const buttons = Array.from(
      element
        .querySelectorAll('.fleet-ships > *')
        [card].querySelectorAll<HTMLButtonElement>('calc-selector button')
    );
    buttons.find((candidate) => candidate.textContent === button)!.click();
  };

  const quantities = (fleet: number) =>
    state.fleets[fleet].shipTypes.map((ship) => ship.quantity);

  test('shows an editable player planner for an empty fleet', () => {
    const element = document.createElement('calc-fleet') as FleetElement;
    element.fleet = state.fleets[0];
    document.body.appendChild(element);
    const select = plannerSelect(element);
    expect(select.disabled).toBe(false);
    expect(select.value).toBe(state.fleets[0].plannerType);
    expect(select.value).not.toBe('npc');
    expect(npcPlannerOption(select)).not.toBeNull();
    expect(Array.from(select.options).map((option) => option.value)).toEqual([
      'npc',
      'dps',
      'optimal',
    ]);
  });

  test('selects NPC targeting for a player fleet', () => {
    const element = document.createElement('calc-fleet') as FleetElement;
    element.fleet = state.fleets[0];
    document.body.appendChild(element);

    const select = plannerSelect(element);
    select.value = 'npc';
    select.dispatchEvent(new Event('change'));

    expect(state.fleets[0].plannerType).toBe('npc');
    expect(select.disabled).toBe(false);
  });

  test('requires a faction before showing the controls that suit it', () => {
    const element = document.createElement('calc-fleet') as FleetElement;
    element.fleet = state.fleets[0];
    element.setAttribute('is-defender', 'true');
    document.body.appendChild(element);
    const hidden = () =>
      element.querySelector<HTMLElement>('.fleet-tech')!.hidden;
    const ships = () =>
      Array.from(element.querySelectorAll('.ship-name')).map(
        (name) => name.textContent
      );

    const select = factionSelect(element);
    expect(select.selectedOptions[0].textContent).toBe('Faction');
    expect(select.selectedOptions[0].disabled).toBe(true);
    expect(hidden()).toBe(true);
    expect(ships()).toEqual([]);

    chooseFaction(element, 'terran');
    expect(state.fleets[0].factionId).toBe('terran');
    expect(hidden()).toBe(false);
    expect(ships()).toEqual([
      'Interceptor',
      'Cruiser',
      'Dreadnought',
      'Starbase',
    ]);

    chooseFaction(element, 'ancients');
    expect(hidden()).toBe(true);
    expect(ships()).toEqual(['Ancient', 'Guardian', 'GCDS']);
  });

  test('keeps ships editable when a link has no faction', () => {
    addOrSwapShipPreset('fleet-1', 'cruiser');
    const element = document.createElement('calc-fleet') as FleetElement;
    element.fleet = state.fleets[1];
    element.setAttribute('is-defender', 'false');
    document.body.appendChild(element);

    expect(factionSelect(element).value).toBe('');
    expect(element.querySelector<HTMLElement>('.fleet-tech')!.hidden).toBe(
      false
    );
  });

  test('switching to the Ancients and back starts at 0', () => {
    const element = document.createElement('calc-fleet') as FleetElement;
    element.fleet = state.fleets[0];
    element.setAttribute('is-defender', 'true');
    document.body.appendChild(element);
    const splitter = () =>
      element.querySelector(
        '.antimatter-splitter-checkbox'
      ) as HTMLInputElement;

    chooseFaction(element, 'terran');
    step(element, 0, '+');
    splitter().click();
    chooseFaction(element, 'ancients');
    expect(quantities(0)).toEqual([0, 0, 0]);
    step(element, 1, '+');

    chooseFaction(element, 'terran');
    expect(quantities(0)).toEqual([0, 0, 0, 0]);
    expect(element.querySelector('calc-ship-type')).toBe(null);
    expect(splitter().checked).toBe(true);
  });

  test('labels each role and offers the Ancients to the defender only', () => {
    const cards = state.fleets.map((fleet, index) => {
      const element = document.createElement('calc-fleet') as FleetElement;
      element.fleet = fleet;
      element.setAttribute('fleet-index', String(index));
      element.setAttribute('fleet-count', '2');
      element.setAttribute('is-defender', String(index === 0));
      document.body.appendChild(element);
      return {
        role: element.querySelector('.fleet-role')!.textContent,
        ancients: Array.from(factionSelect(element).options).some(
          (option) => option.value === 'ancients'
        ),
      };
    });
    expect(cards).toEqual([
      { role: 'Defender', ancients: true },
      { role: 'Attacker', ancients: false },
    ]);
  });

  test('lets several ships in a fleet have Muon Source', () => {
    const element = document.createElement('calc-fleet') as FleetElement;
    element.fleet = state.fleets[0];
    document.body.appendChild(element);
    chooseFaction(element, 'terran');

    element
      .querySelectorAll<HTMLSelectElement>('.extra-slot select')
      .forEach((select) => {
        select.value = 'mus';
        select.dispatchEvent(new Event('change'));
      });

    expect(
      state.fleets[0].shipTypes.map((ship) => ship.blueprint!.muonSource)
    ).toEqual([true, true, true, true]);
  });

  test('choosing a version swaps the fielded ship stats in place', () => {
    const element = document.createElement('calc-fleet') as FleetElement;
    element.fleet = state.fleets[0];
    element.setAttribute('is-defender', 'true');
    document.body.appendChild(element);

    chooseFaction(element, 'ancients');
    state.fleets[0].shipTypes[0].quantity = 2;

    const version = element.querySelector(
      '.version-select'
    ) as HTMLSelectElement;
    expect(version.value).toBe('ancient');
    version.value = 'ancient-wa';
    version.dispatchEvent(new Event('change'));

    const ship = state.fleets[0].shipTypes[0];
    expect(ship.type).toBe(ShipType.Ancient);
    expect(ship.quantity).toBe(2);
    expect(ship.config.computers).toBe(2);
    expect(ship.config.initiative).toBe(3);
    expect(ship.config.cannons?.ion).toBe(1);
    expect(
      element.querySelector<HTMLImageElement>('.ship-tile-image')!.src
    ).toContain('ai-ancwa');
  });
});
