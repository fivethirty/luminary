import type { CombatRunResult } from '@calc/combat-runner';
import { calculatePopulationBombardment } from '@calc/population-bombardment';
import { ShipType } from '@calc/ship';
import '@ui/components/fleet';
import type { FleetElement } from '@ui/components/fleet';
import '@ui/components/results';
import {
  state,
  addFleet,
  isNpcFleet,
  onFleetsChanged,
  resetFleets,
  replaceFleets,
  setSimulationResults,
} from '@ui/state';
import { methodNote } from '@ui/method-note';
import { encodeBattleHash, parseBattleHash } from '@ui/share';
import { deriveFleetNames, MAX_FLEETS } from '@ui/fleet-metadata';
import {
  calculateMaterialLosses,
  calculateReputationDrawDistributions,
  type ReputationSurvivorDistributionEntry,
} from '@game/battle-impact';
import {
  BrowserCombatClient,
  isCombatCancelledError,
  type CombatClient,
} from '@ui/combat-client';
import {
  buildEngineFleets,
  snapshotCombatFleets,
  type CombatFleetInput,
} from '@ui/combat-fleets';

// Results recompute automatically shortly after the last edit; the pause keeps
// rapid quantity and part changes from re-solving on every tap.
const AUTO_SIMULATE_DELAY_MS = 200;
const combatClient: CombatClient = new BrowserCombatClient();
let combatRequestVersion = 0;

function renderFleets() {
  const fleetsContainer = document.getElementById('fleets');
  if (!fleetsContainer) return;
  fleetsContainer.innerHTML = '';

  const addFleetBtn = document.getElementById(
    'add-fleet-btn'
  ) as HTMLButtonElement | null;
  if (addFleetBtn) {
    addFleetBtn.disabled = state.fleets.length >= MAX_FLEETS;
  }

  updateFleetNames();

  state.fleets.forEach((fleet, index) => {
    const fleetElement = document.createElement('calc-fleet') as FleetElement;
    fleetElement.fleet = fleet;

    if (index >= 2) {
      fleetElement.setAttribute('can-remove', 'true');
    } else {
      fleetElement.setAttribute('can-remove', 'false');
    }

    // Only the defender (fleet 0) may contain AI ships.
    fleetElement.setAttribute('is-defender', index === 0 ? 'true' : 'false');
    fleetElement.setAttribute('fleet-index', index.toString());
    fleetElement.setAttribute('fleet-count', state.fleets.length.toString());

    fleetsContainer.appendChild(fleetElement);
  });
}

function updateFleetNames() {
  const names = deriveFleetNames(state.fleets);
  state.fleets.forEach((fleet, index) => {
    fleet.name = names[index];
  });
}

function addFleetHandler() {
  if (state.fleets.length >= MAX_FLEETS) return;
  addFleet();
  renderFleets();
}

function clearAll() {
  resetFleets();
  setSimulationResults(null);
  renderFleets();
  renderResults();
}

// Opens an empty home page as a new history entry, so the Back button returns
// to the battle that was there.
function openEmptyHome() {
  if (window.location.pathname + window.location.hash !== '/') {
    window.history.pushState(null, '', '/');
  }
  handleRouteChange();
  clearAll();
}

// Mirrors the current fleets into the URL hash on every change, so the address
// bar is a shareable link to the battle being set up.
function syncBattleUrl() {
  window.history.replaceState(
    null,
    '',
    window.location.pathname + encodeBattleHash(state.fleets)
  );
}

// Loads a shared battle from the URL hash. Returns true if one was loaded.
// Rendering the answer is left to the auto-simulate pass the load triggers.
function loadSharedBattle(): boolean {
  const fleets = parseBattleHash(window.location.hash);
  if (!fleets) return false;

  replaceFleets(fleets);
  renderFleets();
  return true;
}

// On the home page the address is the battle, and no hash means an empty one.
// Editing the hash or going back does not reload the page, so follow it here.
function handleLocationChange() {
  handleRouteChange();
  if (window.location.pathname !== '/') return;
  if (window.location.hash === encodeBattleHash(state.fleets)) return;
  if (!loadSharedBattle()) clearAll();
}

let autoSimulateTimer: ReturnType<typeof setTimeout> | undefined;

function fleetHasShips(fleet: (typeof state.fleets)[number]): boolean {
  return fleet.shipTypes.some((shipType) => shipType.quantity > 0);
}

function setCombatStatus(status: 'idle' | 'updating' | 'error') {
  const section = document.querySelector('.results-section');
  const statusElement = document.getElementById('results-status');
  section?.setAttribute('aria-busy', String(status === 'updating'));

  if (statusElement) {
    statusElement.hidden = status !== 'error';
    statusElement.textContent =
      status === 'error'
        ? 'Unable to calculate odds. Change the setup to try again.'
        : '';
  }
}

