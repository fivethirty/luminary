import { ShipType, type ShipConfig } from '@calc/ship';
import {
  MAX_POPULATION_DAMAGE_BUCKET,
  type PopulationBombardmentResult,
} from '@calc/population-bombardment';
import type {
  FleetMaterialLossSummary,
  ReputationDrawDistributionResult,
} from '@ui/battle-impact';
import { type FactionId, MAX_FLEETS } from '@ui/fleet-metadata';
import {
  incompatibleShipsForType,
  isNpcComposition,
  isShipTypeAllowedForFleet,
  reconcileFactionStructure,
  rosterTypes,
  sanitizeFleetComposition,
} from '@ui/fleet-rules';
import { cloneShipConfig } from '@ui/ship-config';
import {
  calculateBlueprint,
  cloneShipBlueprint,
  createStartingBlueprint,
  isBlueprintShipType,
  isBlueprintSlotBlocked,
  normalizeShipBlueprint,
  PART_BY_ID,
  partAllowedInSlot,
  type ShipBlueprint,
  type BlueprintShipType,
} from '@ui/ship-parts';
import {
  getStartingShipConfig,
  SHIP_QUANTITY_LIMITS,
  presetKeysForType,
  type ShipDropdownOption,
} from '@ui/ship-presets';

let nextFleetId = 2;

export interface ShipTypeConfig {
  id: string;
  type: ShipType;
  quantity: number;
  config: Partial<ShipConfig>;
  blueprint?: ShipBlueprint;
}

/** Who a defender fleet belongs to: a player, or the game's own ships. */
type DefenderSide = 'player' | 'npc';

export type PlannerType = 'npc' | 'dps' | 'optimal';

export interface FleetState {
  id: string;
  name: string;
  shipTypes: ShipTypeConfig[];
  factionId?: FactionId;
  antimatterSplitter: boolean;
  // How this (player) fleet plans damage assignment:
  //  - 'dps': remove the most enemy firepower per assignment
  //  - 'optimal': play the exactly-solved optimal assignment (default)
  plannerType: PlannerType;
}

export interface SurvivorDistributionEntry {
  probability: number;
  survivors: Record<string, Record<string, number>>;
}

const DEFAULT_SECTOR_POPULATION = 2;

export interface SimulationResults {
  // All fleet-keyed result maps use FleetState.id. Names are presentation and
  // may change or collide; views resolve IDs to current display labels.
  victoryProbability: Record<string, number>;
  drawProbability: number;
  expectedSurvivors: Record<string, Record<string, number>>;
  survivorDistribution: SurvivorDistributionEntry[];
  materialLosses: Record<string, FleetMaterialLossSummary>;
  populationBombardment: PopulationBombardmentResult;
  reputationDraws: ReputationDrawDistributionResult;
  /** Set when the battle was too complex to solve the way its fleets asked. */
  fallbackNote: string | null;
}

interface State {
  fleets: FleetState[];
  simulationResults: SimulationResults | null;
  sectorPopulation: number;
  detailedOutcomesExpanded: boolean;
}

const DEFAULT_FLEETS: FleetState[] = [
  {
    id: 'fleet-0',
    name: 'Defender',
    shipTypes: [],
    factionId: '',
    antimatterSplitter: false,
    plannerType: 'optimal',
  },
  {
    id: 'fleet-1',
    name: 'Attacker',
    shipTypes: [],
    factionId: '',
    antimatterSplitter: false,
    plannerType: 'optimal',
  },
];

export const state: State = {
  fleets: DEFAULT_FLEETS.map((f) => ({ ...f, shipTypes: [] })),
  simulationResults: null,
  sectorPopulation: DEFAULT_SECTOR_POPULATION,
  detailedOutcomesExpanded: false,
};

// Fleet-change subscribers (e.g. the URL sync in app.ts). Every mutation of
// fleet composition or settings notifies; simulation results do not.
const fleetChangeListeners = new Set<() => void>();

export function onFleetsChanged(listener: () => void): () => void {
  fleetChangeListeners.add(listener);
  return () => fleetChangeListeners.delete(listener);
}

function notifyFleetsChanged() {
  [...fleetChangeListeners].forEach((listener) => listener());
}

