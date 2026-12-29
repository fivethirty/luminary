import { beforeEach, describe, expect, test } from 'bun:test';
import './index';
import type { ShipBlueprintElement } from './index';
import {
  addOrSwapShipPreset,
  resetFleets,
  setFleetFaction,
  state,
  updateShipType,
} from '@ui/state';

function render(shipId: string, fleetId = 'fleet-0'): ShipBlueprintElement {
  const fleet = state.fleets.find((candidate) => candidate.id === fleetId)!;
  const ship = fleet.shipTypes.find((candidate) => candidate.id === shipId)!;
  const element = document.createElement(
    'calc-ship-blueprint'
  ) as ShipBlueprintElement;
  element.shipType = ship;
  element.fleetId = fleetId;
  element.factionId = fleet.factionId;
  document.body.appendChild(element);
  return element;
}

function chooseExtra(element: ShipBlueprintElement, value: string) {
  const select = element.querySelector(
    '.extra-slot select'
  ) as HTMLSelectElement;
  select.value = value;
  select.dispatchEvent(new Event('change'));
}

function visibleParts(element: ShipBlueprintElement): string[] {
  return Array.from(element.querySelectorAll<HTMLElement>('.part-option'))
    .filter((option) => !option.hidden)
    .map((option) => option.dataset.partId!);
}

function searchParts(element: ShipBlueprintElement, query: string): string[] {
  const search = element.querySelector('.part-search') as HTMLInputElement;
  search.value = query;
  search.dispatchEvent(new Event('input'));
  return visibleParts(element);
}

