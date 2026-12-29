import type { WinProbabilitySolver } from './win-probability-solver';
import { Ship, ShipConfig, ShipType } from './ship';

export function ship(
  config: ShipConfig = {},
  type: ShipType = ShipType.Interceptor,
  rollD6?: () => number
): Ship {
  return rollD6 ? new Ship(type, config, rollD6) : new Ship(type, config);
}

/** Who wins how often, from every way the battle can end. */
export function outcomeProbabilities(solver: WinProbabilitySolver) {
  const { ok, entries, residual } = solver.solveTerminalDistribution();
  const total = (outcome: string) =>
    entries
      .filter((entry) => entry.outcome === outcome)
      .reduce((sum, entry) => sum + entry.probability, 0);
  return {
    ok,
    residual,
    pAttacker: total('AttackerWins'),
    // A battle that never ends goes to the defender.
    pDefender: total('DefenderWins') + residual,
    pDraw: total('Draw'),
  };
}