export function addFleet(): FleetState {
  if (state.fleets.length >= MAX_FLEETS) {
    throw new Error(`At most ${MAX_FLEETS} fleets are supported`);
  }

  const newFleet: FleetState = {
    id: `fleet-${nextFleetId}`,
    name: '',
    shipTypes: [],
    factionId: '',
    antimatterSplitter: false,
    plannerType: 'optimal',
  };
  nextFleetId++;

  state.fleets.push(newFleet);
  notifyFleetsChanged();
  return newFleet;
}

export function removeFleet(fleetId: string) {
  const index = state.fleets.findIndex((f) => f.id === fleetId);
  if (index > -1) {
    state.fleets.splice(index, 1);
    notifyFleetsChanged();
  }
}

function getFleetById(fleetId: string): FleetState {
  const fleet = state.fleets.find((f) => f.id === fleetId);
  if (!fleet) {
    throw new Error(`Fleet ${fleetId} not found`);
  }
  return fleet;
}

function createShipTypeConfig(
  type: ShipType,
  config: Partial<ShipConfig>,
  quantity: number,
  blueprint?: ShipBlueprint
): ShipTypeConfig {
  return {
    id: `ship-${Date.now()}-${Math.random()}`,
    type,
    quantity,
    config: cloneShipConfig(config),
    ...(blueprint ? { blueprint: cloneShipBlueprint(blueprint) } : {}),
  };
}

/**
 * Applies a UI ship preset as one state transaction. Existing variants swap
 * config in place, and incompatible ships are replaced.
 */
export function addOrSwapShipPreset(
  fleetId: string,
  preset: ShipDropdownOption
): ShipTypeConfig | null {
  const fleet = getFleetById(fleetId);
  const fleetIndex = state.fleets.indexOf(fleet);
  const variant = getStartingShipConfig(preset);
  if (
    !isShipTypeAllowedForFleet(variant.type, fleetIndex === 0, fleet.factionId)
  ) {
    return null;
  }

  const existing = fleet.shipTypes.find((ship) => ship.type === variant.type);
  if (existing) {
    existing.config = cloneShipConfig(variant.config);
    delete existing.blueprint;
    if (isBlueprintShipType(existing.type)) {
      existing.blueprint = createStartingBlueprint(
        existing.type,
        fleet.factionId
      );
      existing.config = calculateBlueprint(
        existing.type,
        existing.blueprint,
        fleet.factionId
      ).config;
    }

    notifyFleetsChanged();
    return existing;
  }

  removeIncompatibleShipTypes(fleet, variant.type);

  let blueprint: ShipBlueprint | undefined;
  let config = variant.config;
  if (isBlueprintShipType(variant.type)) {
    blueprint = createStartingBlueprint(variant.type, fleet.factionId);
    config = calculateBlueprint(
      variant.type,
      blueprint,
      fleet.factionId
    ).config;
  }
  const newShip = createShipTypeConfig(variant.type, config, 1, blueprint);
  fleet.shipTypes.push(newShip);

  notifyFleetsChanged();
  return newShip;
}

interface ShipTypeUpdates {
  quantity?: number;
}

export function updateShipType(
  fleetId: string,
  shipId: string,
  updates: ShipTypeUpdates
) {
  const fleet = getFleetById(fleetId);
  const ship = fleet.shipTypes.find((s) => s.id === shipId);
  if (ship) {
    if (updates.quantity !== undefined) {
      ship.quantity = clampShipQuantity(ship.type, updates.quantity);
    }
    notifyFleetsChanged();
  }
}

function clampShipQuantity(type: ShipType, quantity: number): number {
  const integer = Number.isFinite(quantity) ? Math.trunc(quantity) : 0;
  return Math.max(0, Math.min(integer, SHIP_QUANTITY_LIMITS[type]));
}

function removeIncompatibleShipTypes(fleet: FleetState, addedType: ShipType) {
  const incompatible = incompatibleShipsForType(fleet.shipTypes, addedType);
  if (incompatible.length === 0) return;

  const removedIds = new Set(incompatible.map((ship) => ship.id));
  fleet.shipTypes = fleet.shipTypes.filter((ship) => !removedIds.has(ship.id));
}