describe('ShipBlueprint', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    resetFleets();
  });

  test('renders artwork slots and stats without slot-number overlays', () => {
    const ship = addOrSwapShipPreset('fleet-0', 'interceptor')!;
    const element = render(ship.id);

    expect(element.querySelectorAll('.blueprint-slot')).toHaveLength(4);
    expect(element.querySelector('.slot-number')).toBeNull();
    const emptySlot = element.querySelector(
      '.blueprint-slot[data-slot="2"]'
    ) as HTMLButtonElement;
    expect(emptySlot.textContent).toBe('');
    expect(emptySlot.getAttribute('aria-label')).toBe('Slot 3: empty');
    expect(
      (element.querySelector('.blueprint-background') as HTMLImageElement).src
    ).toContain('blueprint_interceptor');
    const readouts = element.querySelector('.blueprint-readouts')!;
    expect(readouts.querySelectorAll('[data-blueprint-stat]')).toHaveLength(6);
    expect(
      readouts.querySelector('[data-blueprint-stat="initiative"]')?.textContent
    ).toBe('3');
    expect(
      readouts.querySelector('[data-blueprint-stat="energy"]')?.textContent
    ).toBe('2/3');
    expect(
      readouts.querySelector('[data-blueprint-stat="movement"]')?.textContent
    ).toBe('1');
  });

  test('offers a reset only while the parts differ from the starting ones', () => {
    const ship = addOrSwapShipPreset('fleet-0', 'cruiser')!;
    updateShipType('fleet-0', ship.id, { quantity: 3 });
    const { blueprint, config } = structuredClone(ship);
    const element = render(ship.id);
    const reset = element.querySelector(
      '.reset-parts-btn'
    ) as HTMLButtonElement;
    expect(reset.hidden).toBe(true);

    element.querySelector<HTMLButtonElement>('.blueprint-slot')!.click();
    element
      .querySelector<HTMLButtonElement>('.part-option[data-part-id="plc"]')!
      .click();
    chooseExtra(element, 'mus');
    expect(ship.blueprint).not.toEqual(blueprint!);
    expect(reset.hidden).toBe(false);

    reset.click();
    expect(ship).toMatchObject({ quantity: 3, config });
    expect(ship.blueprint).toEqual(blueprint!);
    expect(reset.hidden).toBe(true);
  });

  test('chooses Muon Source from the corner menu without using a board slot', () => {
    const ship = addOrSwapShipPreset('fleet-0', 'interceptor')!;
    const element = render(ship.id);
    const slots = [...ship.blueprint!.slots];
    const initiative = ship.config.initiative!;
    const image = element.querySelector('.extra-slot img') as HTMLImageElement;
    const energy = element.querySelector('[data-blueprint-stat="energy"]')!;
    expect(
      Array.from(
        element.querySelectorAll('.extra-slot option'),
        (option) => option.textContent
      )
    ).toEqual(['None', 'Muon Source']);
    expect(image.hidden).toBe(true);
    expect(energy.textContent).toBe('2/3');

    chooseExtra(element, 'mus');

    expect(ship.blueprint).toEqual({ slots, muonSource: true });
    expect(ship.config.initiative).toBe(initiative + 1);
    expect(image.hidden).toBe(false);
    expect(energy.textContent).toBe('2/5');

    chooseExtra(element, '');

    expect(ship.blueprint).toEqual({ slots, muonSource: false });
    expect(ship.config.initiative).toBe(initiative);
    expect(image.hidden).toBe(true);
  });

  test('renders hull without a plus sign', () => {
    const ship = addOrSwapShipPreset('fleet-0', 'cruiser')!;
    const element = render(ship.id);
    const hull = element.querySelector(
      '[data-blueprint-stat="hull"]'
    ) as HTMLElement;
    const computer = element.querySelector(
      '[data-blueprint-stat="computer"]'
    ) as HTMLElement;

    expect(hull.textContent).toBe('1');
    expect(hull.getAttribute('aria-label')).toBe('Hull: 1');
    expect(computer.textContent).toBe('+1');
  });

  test('names the selected part in the picker heading', () => {
    const ship = addOrSwapShipPreset('fleet-0', 'cruiser')!;
    const element = render(ship.id);

    (element.querySelector('[data-slot="0"]') as HTMLButtonElement).click();

    expect(element.querySelector('.part-dialog-title')?.textContent).toBe(
      'Replace Electron Computer'
    );
  });

  test('opens every part in one grid of labeled groups', () => {
    const ship = addOrSwapShipPreset('fleet-0', 'cruiser')!;
    const element = render(ship.id);
    const firstSlot = element.querySelector(
      '[data-slot="0"]'
    ) as HTMLButtonElement;
    expect(firstSlot.classList.contains('selected')).toBe(false);
    expect(firstSlot.getAttribute('aria-pressed')).toBe('false');

    (element.querySelector('[data-slot="2"]') as HTMLButtonElement).click();
    expect(firstSlot.classList.contains('selected')).toBe(false);
    expect(firstSlot.getAttribute('aria-pressed')).toBe('false');

    const dialog = element.querySelector('.part-dialog') as HTMLDialogElement;
    expect(dialog.open).toBe(true);
    expect(element.querySelector('.part-dialog-title')?.textContent).toBe(
      'Fill empty slot'
    );
    expect(element.querySelector('.empty-part-btn')).toBeNull();
    expect(
      (element.querySelector('.remove-part-btn') as HTMLButtonElement).hidden
    ).toBe(true);
    const headings = Array.from(
      element.querySelectorAll<HTMLElement>('.part-group h4')
    );
    expect(headings.map((heading) => heading.textContent)).toEqual([
      'Weapons',
      'Computers',
      'Shields',
      'Hull',
      'Drives',
      'Energy',
      'Homebrew',
    ]);
    expect(
      element
        .querySelector('.part-option[data-part-id="plc"] img')
        ?.getAttribute('alt')
    ).toBe('Plasma Cannon');
    const parts = visibleParts(element);
    expect(new Set(parts).size).toBe(parts.length);
    expect(parts).not.toContain('mus');
  });

  test('labels an installed homebrew part without covering its artwork', () => {
    const ship = addOrSwapShipPreset('fleet-0', 'interceptor')!;
    const element = render(ship.id);

    (element.querySelector('[data-slot="2"]') as HTMLButtonElement).click();
    element
      .querySelector<HTMLButtonElement>('.part-option[data-part-id="imhmod"]')!
      .click();

    expect(ship.blueprint?.slots[2]).toBe('imhmod');
    expect(ship.config.hull).toBe(2);
    expect(ship.config.initiative).toBe(2);
    const installed = element.querySelector(
      '.blueprint-slot[data-slot="2"]'
    ) as HTMLButtonElement;
    expect(installed.querySelector('img')).not.toBeNull();
    expect(installed.textContent).toBe('');
    expect(installed.getAttribute('aria-label')).toBe(
      'Slot 3: Improved Hull Mod (homebrew)'
    );
  });

  test('clears the slot highlight when editing ends', () => {
    const ship = addOrSwapShipPreset('fleet-0', 'cruiser')!;
    const element = render(ship.id);
    let slot = element.querySelector('[data-slot="2"]') as HTMLButtonElement;

    slot.click();
    expect(slot.classList.contains('selected')).toBe(true);
    expect(slot.getAttribute('aria-pressed')).toBe('true');
    (element.querySelector('.dialog-close') as HTMLButtonElement).click();
    expect(element.querySelector('.blueprint-slot.selected')).toBeNull();
    expect(slot.getAttribute('aria-pressed')).toBe('false');
    expect(document.activeElement).toBe(slot);

    slot.click();
    (
      element.querySelector(
        '.part-option[data-part-id="plc"]'
      ) as HTMLButtonElement
    ).click();
    slot = element.querySelector('[data-slot="2"]') as HTMLButtonElement;
    expect(element.querySelector('.blueprint-slot.selected')).toBeNull();
    expect(slot.getAttribute('aria-pressed')).toBe('false');
    expect(document.activeElement).toBe(slot);
  });

  test('searches part names, groups, and weapon kinds across every part', () => {
    const ship = addOrSwapShipPreset('fleet-0', 'interceptor')!;
    const element = render(ship.id);
    (element.querySelector('[data-slot="0"]') as HTMLButtonElement).click();
    const all = visibleParts(element);

    expect(searchParts(element, 'nuclear source')).toEqual(['nus']);
    expect(
      Array.from(element.querySelectorAll<HTMLElement>('.part-group'))
        .filter((section) => !section.hidden)
        .map((section) => section.querySelector('h4')!.textContent)
    ).toEqual(['Energy']);
    // A Conifold Field is hull, and an Ion Turret is a cannon.
    expect(searchParts(element, 'Hull')).toContain('cof');
    expect(searchParts(element, 'cannon')).toContain('iot');
    expect(searchParts(element, 'cannon')).not.toContain('anm');

    const empty = element.querySelector('.part-search-empty') as HTMLElement;
    expect(empty.hidden).toBe(true);
    expect(searchParts(element, 'warp core')).toEqual([]);
    expect(empty.hidden).toBe(false);
    expect(searchParts(element, '')).toEqual(all);
  });

  test('focuses the search only where there is a keyboard and mouse', () => {
    const ship = addOrSwapShipPreset('fleet-0', 'interceptor')!;
    const element = render(ship.id);
    const search = element.querySelector('.part-search');
    const originalMatchMedia = window.matchMedia;
    const openWith = (matches: boolean) => {
      window.matchMedia = (() => ({ matches })) as never;
      (element.querySelector('[data-slot="0"]') as HTMLButtonElement).click();
      const focused = document.activeElement === search;
      (element.querySelector('.dialog-close') as HTMLButtonElement).click();
      return focused;
    };

    try {
      expect(openWith(false)).toBe(false);
      expect(openWith(true)).toBe(true);
    } finally {
      window.matchMedia = originalMatchMedia;
    }
  });

  test('only removes replacement parts and restores the starting part', () => {
    const ship = addOrSwapShipPreset('fleet-0', 'interceptor')!;
    const element = render(ship.id);

    (element.querySelector('[data-slot="0"]') as HTMLButtonElement).click();
    const antimatter = Array.from(
      element.querySelectorAll<HTMLButtonElement>('.part-option')
    ).find((option) => option.dataset.search?.startsWith('antimatter cannon'))!;
    antimatter.click();
    expect(ship.config.cannons?.antimatter).toBe(1);
    const energyReadout = element.querySelector(
      '.blueprint-readouts [data-blueprint-stat="energy"]'
    ) as HTMLElement;
    expect(energyReadout.textContent).toBe('6/0');
    expect(energyReadout.getAttribute('aria-label')).toBe('Energy: 6/0');
    expect(energyReadout.classList.contains('invalid')).toBe(true);
    expect(element.querySelector('.energy-status')).toBeNull();
    expect(element.querySelector('.energy-track')).toBeNull();

    (element.querySelector('[data-slot="3"]') as HTMLButtonElement).click();
    const remove = element.querySelector(
      '.remove-part-btn'
    ) as HTMLButtonElement;
    expect(remove.hidden).toBe(true);
    expect(ship.blueprint?.slots[3]).toBe('nud');
    (element.querySelector('.dialog-close') as HTMLButtonElement).click();

    (element.querySelector('[data-slot="0"]') as HTMLButtonElement).click();
    expect(remove.hidden).toBe(false);
    expect(remove.getAttribute('aria-label')).toBe('Remove Antimatter Cannon');
    remove.click();
    expect(ship.blueprint?.slots[0]).toBe('nus');
    expect(energyReadout.textContent).toBe('2/3');
    expect(energyReadout.classList.contains('invalid')).toBe(false);
    expect(
      (element.querySelector('.part-dialog') as HTMLDialogElement).open
    ).toBe(false);

    (element.querySelector('[data-slot="2"]') as HTMLButtonElement).click();
    expect(remove.hidden).toBe(true);
    (
      element.querySelector(
        '.part-option[data-part-id="plc"]'
      ) as HTMLButtonElement
    ).click();
    expect(ship.blueprint?.slots[2]).toBe('plc');
    (element.querySelector('[data-slot="2"]') as HTMLButtonElement).click();
    expect(remove.hidden).toBe(false);
    expect(remove.getAttribute('aria-label')).toBe('Remove Plasma Cannon');
    remove.click();
    expect(ship.blueprint?.slots[2]).toBeNull();
  });

  test('covers Planta-only unavailable slots and does not make them selectable', () => {
    setFleetFaction('fleet-0', 'planta');
    const ships = [
      'interceptor',
      'cruiser',
      'dreadnought',
      'starbase',
    ] as const;
    const blockedSlots = [3, 3, 4, 3];

    ships.forEach((preset, index) => {
      const ship = addOrSwapShipPreset('fleet-0', preset)!;
      const element = render(ship.id);
      const blocked = element.querySelector(
        `.blueprint-slot-blocked[data-slot="${blockedSlots[index]}"]`
      );
      expect(blocked).not.toBeNull();
      expect(blocked?.tagName).toBe('SPAN');
    });
  });

  test('hides movement readouts for stationary blueprints', () => {
    setFleetFaction('fleet-0', 'terran');
    const starbase = addOrSwapShipPreset('fleet-0', 'starbase')!;
    const starbaseElement = render(starbase.id);
    const starbaseMovement = starbaseElement.querySelector(
      '[data-blueprint-stat="movement"]'
    ) as HTMLElement;

    expect(starbaseMovement.hidden).toBe(true);
    expect(starbaseMovement.textContent).toBe('');

    resetFleets();
    setFleetFaction('fleet-0', 'exiles');
    const orbital = addOrSwapShipPreset('fleet-0', 'orbital')!;
    const orbitalElement = render(orbital.id);
    const orbitalMovement = orbitalElement.querySelector(
      '[data-blueprint-stat="movement"]'
    ) as HTMLElement;

    expect(orbitalMovement.hidden).toBe(true);
    expect(orbitalMovement.textContent).toBe('');
  });

  test('keeps drives out of starbase and orbital pickers', () => {
    setFleetFaction('fleet-0', 'terran');
    const starbase = addOrSwapShipPreset('fleet-0', 'starbase')!;
    const element = render(starbase.id);
    (element.querySelector('[data-slot="1"]') as HTMLButtonElement).click();

    expect(
      Array.from(element.querySelectorAll<HTMLElement>('.part-option')).some(
        (option) => option.dataset.search?.includes('drive')
      )
    ).toBe(false);
  });
});
