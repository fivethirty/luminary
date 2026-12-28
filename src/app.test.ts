import { test, expect, beforeEach, afterEach, describe } from 'bun:test';
import '../happydom';
import {
  state,
  addShipType,
  removeShipType,
  updateShipType,
  resetFleets,
  setSimulationResults,
  setFleetFaction,
} from '@ui/state';
import { encodeBattleQuery, parseBattleQuery } from '@ui/share';
import { monteCarloResults } from '@ui/test-helpers';
import { init as initApplication, setCombatClientFactoryForTests } from './app';
import { exactDpsPlannerOverrides } from '@calc/exact-combat';
import indexHtml from './index.html' with { type: 'text' };
import { Ship, ShipType } from '@calc/ship';
import { Fleet } from '@calc/fleet';
import { DamageType } from './constants';
import { getStartingShipConfig } from '@ui/ship-presets';
import { InlineCombatClient, type CombatClient } from '@ui/combat-client';
import type { CombatFleetInput } from '@ui/combat-fleets';
import type { CombatRunResult } from '@calc/combat-runner';

const realSetTimeout = globalThis.setTimeout;
const realClearTimeout = globalThis.clearTimeout;
const pendingTimers = new Map<ReturnType<typeof setTimeout>, () => void>();
let nextTimerId = -1;
let disposeApp: (() => void) | undefined;

const inlineCombatClientFactory = () => new InlineCombatClient();
const init = () => {
  disposeApp = initApplication();
  return disposeApp;
};

// The app's auto-simulation is intentionally debounced in production. Capture
// positive-delay timers so these tests can exercise that boundary without
// sleeping for the wall clock.
beforeEach(() => {
  setCombatClientFactoryForTests(inlineCombatClientFactory);
  pendingTimers.clear();
  globalThis.setTimeout = ((
    handler: TimerHandler,
    timeout = 0,
    ...args: unknown[]
  ) => {
    if (timeout > 0) {
      const id = nextTimerId-- as unknown as ReturnType<typeof setTimeout>;
      pendingTimers.set(id, () => {
        if (typeof handler === 'function') handler(...args);
      });
      return id;
    }
    return realSetTimeout(handler, timeout, ...args);
  }) as typeof setTimeout;
  globalThis.clearTimeout = ((
    id: ReturnType<typeof setTimeout> | undefined
  ) => {
    if (id !== undefined && pendingTimers.delete(id)) return;
    realClearTimeout(id);
  }) as typeof clearTimeout;
});

afterEach(() => {
  disposeApp?.();
  disposeApp = undefined;
  pendingTimers.clear();
  globalThis.setTimeout = realSetTimeout;
  globalThis.clearTimeout = realClearTimeout;
});

const settle = () => {
  const callbacks = Array.from(pendingTimers.values());
  pendingTimers.clear();
  callbacks.forEach((callback) => callback());
};

class DeferredCombatClient implements CombatClient {
  readonly pending: Array<{
    result: CombatRunResult;
    resolve: (result: CombatRunResult) => void;
  }> = [];
  private readonly inline = new InlineCombatClient();

  async run(fleets: readonly CombatFleetInput[]): Promise<CombatRunResult> {
    const result = await this.inline.run(fleets);
    return new Promise((resolve) => {
      this.pending.push({ result, resolve });
    });
  }

  resolveNext() {
    const pending = this.pending.shift();
    if (pending) pending.resolve(pending.result);
  }

  cancel() {
    // Leave pending promises resolvable so tests can prove stale worker
    // responses do not overwrite a newer edit.
  }

  dispose() {
    this.cancel();
  }
}