export function replaceBlueprintPart(
  fleetId: string,
  shipId: string,
  slot: number,
  partId: string | null
): boolean {
  const fleet = getFleetById(fleetId);
  const ship = fleet.shipTypes.find((candidate) => candidate.id === shipId);
  if (!ship?.blueprint || !isBlueprintShipType(ship.type)) return false;
  if (slot < 0 || slot >= ship.blueprint.slots.length) return false;
  if (isBlueprintSlotBlocked(ship.type, slot, fleet.factionId)) return false;
  if (
    partId === null &&
    createStartingBlueprint(ship.type, fleet.factionId).slots[slot] !== null
  ) {
    return false;
  }
  if (partId !== null) {
    const entry = PART_BY_ID.get(partId);
    if (!entry || !partAllowedInSlot(ship.type, entry)) return false;
  }

  ship.blueprint.slots[slot] = partId;
  ship.config = calculateBlueprint(
    ship.type,
    ship.blueprint,
    fleet.factionId
  ).config;
  notifyFleetsChanged();
  return true;
}

export function setBlueprintMuonSource(
  fleetId: string,
  shipId: string,
  enabled: boolean
): boolean {
  const fleet = getFleetById(fleetId);
  const ship = fleet.shipTypes.find((candidate) => candidate.id === shipId);
  if (!ship?.blueprint || !isBlueprintShipType(ship.type)) return false;
  if (ship.blueprint.muonSource === enabled) return true;
  ship.blueprint.muonSource = enabled;
  ship.config = calculateBlueprint(
    ship.type,
    ship.blueprint,
    fleet.factionId
  ).config;
  notifyFleetsChanged();
  return true;
}

export function resetFleets() {
  state.fleets = DEFAULT_FLEETS.map((f) => ({ ...f, shipTypes: [] }));
  state.sectorPopulation = DEFAULT_SECTOR_POPULATION;
  state.detailedOutcomesExpanded = false;
  nextFleetId = 2;
  notifyFleetsChanged();
}

// Incoming fleets are expected to use sequential `fleet-<n>` ids from 0.
export function replaceFleets(fleets: FleetState[]) {
  state.fleets = normalizeFleetMetadata(fleets.slice(0, MAX_FLEETS));
  enforceFleetRoleRestrictions(state.fleets);
  state.fleets.forEach((fleet) => {
    if (fleet.factionId || fleet.shipTypes.length > 0) fillRoster(fleet);
  });
  nextFleetId = state.fleets.length;
  notifyFleetsChanged();
}

export function setSimulationResults(results: SimulationResults | null) {
  state.simulationResults = results;
}

export function setSectorPopulation(population: number) {
  if (
    !Number.isInteger(population) ||
    population < 1 ||
    population > MAX_POPULATION_DAMAGE_BUCKET
  ) {
    throw new Error(`Invalid sector population: ${population}`);
  }
  state.sectorPopulation = population;
}

export function setDetailedOutcomesExpanded(expanded: boolean) {
  state.detailedOutcomesExpanded = expanded;
}

export function toggleAntimatterSplitter(fleetId: string) {
  const fleet = getFleetById(fleetId);
  // NPC blueprints never research technologies, so the flag is not a setting
  // of an NPC fleet: the card hides it, the URL codec drops it and the engine
  // ignores it. State keeps the player's choice so it survives swapping the
  // defender to an NPC layout and back.
  if (isNpcFleet(fleet)) return;
  fleet.antimatterSplitter = !fleet.antimatterSplitter;
  notifyFleetsChanged();
}

export function setFleetPlannerType(fleetId: string, plannerType: PlannerType) {
  const fleet = getFleetById(fleetId);
  fleet.plannerType = plannerType;
  notifyFleetsChanged();
}

export function setFleetFaction(fleetId: string, factionId: FactionId) {
  const fleet = getFleetById(fleetId);
  const previousFactionId = fleet.factionId;
  for (const ship of fleet.shipTypes) {
    if (ship.blueprint && isBlueprintShipType(ship.type)) {
      const previousDefault = createStartingBlueprint(
        ship.type,
        previousFactionId
      );
      if (shipBlueprintsEqual(ship.blueprint, previousDefault)) {
        ship.blueprint = createStartingBlueprint(ship.type, factionId);
      }
      ship.config = calculateBlueprint(
        ship.type,
        ship.blueprint,
        factionId
      ).config;
    }
  }
  fleet.factionId = factionId;
  fleet.shipTypes = reconcileFactionStructure(fleet.shipTypes, factionId);
  reconcileFleetBlueprints(fleet);
  removeFactionInvalidShipTypes(fleet);
  if (factionId) fillRoster(fleet);
  notifyFleetsChanged();
}