// There is no Simulate button: every fleet change re-solves the battle after a
// short pause. Empty fleets sit out, and at least two populated fleets are
// required so stale odds never linger next to a half-edited setup.
function scheduleAutoSimulate() {
  clearTimeout(autoSimulateTimer);
  combatClient.cancel();
  const requestVersion = ++combatRequestVersion;
  updateFleetNames();
  const ready = state.fleets.filter(fleetHasShips).length >= 2;

  if (!ready) {
    setSimulationResults(null);
    renderResults();
    setCombatStatus('idle');
    return;
  }

  // Old odds stay up until new ones replace them. Before the first odds, keep the
  // empty card in step with the fleets.
  if (!state.simulationResults) renderResults();
  setCombatStatus('updating');
  autoSimulateTimer = setTimeout(() => {
    void simulate(requestVersion);
  }, AUTO_SIMULATE_DELAY_MS);
}

// Adding an empty fleet, for example, leaves the battle and its odds the same.
let lastRun: { battle: string; result: CombatRunResult } | undefined;

async function simulate(requestVersion: number) {
  updateFleetNames();
  const fleetInputs = snapshotCombatFleets(state.fleets);

  try {
    const battle = JSON.stringify(fleetInputs);
    if (lastRun?.battle !== battle) {
      const result = await combatClient.run(fleetInputs);
      if (requestVersion !== combatRequestVersion) return;
      lastRun = { battle, result };
    }
    applySimulationResult(lastRun.result, fleetInputs);
    renderResults();
    setCombatStatus('idle');
  } catch (error) {
    if (
      requestVersion !== combatRequestVersion ||
      isCombatCancelledError(error)
    ) {
      return;
    }
    console.error('Unable to calculate combat odds', error);
    setSimulationResults(null);
    renderResults();
    setCombatStatus('error');
  }
}

function applySimulationResult(
  result: CombatRunResult,
  fleetInputs: readonly CombatFleetInput[]
) {
  const engineFleets = buildEngineFleets(fleetInputs);
  const participatingFleets = state.fleets.filter(fleetHasShips);
  const survivorDistribution =
    result.survivorDistribution as ReputationSurvivorDistributionEntry[];
  setSimulationResults({
    // Engine maps remain keyed by stable fleet IDs. Components translate those
    // IDs to the current display names only while rendering.
    victoryProbability: result.lastFleetStanding,
    drawProbability: result.drawPercentage,
    expectedSurvivors: result.expectedSurvivors as Record<
      string,
      Record<string, number>
    >,
    survivorDistribution,
    materialLosses: calculateMaterialLosses(
      participatingFleets,
      survivorDistribution
    ),
    populationBombardment: calculatePopulationBombardment(
      engineFleets,
      survivorDistribution,
      {
        defenderFleetName: state.fleets[0]?.id,
        automaticWipe:
          state.fleets[0]?.factionId === 'planta' &&
          !isNpcFleet(state.fleets[0]),
        // Only an Orbital crewed by an Exiles cube fights as a ship, and its
        // cube is lost with it (Outcasts species sheet).
        populationOnDefenderShips: { [ShipType.Orbital]: 1 },
      }
    ),
    reputationDraws: calculateReputationDrawDistributions(
      participatingFleets,
      survivorDistribution
    ),
    methodNote: methodNote(result, engineFleets),
  });
}

function renderResults() {
  const resultsContainer = document.getElementById('results-container');
  if (!resultsContainer) return;
  resultsContainer.replaceChildren(document.createElement('calc-results'));
}

function handleRouteChange() {
  const path = window.location.pathname;
  const homeContent = document.getElementById('home-content');
  const aboutContent = document.getElementById('about-content');
  const navLinks = document.querySelectorAll('.nav-link');

  if (!homeContent || !aboutContent) return;

  switch (path) {
    case '/':
      homeContent.hidden = false;
      aboutContent.hidden = true;
      break;
    case '/about':
      homeContent.hidden = true;
      aboutContent.hidden = false;
      break;
    default:
      // Preserve the hash: shared battle links carry their state there.
      window.history.replaceState(null, '', '/' + window.location.hash);
      homeContent.hidden = false;
      aboutContent.hidden = true;
      break;
  }

  navLinks.forEach((link) => {
    const active = link.getAttribute('href') === path;
    link.classList.toggle('active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

export function init() {
  setCombatStatus('idle');

  document
    .getElementById('add-fleet-btn')!
    .addEventListener('click', addFleetHandler);
  document
    .getElementById('clear-all-btn')!
    .addEventListener('click', openEmptyHome);
  document.addEventListener('fleet-removed', renderFleets);

  document
    .querySelectorAll<HTMLAnchorElement>('.main-header a')
    .forEach((link) => {
      link.addEventListener('click', (event) => {
        const { metaKey, ctrlKey, shiftKey } = event;
        // Leave opening a new tab or window to the browser.
        if (metaKey || ctrlKey || shiftKey) return;
        event.preventDefault();
        const path = link.getAttribute('href')!;
        // Pages have plain addresses, so home opens empty.
        if (path === '/') {
          openEmptyHome();
        } else if (path !== window.location.pathname) {
          window.history.pushState(null, '', path);
          handleRouteChange();
        }
        window.scrollTo(0, 0);
      });
    });

  onFleetsChanged(syncBattleUrl);
  onFleetsChanged(scheduleAutoSimulate);

  // Without a battle in the URL the app starts empty.
  if (!loadSharedBattle()) {
    renderFleets();
    renderResults();
  }

  handleRouteChange();
  window.addEventListener('popstate', handleLocationChange);
  window.addEventListener('hashchange', handleLocationChange);
}