describe('App', () => {
  beforeEach(() => {
    localStorage.clear();
    window.history.replaceState(null, '', '/');
    resetFleets();
    setSimulationResults(null);
    document.documentElement.innerHTML = indexHtml;
    init();
  });

  test('initializes with default fleets', () => {
    expect(state.fleets.length).toBe(2);
    expect(state.fleets[0].name).toBe('Defender');
    expect(state.fleets[1].name).toBe('Attacker');

    const fleetElements = document.querySelectorAll('calc-fleet');
    expect(fleetElements.length).toBe(2);
  });

  test('reinitializing disposes the previous listeners and subscriptions', () => {
    init();

    const addBtn = document.getElementById(
      'add-fleet-btn'
    ) as HTMLButtonElement;
    addBtn.click();

    expect(state.fleets).toHaveLength(3);
  });

  test('a superseded disposer cannot cancel the active simulation timer', async () => {
    const staleDispose = init();
    init();

    setSimulationResults(monteCarloResults());
    addShipType(state.fleets[0].id, ShipType.Interceptor, {
      cannons: { ion: 1 },
    });
    staleDispose();

    await settle();
    expect(state.simulationResults).toBeNull();
  });

  test('add fleet button creates new fleet', () => {
    const addBtn = document.getElementById(
      'add-fleet-btn'
    ) as HTMLButtonElement;

    addBtn.click();

    expect(state.fleets.length).toBe(3);
    expect(state.fleets[2].name).toBe('Attacker 2');

    const fleetElements = document.querySelectorAll('calc-fleet');
    expect(fleetElements.length).toBe(3);
  });

  test('uses selected faction as the fleet name', () => {
    const factionSelect = document.querySelector(
      'calc-fleet .faction-select'
    ) as HTMLSelectElement;
    factionSelect.value = 'terran';
    factionSelect.dispatchEvent(new Event('change'));

    expect(state.fleets[0].name).toBe('Terran');
    expect(state.fleets[1].name).toBe('Attacker');

    const fleetNames = Array.from(document.querySelectorAll('.fleet-name')).map(
      (name) => name.textContent
    );
    expect(fleetNames).toEqual(['Terran', 'Attacker']);
  });

  test('keeps fleet settings open while changing faction and color', () => {
    const fleetElement = document.querySelectorAll('calc-fleet')[1];
    const editButton = fleetElement.querySelector(
      '.fleet-settings-btn'
    ) as HTMLButtonElement;
    const dialog = fleetElement.querySelector(
      '.fleet-settings-dialog'
    ) as HTMLDialogElement;
    editButton.click();

    const factionSelect = dialog.querySelector(
      '.faction-select'
    ) as HTMLSelectElement;
    factionSelect.focus();
    factionSelect.value = 'rho-indi';
    factionSelect.dispatchEvent(new Event('change'));

    expect(dialog.open).toBe(true);
    expect(dialog.isConnected).toBe(true);
    expect(document.querySelectorAll('calc-fleet')[1]).toBe(fleetElement);
    expect(document.activeElement).toBe(factionSelect);
    expect(state.fleets[1].factionId).toBe('rho-indi');

    const redButton = dialog.querySelector(
      '.color-option[value="red"]'
    ) as HTMLButtonElement;
    redButton.focus();
    redButton.click();

    expect(dialog.open).toBe(true);
    expect(dialog.isConnected).toBe(true);
    expect(document.querySelectorAll('calc-fleet')[1]).toBe(fleetElement);
    expect(document.activeElement).toBe(redButton);
    expect(state.fleets[1].colorId).toBe('red');
  });

  test('uses The Ancients for an NPC defender fleet', async () => {
    const defender = document.querySelector('calc-fleet')!;
    const ancientPicker = defender.querySelector(
      '[aria-label="Add Ancient layout"]'
    ) as HTMLSelectElement;

    ancientPicker.value = 'ancient';
    ancientPicker.dispatchEvent(new Event('change'));

    await settle();

    expect(state.fleets[0].name).toBe('The Ancients');
    expect(defender.querySelector('.fleet-name')?.textContent).toBe(
      'The Ancients'
    );
    expect(state.fleets[0].colorId).toBe('neutral');
  });

  test('restores defender name after removing the last NPC ship', async () => {
    const defender = document.querySelector('calc-fleet')!;
    const ancientPicker = defender.querySelector(
      '[aria-label="Add Ancient layout"]'
    ) as HTMLSelectElement;

    ancientPicker.value = 'ancient';
    ancientPicker.dispatchEvent(new Event('change'));
    await settle();

    const removeButton = defender.querySelector(
      'calc-ship-type .remove-btn'
    ) as HTMLButtonElement;
    removeButton.click();

    expect(defender.querySelector('.fleet-name')?.textContent).toBe('Defender');
  });

  test('add fleet button stops at six players plus neutrals', () => {
    const addBtn = document.getElementById(
      'add-fleet-btn'
    ) as HTMLButtonElement;

    for (let index = 0; index < 5; index++) addBtn.click();

    expect(state.fleets.length).toBe(7);
    expect(addBtn.disabled).toBe(true);

    addBtn.click();
    expect(state.fleets.length).toBe(7);
  });

  test('clear all button resets to default state', () => {
    const addBtn = document.getElementById(
      'add-fleet-btn'
    ) as HTMLButtonElement;
    addBtn.click();
    addBtn.click();
    expect(state.fleets.length).toBe(4);

    setSimulationResults(
      monteCarloResults({
        victoryProbability: { Defender: 0.5, 'Attacker 1': 0.5 },
      })
    );

    const clearBtn = document.getElementById(
      'clear-all-btn'
    ) as HTMLButtonElement;
    expect(clearBtn.textContent?.trim()).toBe('Clear setup');
    clearBtn.click();

    expect(state.fleets.length).toBe(2);
    expect(state.fleets[0].name).toBe('Defender');
    expect(state.fleets[1].name).toBe('Attacker');
    expect(state.simulationResults).toBeNull();

    const fleetElements = document.querySelectorAll('calc-fleet');
    expect(fleetElements.length).toBe(2);
  });

  test('auto-simulates once both fleets have ships', async () => {
    addShipType(state.fleets[0].id, ShipType.Interceptor, {
      cannons: { ion: 1 },
    });
    addShipType(state.fleets[1].id, ShipType.Cruiser, {
      cannons: { ion: 1 },
      hull: 1,
    });
    await settle();

    expect(state.simulationResults).not.toBeNull();
    expect(state.simulationResults!.victoryProbability).toBeDefined();
    expect(state.simulationResults!.drawProbability).toBeDefined();
    expect(state.simulationResults!.expectedSurvivors).toBeDefined();
    expect(
      state.simulationResults!.materialLosses[state.fleets[0].id].totalCost
    ).toBe(3);
    expect(
      state.simulationResults!.populationBombardment.byAttacker[
        state.fleets[1].id
      ]
    ).toHaveLength(8);
    expect(state.simulationResults!.reputationDraws.available).toBe(true);
    expect(state.simulationResults!.tier).toBe('exact-optimal');
    expect(state.simulationResults!.methodLabel).toBe(
      'Exact · optimal targeting'
    );
    expect(state.simulationResults!.diagnostics.attempts).not.toHaveLength(0);

    const resultsContainer = document.getElementById('results-container')!;
    const resultsElement = resultsContainer.querySelector('calc-results');
    expect(resultsElement).not.toBeNull();

    const liveBar = document.getElementById('live-bar')!;
    expect(liveBar.hidden).toBe(false);
    expect(liveBar.tagName).toBe('BUTTON');
    expect(liveBar.getAttribute('aria-label')).toContain('View full results');
    expect(liveBar.querySelector('.live-verdict')!.textContent).not.toBe('');
  });

  test('shows pending state while combat runs and ignores a stale response', async () => {
    const deferredClient = new DeferredCombatClient();
    setCombatClientFactoryForTests(() => deferredClient);
    init();

    addShipType(state.fleets[0].id, ShipType.Interceptor, {
      cannons: { ion: 1 },
    });
    const attacker = addShipType(state.fleets[1].id, ShipType.Cruiser, {
      cannons: { ion: 1 },
      hull: 1,
    });

    expect(
      document.querySelector('.results-section')?.getAttribute('aria-busy')
    ).toBe('true');
    expect(document.getElementById('results-status')?.textContent).toBe(
      'Updating odds…'
    );

    await settle();
    expect(deferredClient.pending).toHaveLength(1);

    updateShipType(state.fleets[1].id, attacker.id, { quantity: 2 });
    await settle();
    expect(deferredClient.pending).toHaveLength(2);

    deferredClient.resolveNext();
    await new Promise((resolve) => realSetTimeout(resolve, 0));
    expect(state.simulationResults).toBeNull();
    expect(
      document.querySelector('.results-section')?.getAttribute('aria-busy')
    ).toBe('true');

    deferredClient.resolveNext();
    await new Promise((resolve) => realSetTimeout(resolve, 0));
    expect(state.simulationResults).not.toBeNull();
    expect(
      document.querySelector('.results-section')?.getAttribute('aria-busy')
    ).toBe('false');
    expect(document.getElementById('results-status')?.hidden).toBe(true);
  });

  test('hides live odds on the about page', async () => {
    addShipType(state.fleets[0].id, ShipType.Interceptor, {
      cannons: { ion: 1 },
    });
    addShipType(state.fleets[1].id, ShipType.Cruiser, {
      cannons: { ion: 1 },
      hull: 1,
    });
    await settle();

    const liveBar = document.getElementById('live-bar')!;
    expect(liveBar.hidden).toBe(false);

    (document.querySelector('a[href="/about"]') as HTMLAnchorElement).click();
    expect(window.location.pathname).toBe('/about');
    expect(liveBar.hidden).toBe(true);
    expect(document.getElementById('home-content')?.hidden).toBe(true);
    expect(document.getElementById('about-content')?.hidden).toBe(false);
    expect(
      document.querySelector('a[href="/about"]')?.getAttribute('aria-current')
    ).toBe('page');

    (document.querySelector('a[href="/"]') as HTMLAnchorElement).click();
    expect(window.location.pathname).toBe('/');
    expect(liveBar.hidden).toBe(false);
    expect(document.getElementById('home-content')?.hidden).toBe(false);
    expect(document.getElementById('about-content')?.hidden).toBe(true);
    expect(
      document.querySelector('a[href="/"]')?.getAttribute('aria-current')
    ).toBe('page');
  });

  test('uses shortened faction names in live odds', () => {
    setFleetFaction(state.fleets[1].id, 'eridani');
    setSimulationResults(
      monteCarloResults({
        victoryProbability: {
          [state.fleets[0].id]: 0.1,
          [state.fleets[1].id]: 0.9,
        },
      })
    );

    (document.querySelector('a[href="/about"]') as HTMLAnchorElement).click();
    (document.querySelector('a[href="/"]') as HTMLAnchorElement).click();

    const liveBar = document.getElementById('live-bar')!;
    expect(liveBar.querySelector('.live-verdict')!.textContent).toBe(
      'Eridani 90.0%'
    );
    expect(liveBar.getAttribute('aria-label')).toContain(
      'Eridani 90.0 percent'
    );
  });

  test('auto-simulates three fleets with exact combat', async () => {
    const addBtn = document.getElementById(
      'add-fleet-btn'
    ) as HTMLButtonElement;
    addBtn.click();

    for (const fleet of state.fleets) {
      addShipType(fleet.id, ShipType.Interceptor, { cannons: { ion: 1 } });
    }
    await settle();

    expect(state.simulationResults).not.toBeNull();
    expect(state.simulationResults!.method).toBe('exact');
    expect(
      state.simulationResults!.victoryProbability[state.fleets[0].id]
    ).toBeCloseTo(66 / 121, 9);
    expect(
      state.simulationResults!.victoryProbability[state.fleets[1].id]
    ).toBeCloseTo(30 / 121, 9);
    expect(
      state.simulationResults!.victoryProbability[state.fleets[2].id]
    ).toBeCloseTo(25 / 121, 9);
    expect(state.simulationResults!.reputationDraws.available).toBe(true);
    if (state.simulationResults!.reputationDraws.available) {
      expect(
        Object.keys(state.simulationResults!.reputationDraws.byFleet)
      ).toEqual(state.fleets.map((fleet) => fleet.id));
    }
  });

  test('treats attacker victory over Planta as an automatic population wipe', async () => {
    setFleetFaction(state.fleets[0].id, 'planta');
    addShipType(state.fleets[0].id, ShipType.Interceptor);
    addShipType(state.fleets[1].id, ShipType.Cruiser, {
      computers: 4,
      cannons: { ion: 1 },
    });

    await settle();

    const results = state.simulationResults!;
    const attackerWin = results.victoryProbability[state.fleets[1].id];
    const attackerBombardment =
      results.populationBombardment.byAttacker[state.fleets[1].id];
    for (const bucket of attackerBombardment.slice(1)) {
      expect(bucket.atLeastProbability).toBeCloseTo(attackerWin, 12);
    }
  });

  test('auto-simulates populated fleets while an added fleet is empty', async () => {
    const addBtn = document.getElementById(
      'add-fleet-btn'
    ) as HTMLButtonElement;
    addBtn.click();

    addShipType(state.fleets[0].id, ShipType.Interceptor, {
      cannons: { ion: 1 },
    });
    addShipType(state.fleets[1].id, ShipType.Cruiser, {
      cannons: { ion: 1 },
      hull: 1,
    });
    await settle();

    expect(state.fleets[2].shipTypes).toHaveLength(0);
    expect(state.simulationResults).not.toBeNull();
    expect(
      state.simulationResults!.victoryProbability[state.fleets[2].id]
    ).toBeUndefined();
    expect(document.querySelector('calc-results')).not.toBeNull();
  });

  test('keeps duplicate faction attackers separate in live odds', async () => {
    const addBtn = document.getElementById(
      'add-fleet-btn'
    ) as HTMLButtonElement;
    addBtn.click();

    setFleetFaction(state.fleets[1].id, 'terran');
    setFleetFaction(state.fleets[2].id, 'terran');
    addShipType(state.fleets[0].id, ShipType.Ancient, {
      hull: 1,
      computers: 1,
      initiative: 2,
      cannons: { ion: 2 },
    });
    addShipType(state.fleets[1].id, ShipType.Interceptor);
    addShipType(state.fleets[2].id, ShipType.Interceptor, {
      hull: 1,
      cannons: { ion: 1 },
    });

    await settle();

    expect(state.fleets[1].name).toBe('Terran 1');
    expect(state.fleets[2].name).toBe('Terran 2');
    expect(
      state.simulationResults!.victoryProbability[state.fleets[1].id]
    ).toBe(0);
    expect(
      state.simulationResults!.victoryProbability[state.fleets[2].id]
    ).toBeGreaterThan(0);
  });

  test('uses DPS exact fallback when both fleets have 3+ ship types', () => {
    const defender = new Fleet(
      'Defender',
      [
        new Ship(ShipType.Interceptor, { hull: 1 }),
        new Ship(ShipType.Cruiser, { hull: 2 }),
        new Ship(ShipType.Dreadnought, { hull: 2 }),
        new Ship(ShipType.Starbase, { hull: 1 }),
      ],
      false,
      DamageType.OPTIMAL
    );
    const attacker = new Fleet(
      'Attacker',
      [
        new Ship(ShipType.Interceptor, { hull: 2 }),
        new Ship(ShipType.Cruiser, { hull: 2 }),
        new Ship(ShipType.Dreadnought, { hull: 6 }),
        new Ship(ShipType.Dreadnought, { hull: 6 }),
      ],
      false,
      DamageType.OPTIMAL
    );

    expect(exactDpsPlannerOverrides([defender, attacker])).toEqual([
      DamageType.DPS,
      DamageType.DPS,
    ]);

    const dpsDefender = new Fleet(
      'Defender',
      defender.getRoster(),
      false,
      DamageType.DPS
    );
    const dpsAttacker = new Fleet(
      'Attacker',
      attacker.getRoster(),
      false,
      DamageType.DPS
    );

    expect(exactDpsPlannerOverrides([dpsDefender, dpsAttacker])).toEqual([
      undefined,
      undefined,
    ]);
  });

  test('keeps small two-type battles optimal below the state estimate cutoff', () => {
    const defender = new Fleet(
      'Defender',
      [
        new Ship(ShipType.Cruiser, { hull: 1 }),
        new Ship(ShipType.Dreadnought, { hull: 1 }),
      ],
      false,
      DamageType.OPTIMAL
    );
    const attacker = new Fleet(
      'Attacker',
      [
        new Ship(ShipType.Interceptor, { hull: 1 }),
        new Ship(ShipType.Starbase, { hull: 1 }),
      ],
      false,
      DamageType.OPTIMAL
    );

    expect(exactDpsPlannerOverrides([defender, attacker])).toEqual([
      undefined,
      undefined,
    ]);
  });

  test('keeps optimal mode for a single-type fleet facing a mixed fleet', () => {
    const singleTypeDefender = new Fleet(
      'Defender',
      [
        new Ship(ShipType.Interceptor, { hull: 10 }),
        new Ship(ShipType.Interceptor, { hull: 10 }),
      ],
      false,
      DamageType.OPTIMAL
    );
    const mixedAttacker = new Fleet(
      'Attacker',
      [
        new Ship(ShipType.Cruiser, { hull: 2 }),
        new Ship(ShipType.Dreadnought, { hull: 6 }),
      ],
      false,
      DamageType.OPTIMAL
    );

    expect(
      exactDpsPlannerOverrides([singleTypeDefender, mixedAttacker])
    ).toEqual([undefined, undefined]);
  });

  test('clears results when a fleet empties', async () => {
    addShipType(state.fleets[0].id, ShipType.Interceptor, {
      cannons: { ion: 1 },
    });
    const attacker = addShipType(state.fleets[1].id, ShipType.Cruiser, {
      cannons: { ion: 1 },
    });
    await settle();
    expect(state.simulationResults).not.toBeNull();

    removeShipType(state.fleets[1].id, attacker.id);
    await settle();

    expect(state.simulationResults).toBeNull();
    expect(document.querySelector('calc-results')).toBeNull();
    expect(document.getElementById('live-bar')!.hidden).toBe(true);
  });

  test('persists the setup and restores it on the next init', () => {
    addShipType(
      state.fleets[1].id,
      ShipType.Cruiser,
      getStartingShipConfig('cruiser').config
    );
    const saved = localStorage.getItem('luminary:setup');
    expect(saved).toStartWith('b=4');

    // Simulate a fresh page load with no battle in the URL. Resetting fires
    // the save subscription, so put the snapshot back before re-initializing.
    resetFleets();
    localStorage.setItem('luminary:setup', saved!);
    setSimulationResults(null);
    document.documentElement.innerHTML = indexHtml;
    window.history.replaceState(null, '', '/');
    init();

    expect(state.fleets[1].shipTypes).toHaveLength(1);
    expect(state.fleets[1].shipTypes[0].type).toBe(ShipType.Cruiser);
    // The restored battle also lands back in the URL for sharing.
    expect(window.location.search).toBe(`?${saved}`);
  });
});