export function shipBlueprintsEqual(
  a: ShipBlueprint,
  b: ShipBlueprint
): boolean {
  return (
    a.muonSource === b.muonSource &&
    a.slots.length === b.slots.length &&
    a.slots.every((partId, index) => partId === b.slots[index])
  );
}

// Every player ship owns a blueprint, and its combat stats derive from it.
function reconcileFleetBlueprints(fleet: FleetState) {
  for (const ship of fleet.shipTypes) {
    if (!isBlueprintShipType(ship.type)) continue;
    const normalized = normalizeShipBlueprint(
      ship.type,
      ship.blueprint,
      fleet.factionId
    );
    ship.blueprint =
      normalized ?? createStartingBlueprint(ship.type, fleet.factionId);
    ship.config = calculateBlueprint(
      ship.type,
      ship.blueprint,
      fleet.factionId
    ).config;
  }
}

function removeFactionInvalidShipTypes(fleet: FleetState) {
  const isDefender = state.fleets.indexOf(fleet) === 0;
  const invalid = fleet.shipTypes.filter(
    (ship) => !isShipTypeAllowedForFleet(ship.type, isDefender, fleet.factionId)
  );
  if (invalid.length === 0) return;

  const invalidIds = new Set(invalid.map((ship) => ship.id));
  fleet.shipTypes = fleet.shipTypes.filter((ship) => !invalidIds.has(ship.id));
}

function enforceFleetRoleRestrictions(fleets: FleetState[]) {
  fleets.forEach((fleet, index) => {
    fleet.shipTypes = reconcileFactionStructure(
      fleet.shipTypes,
      fleet.factionId
    );
    fleet.shipTypes = sanitizeFleetComposition(
      fleet.shipTypes,
      index === 0,
      fleet.factionId
    );
    reconcileFleetBlueprints(fleet);
  });
}

function normalizeFleetMetadata(fleets: FleetState[]): FleetState[] {
  return fleets.map((fleet) => {
    const factionId = fleet.factionId ?? '';
    return {
      ...fleet,
      shipTypes: fleet.shipTypes.map((ship) => {
        const blueprint = isBlueprintShipType(ship.type)
          ? normalizeShipBlueprint(ship.type, ship.blueprint, factionId)
          : undefined;
        const normalizedShip: ShipTypeConfig = {
          ...ship,
          quantity: clampShipQuantity(ship.type, ship.quantity),
          config: blueprint
            ? calculateBlueprint(
                ship.type as BlueprintShipType,
                blueprint,
                factionId
              ).config
            : cloneShipConfig(ship.config),
        };
        if (blueprint) normalizedShip.blueprint = blueprint;
        else delete normalizedShip.blueprint;
        return normalizedShip;
      }),
      factionId,
    };
  });
}

export function isNpcFleet(fleet: FleetState): boolean {
  return isNpcComposition(fleet.shipTypes);
}

/** Switches the defender's side. The other side's ships cannot stay. */
export function setDefenderSide(fleetId: string, side: DefenderSide) {
  const fleet = getFleetById(fleetId);
  if (state.fleets[0] !== fleet || isNpcFleet(fleet) === (side === 'npc')) {
    return;
  }

  fleet.shipTypes = [];
  // A player's ships depend on the faction, which is chosen next.
  if (side === 'npc') fillRoster(fleet, side);
  notifyFleetsChanged();
}

// Every ship a fleet can field is always listed, in one order, and a quantity
// of 0 leaves it out of the battle.
function fillRoster(
  fleet: FleetState,
  side: DefenderSide = isNpcFleet(fleet) ? 'npc' : 'player'
) {
  const isDefender = state.fleets.indexOf(fleet) === 0;
  fleet.shipTypes = rosterTypes(side, isDefender, fleet.factionId).map(
    (type) => {
      const existing = fleet.shipTypes.find((ship) => ship.type === type);
      if (existing) return existing;
      const [preset] = presetKeysForType(type);
      return createShipTypeConfig(
        type,
        getStartingShipConfig(preset).config,
        0
      );
    }
  );
  reconcileFleetBlueprints(fleet);
}
