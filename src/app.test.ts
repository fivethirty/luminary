import { test, expect, beforeEach, afterEach, describe } from 'bun:test';
import '../happydom';
import {
  state,
  updateShipType,
  resetFleets,
  setSimulationResults,
  setFleetFaction,
} from '@ui/state';
import { encodeBattleHash, parseBattleHash } from '@ui/share';
import {
  addShipType,
  battleLink,
  fieldedShips,
  simulationResults,
} from '@ui/test-helpers';
import { init as initApplication, setCombatClientFactoryForTests } from './app';
import { exactDpsPlannerOverrides } from '@calc/exact-combat';
import indexHtml from './index.html' with { type: 'text' };
import { Ship, ShipType } from '@calc/ship';
import { Fleet } from '@calc/fleet';
import { DamageType } from './constants';
import { getStartingShipConfig } from '@game/ship-presets';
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

    setSimulationResults(simulationResults());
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

    const chosen = Array.from(
      document.querySelectorAll<HTMLSelectElement>('.faction-select')
    ).map((select) => select.value);
    expect(chosen).toEqual(['terran', '']);
  });

  test('keeps the faction dropdown focused after a choice', () => {
    const fleetElement = document.querySelectorAll('calc-fleet')[1];
    const factionSelect = fleetElement.querySelector(
      '.faction-select'
    ) as HTMLSelectElement;
    factionSelect.focus();
    factionSelect.value = 'rho-indi';
    factionSelect.dispatchEvent(new Event('change'));

    expect(document.querySelectorAll('calc-fleet')[1]).toBe(fleetElement);
    expect(document.activeElement).toBe(factionSelect);
    expect(state.fleets[1].factionId).toBe('rho-indi');
  });

  test('uses The Ancients for an NPC defender fleet', async () => {
    const defender = document.querySelector('calc-fleet')!;
    const choose = (selector: string, value: string) => {
      const select = defender.querySelector(selector) as HTMLSelectElement;
      select.value = value;
      select.dispatchEvent(new Event('change'));
    };
    choose('.faction-select', 'ancients');

    await settle();

    expect(state.fleets[0].name).toBe('The Ancients');
    expect(
      defender.querySelector<HTMLSelectElement>('.faction-select')!.value
    ).toBe('ancients');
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

  test('reset button resets to default state', () => {
    const addBtn = document.getElementById(
      'add-fleet-btn'
    ) as HTMLButtonElement;
    addBtn.click();
    addBtn.click();
    expect(state.fleets.length).toBe(4);

    setSimulationResults(
      simulationResults({
        victoryProbability: { 'fleet-0': 0.5, 'fleet-1': 0.5 },
      })
    );

    const clearBtn = document.getElementById(
      'clear-all-btn'
    ) as HTMLButtonElement;
    expect(clearBtn.textContent?.trim()).toBe('Reset');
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
    const resultsContainer = document.getElementById('results-container')!;
    const resultsElement = resultsContainer.querySelector('calc-results');
    expect(resultsElement).not.toBeNull();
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
    expect(document.getElementById('results-status')?.hidden).toBe(true);
    expect(document.querySelector('.odds-item strong')?.textContent).toBe('–');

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

  test('switches between the home and about pages', async () => {
    addShipType(state.fleets[0].id, ShipType.Interceptor, {
      cannons: { ion: 1 },
    });
    addShipType(state.fleets[1].id, ShipType.Cruiser, {
      cannons: { ion: 1 },
      hull: 1,
    });
    await settle();

    (document.querySelector('a[href="/about"]') as HTMLAnchorElement).click();
    expect(window.location.pathname).toBe('/about');
    expect(document.getElementById('home-content')?.hidden).toBe(true);
    expect(document.getElementById('about-content')?.hidden).toBe(false);
    expect(
      document.querySelector('a[href="/about"]')?.getAttribute('aria-current')
    ).toBe('page');

    (
      document.querySelector('.nav-link[href="/"]') as HTMLAnchorElement
    ).click();
    expect(window.location.pathname).toBe('/');
    expect(document.getElementById('home-content')?.hidden).toBe(false);
    expect(document.getElementById('about-content')?.hidden).toBe(true);
    expect(
      document
        .querySelector('.nav-link[href="/"]')
        ?.getAttribute('aria-current')
    ).toBe('page');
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

  test('solves an attack by a Starbase exactly', async () => {
    window.history.replaceState(
      null,
      '',
      `/${battleLink(
        { ships: [{ preset: 'interceptor', quantity: 1 }] },
        {
          factionId: 'terran',
          ships: [{ preset: 'starbase', quantity: 1 }],
        }
      )}`
    );
    init();
    await settle();
    window.history.replaceState(null, '', '/');

    expect(fieldedShips(1)[0].type).toBe(ShipType.Starbase);
    expect(
      state.simulationResults!.victoryProbability[state.fleets[1].id]
    ).toBeGreaterThan(0.5);
  });

  test('solves a battle against mixed Ancients', async () => {
    window.history.replaceState(
      null,
      '',
      `/${battleLink(
        {
          ships: [
            { preset: 'ancient', quantity: 2 },
            { preset: 'guardian', quantity: 1 },
            { preset: 'gcds', quantity: 1 },
          ],
        },
        { ships: [{ preset: 'dreadnought', quantity: 2 }] }
      )}`
    );
    init();
    await settle();
    window.history.replaceState(null, '', '/');

    const [defender, attacker] = state.fleets;
    expect(defender.name).toBe('The Ancients');
    expect(defender.shipTypes.map((ship) => ship.type)).toEqual([
      ShipType.Ancient,
      ShipType.Guardian,
      ShipType.GCDS,
    ]);
    const { victoryProbability } = state.simulationResults!;
    expect(victoryProbability[defender.id]).toBeGreaterThan(0.9);
    expect(
      victoryProbability[defender.id] + victoryProbability[attacker.id]
    ).toBeCloseTo(1);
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

  test('keeps duplicate faction attackers separate', async () => {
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

  test('keeps the old odds up until new ones replace them', async () => {
    addShipType(state.fleets[0].id, ShipType.Interceptor, {
      cannons: { ion: 1 },
    });
    const attacker = addShipType(state.fleets[1].id, ShipType.Cruiser, {
      cannons: { ion: 1 },
    });
    await settle();
    const odds = () => document.querySelector('.odds-list')!.textContent;
    const oldOdds = odds();
    expect(oldOdds).toContain('%');

    updateShipType(state.fleets[1].id, attacker.id, { quantity: 2 });
    expect(odds()).toBe(oldOdds);

    await settle();
    expect(odds()).not.toBe(oldOdds);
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

    updateShipType(state.fleets[1].id, attacker.id, { quantity: 0 });
    await settle();

    expect(state.simulationResults).toBeNull();
    expect(document.querySelector('.results-card--empty')).not.toBeNull();
  });

  test('keeps the battle on reload and starts empty at the plain address', () => {
    addShipType(
      state.fleets[1].id,
      ShipType.Cruiser,
      getStartingShipConfig('cruiser').config
    );
    const hash = window.location.hash;
    expect(hash).toBe(encodeBattleHash(state.fleets));

    const load = (address: string) => {
      resetFleets();
      document.documentElement.innerHTML = indexHtml;
      window.history.replaceState(null, '', address);
      init();
      return fieldedShips(1).map((ship) => ship.type);
    };
    expect(load(`/${hash}`)).toEqual([ShipType.Cruiser]);
    expect(load('/')).toEqual([]);
  });
});

describe('App shared battle links', () => {
  const SHARED_HASH = battleLink(
    { ships: [{ preset: 'interceptor', quantity: 3 }] },
    { plannerType: 'dps', ships: [{ preset: 'cruiser', quantity: 2 }] }
  );

  beforeEach(() => {
    resetFleets();
    setSimulationResults(null);
    document.documentElement.innerHTML = indexHtml;
  });

  afterEach(() => {
    window.history.replaceState(null, '', '/');
  });

  test('loads fleets from the hash and simulates on init', async () => {
    window.history.replaceState(null, '', `/${SHARED_HASH}`);
    init();

    expect(state.fleets.length).toBe(2);
    expect(state.fleets[0].name).toBe('Defender');
    expect(state.fleets[0].shipTypes[0].type).toBe(ShipType.Interceptor);
    expect(state.fleets[0].shipTypes[0].quantity).toBe(3);
    expect(fieldedShips(1)[0].type).toBe(ShipType.Cruiser);
    expect(fieldedShips(1)[0].config.hull).toBe(1);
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
      `/${battleLink(
        {
          plannerType: 'npc',
          ships: [{ preset: 'interceptor', quantity: 3 }],
        },
        { plannerType: 'npc', ships: [{ preset: 'cruiser', quantity: 2 }] }
      )}`
    );
    const inline = new InlineCombatClient();
    let result: CombatRunResult | undefined;
    setCombatClientFactoryForTests(() => ({
      run: async (fleets) => (result = await inline.run(fleets)),
      cancel() {},
      dispose() {},
    }));
    init();
    await settle();

    expect(state.fleets.map((fleet) => fleet.plannerType)).toEqual([
      'npc',
      'npc',
    ]);
    expect(result?.methodLabel).toBe('Exact · NPC targeting');
  });

  test.each([
    [
      'exact-optimal',
      'exact',
      'Exact odds, using Optimal and Max DPS removal targeting.',
    ],
    [
      'exact-dps',
      'exact',
      'Exact odds, using Max DPS removal targeting. Too complex for Optimal.',
    ],
    [
      'monte-carlo-dps',
      'monte-carlo',
      'Estimated from 5,000 simulated battles in 1.4 seconds, using Max DPS removal targeting. Too complex to solve exactly.',
    ],
  ] as const)(
    'says how %s odds were worked out',
    async (tier, method, note) => {
      window.history.replaceState(null, '', `/${SHARED_HASH}`);
      const inline = new InlineCombatClient();
      setCombatClientFactoryForTests(() => ({
        run: async (fleets) => ({
          ...(await inline.run(fleets)),
          tier,
          method,
          iterations: 5000,
          timeTaken: 1_400,
        }),
        cancel() {},
        dispose() {},
      }));
      init();
      await settle();
      // The wrapped client resolves later than the inline one.
      await new Promise((resolve) => realSetTimeout(resolve, 0));

      const element = document.querySelector<HTMLElement>('.method-note')!;
      expect(element.hidden).toBe(false);
      expect(element.textContent).toBe(note);
    }
  );

  test('does not mention Optimal when no fleet asked for it', async () => {
    const fleet = { plannerType: 'dps' as const };
    window.history.replaceState(
      null,
      '',
      `/${battleLink(
        { ...fleet, ships: [{ preset: 'interceptor', quantity: 1 }] },
        { ...fleet, ships: [{ preset: 'cruiser', quantity: 1 }] }
      )}`
    );
    init();
    await settle();

    expect(state.simulationResults!.methodNote).toBe(
      'Exact odds, using Max DPS removal targeting.'
    );
  });

  test('renders ship blueprints from the hash', () => {
    window.history.replaceState(
      null,
      '',
      `/${battleLink(
        { ships: [{ preset: 'interceptor', quantity: 1 }] },
        {
          ships: [
            {
              preset: 'cruiser',
              quantity: 1,
              blueprint: {
                slots: ['elc', 'plc', null, 'nus', 'hul', 'nud'],
                muonSource: false,
              },
            },
          ],
        }
      )}`
    );
    init();

    const slotLabels = Array.from(
      document.querySelectorAll('calc-ship-blueprint:not(.ship--unfielded)')
    ).map((ship) =>
      Array.from(ship.querySelectorAll('.blueprint-slot')).map((slot) =>
        slot.getAttribute('aria-label')
      )
    );
    expect(slotLabels).toHaveLength(2);
    expect(slotLabels[0][1]).toBe('Slot 2: Ion Cannon');
    expect(slotLabels[1][1]).toBe('Slot 2: Plasma Cannon');
  });

  test('ignores links from unsupported versions', () => {
    window.history.replaceState(null, '', '/?v=3&a.cruiser=2');
    init();

    expect(state.fleets.every((fleet) => fleet.shipTypes.length === 0)).toBe(
      true
    );
  });

  test('does not simulate a shared battle with an empty fleet', async () => {
    window.history.replaceState(
      null,
      '',
      `/${battleLink({}, { ships: [{ preset: 'cruiser', quantity: 2 }] })}`
    );
    init();

    expect(state.fleets[0].shipTypes.length).toBe(0);
    expect(fieldedShips(1)).toHaveLength(1);
    await settle();
    expect(state.simulationResults).toBeNull();
  });

  test('ignores an unrelated or malformed address', () => {
    window.history.replaceState(null, '', '/?utm_source=discord#results');
    init();

    expect(state.fleets.length).toBe(2);
    expect(state.fleets.every((fleet) => fleet.shipTypes.length === 0)).toBe(
      true
    );
    expect(state.simulationResults).toBeNull();
  });

  test('gives each page a plain address, with home opening empty', () => {
    window.history.replaceState(null, '', `/${SHARED_HASH}`);
    init();
    const click = (label: string) =>
      Array.from(document.querySelectorAll<HTMLAnchorElement>('.main-header a'))
        .find((link) => link.textContent === label)!
        .click();
    const address = () => window.location.pathname + window.location.hash;
    const aboutHidden = () => document.getElementById('about-content')!.hidden;

    click('Luminary');
    expect(address()).toBe('/');
    expect(fieldedShips(1)).toHaveLength(0);

    window.history.replaceState(null, '', `/${SHARED_HASH}`);
    window.dispatchEvent(new Event('popstate'));
    expect(fieldedShips(1)[0].quantity).toBe(2);

    click('About');
    expect(address()).toBe('/about');
    expect(aboutHidden()).toBe(false);

    click('Home');
    expect(address()).toBe('/');
    expect(aboutHidden()).toBe(true);
    expect(fieldedShips(1)).toHaveLength(0);
  });

  test('goes back to the battle after a reset', () => {
    window.history.replaceState(null, '', `/${SHARED_HASH}`);
    init();
    const entries = window.history.length;

    document.getElementById('clear-all-btn')!.click();

    expect(window.location.hash).toBe('');
    expect(fieldedShips(1)).toHaveLength(0);
    expect(window.history.length).toBe(entries + 1);
  });

  test('shows an empty results card until there are odds', () => {
    init();
    const text = () =>
      document
        .querySelector('.results-card--empty')!
        .textContent!.replace(/\s+/g, ' ');
    expect(text()).toContain('Defender –Attacker –');
    expect(text()).toContain('Average Survivors in Victory Defender–Attacker–');
    const copy = document.querySelector('.copy-summary-btn');
    expect((copy as HTMLButtonElement).disabled).toBe(true);

    addShipType(
      state.fleets[1].id,
      ShipType.Cruiser,
      getStartingShipConfig('cruiser').config
    );
    expect(text()).toContain('Cruiser–');
  });

  test('clears the battle when its hash is removed', () => {
    window.history.replaceState(null, '', `/${SHARED_HASH}`);
    init();
    expect(fieldedShips(1)).toHaveLength(1);

    window.history.replaceState(null, '', '/');
    window.dispatchEvent(new Event('hashchange'));

    expect(fieldedShips(0)).toHaveLength(0);
    expect(fieldedShips(1)).toHaveLength(0);
    expect(window.location.hash).toBe('');
  });

  test('loads another battle link opened in the same tab', () => {
    init();
    window.history.replaceState(null, '', `/${SHARED_HASH}`);
    window.dispatchEvent(new Event('hashchange'));

    expect(fieldedShips(0)[0].quantity).toBe(3);
    const [defender] = state.fleets;
    window.dispatchEvent(new Event('hashchange'));
    expect(state.fleets[0]).toBe(defender);
  });

  test('updates the URL as ships are entered', () => {
    init();
    expect(window.location.hash).toBe('');

    const attacker = document.querySelectorAll('calc-fleet')[1];
    const faction = attacker.querySelector(
      '.faction-select'
    ) as HTMLSelectElement;
    faction.value = 'terran';
    faction.dispatchEvent(new Event('change'));
    const cruiser = attacker.querySelectorAll('calc-ship-blueprint')[1];
    cruiser.querySelector<HTMLButtonElement>('.selector-inc')!.click();
    const oneCruiser = window.location.hash;
    expect(oneCruiser).toBe(encodeBattleHash(state.fleets));

    updateShipType(state.fleets[1].id, state.fleets[1].shipTypes[1].id, {
      quantity: 2,
    });
    expect(window.location.hash).not.toBe(oneCruiser);
    expect(parseBattleHash(window.location.hash)![1].shipTypes).toHaveLength(1);
    expect(
      parseBattleHash(window.location.hash)![1].shipTypes[0]
    ).toMatchObject({ type: ShipType.Cruiser, quantity: 2 });

    resetFleets();
    expect(window.location.hash).toBe('');
  });
});
