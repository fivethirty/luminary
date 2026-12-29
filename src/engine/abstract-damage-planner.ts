import { DICE_VALUES } from 'src/constants';
import { Ship, Shot } from './ship';
import { Phase } from './battle';

export type DamageScorer = (
  shipIndex: number,
  hp: number,
  damage: number
) => number;

// Least flexible shots first, with identical shots together.
export function sortShotsForAssignment(shots: Shot[]): Shot[] {
  return shots.slice().sort((a, b) => {
    if (a.roll === DICE_VALUES.HIT) {
      if (b.roll === DICE_VALUES.HIT) {
        return b.damage - a.damage;
      }
      return 1; // HITs should come last
    }
    if (b.roll === DICE_VALUES.HIT) {
      return -1; // HITs should come last
    }
    if (a.roll + a.computers !== b.roll + b.computers) {
      return a.roll + a.computers - b.roll - b.computers; // Sort by rolls ascending
    }
    return b.damage - a.damage; // If rolls are equal, sort by damage descending
  });
}

export abstract class AbstractDamagePlanner {
  abstract readonly overkillPenalty: number;

  abstract damageScorer(
    sortedShips: Ship[],
    upcomingPhases: Phase[],
    targetShield?: number
  ): DamageScorer;

  abstract optimallySortShips(
    ships: Ship[],
    upcomingPhases: Phase[],
    targetShield?: number
  ): Ship[];
}