describe('App shared battle links', () => {
  const SHARED_QUERY = '?v=3&d.interceptor=3&a.cruiser=2&a.planner=dps';

  beforeEach(() => {
    localStorage.clear();
    resetFleets();
    setSimulationResults(null);
    document.documentElement.innerHTML = indexHtml;
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  test('loads fleets from the query string and simulates on init', async () => {
    window.history.replaceState(null, '', `/${SHARED_QUERY}`);
    init();

    expect(state.fleets.length).toBe(2);
    expect(state.fleets[0].name).toBe('Defender');
    expect(state.fleets[0].shipTypes[0].type).toBe(ShipType.Interceptor);
    expect(state.fleets[0].shipTypes[0].quantity).toBe(3);
    expect(state.fleets[1].shipTypes[0].type).toBe(ShipType.Cruiser);
    expect(state.fleets[1].shipTypes[0].config.hull).toBe(1);
    expect(state.fleets[1].plannerType).toBe('dps');

    await settle();
    expect(state.simulationResults).not.toBeNull();
    const resultsElement = document
      .getElementById('results-container')!
      .querySelector('calc-results');
    expect(resultsElement).not.toBeNull();
  });

  test('runs player fleets with NPC targeting from a shared link', async () => {
    window.history.replaceState(
      null,
      '',
      `/${SHARED_QUERY}&d.planner=npc&a.planner=npc`
    );
    init();
    await settle();

    expect(state.fleets.map((fleet) => fleet.plannerType)).toEqual([
      'npc',
      'npc',
    ]);
    expect(state.simulationResults?.methodLabel).toBe('Exact · NPC targeting');
  });

  test('renders ship blueprints from the query string', () => {
    window.history.replaceState(
      null,
      '',
      '/?v=3&d.interceptor=1&a.cruiser=1' +
        '&a.cruiser.parts=elc-plc-_-nus-hul-nud'
    );
    init();

    const slotLabels = Array.from(
      document.querySelectorAll('calc-ship-blueprint')
    ).map((ship) =>
      Array.from(ship.querySelectorAll('.blueprint-slot')).map((slot) =>
        slot.getAttribute('aria-label')
      )
    );
    expect(slotLabels).toHaveLength(2);
    expect(slotLabels[0][1]).toBe('Slot 2: Ion Cannon');
    expect(slotLabels[1][1]).toBe('Slot 2: Plasma Cannon');
  });

  test('ignores links and saved setups from unsupported versions', () => {
    localStorage.setItem('luminary:setup', 'v=2&a.dreadnought=2');
    window.history.replaceState(null, '', '/?v=2&a.cruiser=2&a.cruiser.hull=9');
    init();

    expect(state.fleets.every((fleet) => fleet.shipTypes.length === 0)).toBe(
      true
    );
  });

  test('a battle in the URL wins over the saved setup', () => {
    localStorage.setItem('luminary:setup', 'v=3&a.dreadnought=2');
    window.history.replaceState(null, '', '/?v=3&a.cruiser=2');
    init();

    expect(state.fleets[1].shipTypes[0].type).toBe(ShipType.Cruiser);
  });

  test('does not simulate a shared battle with an empty fleet', async () => {
    window.history.replaceState(null, '', '/?v=3&a.cruiser=2');
    init();

    expect(state.fleets[0].shipTypes.length).toBe(0);
    expect(state.fleets[1].shipTypes.length).toBe(1);
    await settle();
    expect(state.simulationResults).toBeNull();
  });

  test('records simulated battles in the recents picker', async () => {
    window.history.replaceState(null, '', `/${SHARED_QUERY}`);
    init();
    await settle();

    const select = document.getElementById(
      'recent-battles'
    ) as HTMLSelectElement;
    expect(document.getElementById('recent-battles-control')?.hidden).toBe(
      false
    );
    const options = Array.from(select.querySelectorAll('option'));
    expect(options).toHaveLength(1);
    expect(options[0].value).not.toBe('');
    expect(options[0].textContent).toBe('3I vs 2C');
    expect(select.selectedIndex).toBe(-1);

    // Picking a recent battle loads it.
    resetFleets();
    select.value = options[0].value;
    select.dispatchEvent(new Event('change'));
    expect(state.fleets[0].shipTypes[0].type).toBe(ShipType.Interceptor);
    expect(state.fleets[0].shipTypes[0].quantity).toBe(3);
  });

  test('ignores an unrelated or malformed query', () => {
    window.history.replaceState(null, '', '/?utm_source=discord');
    init();

    expect(state.fleets.length).toBe(2);
    expect(state.fleets.every((fleet) => fleet.shipTypes.length === 0)).toBe(
      true
    );
    expect(state.simulationResults).toBeNull();
  });

  test('updates the URL as ships are entered', () => {
    init();
    expect(window.location.search).toBe('');

    const attackerSelector = document.querySelectorAll<HTMLSelectElement>(
      'calc-fleet .ship-selector'
    )[1];
    attackerSelector.value = 'cruiser';
    attackerSelector.dispatchEvent(new Event('change'));
    const oneCruiser = window.location.search;
    expect(oneCruiser).toBe(`?${encodeBattleQuery(state.fleets)}`);

    updateShipType(state.fleets[1].id, state.fleets[1].shipTypes[0].id, {
      quantity: 2,
    });
    expect(window.location.search).not.toBe(oneCruiser);
    expect(
      parseBattleQuery(window.location.search)![1].shipTypes[0]
    ).toMatchObject({ type: ShipType.Cruiser, quantity: 2 });

    resetFleets();
    expect(window.location.search).toBe('');
  });

  test('rewrites an older link to the short form after loading it', () => {
    window.history.replaceState(null, '', '/?v=3&a.cruiser=1&junk=x');
    init();

    expect(state.fleets[1].shipTypes[0].type).toBe(ShipType.Cruiser);
    expect(window.location.search).toStartWith('?b=4');
    expect(window.location.search).toBe(`?${encodeBattleQuery(state.fleets)}`);
  });
});
