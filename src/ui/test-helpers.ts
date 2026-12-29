import { encodeBattleCode, type CodedFleet } from '@ui/share-code';
import type { ShipConfig, ShipType } from '@calc/ship';
import {
  state,
  updateShipType,
  type ShipTypeConfig,
  type SimulationResults,
} from './state';

const DEFAULT_RESULTS: SimulationResults = {
  victoryProbability: { 'fleet-0': 0.6, 'fleet-1': 0.4 },
  drawProbability: 0,
  expectedSurvivors: {},
  survivorDistribution: [],
  materialLosses: {},
  populationBombardment: { byAttacker: {} },
  reputationDraws: {
    available: false,
    reason: 'no-outcomes',
  },
  methodNote: 'Exact odds, using Optimal targeting.',
};

export function simulationResults(
  overrides: Partial<SimulationResults> = {}
): SimulationResults {
  return { ...DEFAULT_RESULTS, ...overrides };
}

/** Fields a ship with any combat stats, which the app itself never does. */
export function addShipType(
  fleetId: string,
  type: ShipType,
  config: Partial<ShipConfig> = {}
): ShipTypeConfig {
  const fleet = state.fleets.find((candidate) => candidate.id === fleetId)!;
  const ship = { id: `test-${fleetId}-${type}`, type, quantity: 1, config };
  fleet.shipTypes = [
    ...fleet.shipTypes.filter((other) => other.type !== type),
    ship,
  ];
  updateShipType(fleetId, ship.id, { quantity: 1 });
  return ship;
}

/** A link to these fleets as written, without the rules the app applies. */
export function battleLink(...fleets: Partial<CodedFleet>[]): string {
  const code = encodeBattleCode(
    fleets.map((fleet) => ({
      factionId: '',
      antimatterSplitter: false,
      plannerType: 'optimal',
      ships: [],
      ...fleet,
    }))
  );
  return `#5${code}`;
}

/** The ships of a fleet that take part in the battle. */
export function fieldedShips(fleetIndex: number) {
  return state.fleets[fleetIndex].shipTypes.filter((ship) => ship.quantity > 0);
}
