import { describe, expect, test } from 'bun:test';
import { sortShotsForAssignment } from './abstract-damage-planner';
import { Shot, WeaponDamage } from './ship';
import { DICE_VALUES } from 'src/constants';

describe('sortShotsForAssignment', () => {
  test('optimally sorts hits by damage descending', () => {
    const ionHit: Shot = {
      roll: DICE_VALUES.HIT,
      computers: 0,
      damage: WeaponDamage.ion,
    };
    const plasmaHit: Shot = {
      roll: DICE_VALUES.HIT,
      computers: 1,
      damage: WeaponDamage.plasma,
    };
    const solitonHit: Shot = {
      roll: DICE_VALUES.HIT,
      computers: 0,
      damage: WeaponDamage.soliton,
    };
    const antimatterHit: Shot = {
      roll: DICE_VALUES.HIT,
      computers: 0,
      damage: WeaponDamage.antimatter,
    };
    const sortedHits = sortShotsForAssignment([
      ionHit,
      solitonHit,
      plasmaHit,
      antimatterHit,
    ]);
    expect(sortedHits[0]).toBe(antimatterHit);
    expect(sortedHits[1]).toBe(solitonHit);
    expect(sortedHits[2]).toBe(plasmaHit);
    expect(sortedHits[3]).toBe(ionHit);
  });

  test('optimally sorts hits after other damage', () => {
    const ionHit: Shot = {
      roll: DICE_VALUES.HIT,
      computers: 0,
      damage: WeaponDamage.ion,
    };
    const plasmaHit: Shot = {
      roll: DICE_VALUES.HIT - 1,
      computers: 2,
      damage: WeaponDamage.plasma,
    };
    const sortedHits = sortShotsForAssignment([plasmaHit, ionHit]);
    expect(sortedHits[0]).toBe(plasmaHit);
    expect(sortedHits[1]).toBe(ionHit);
  });

  test('sorts hits plus computers in the same bucket', () => {
    const solitonHit: Shot = {
      roll: DICE_VALUES.HIT - 2,
      computers: 3,
      damage: WeaponDamage.soliton,
    };
    const plasmaHitLowRoll: Shot = {
      roll: DICE_VALUES.HIT - 2,
      computers: 2,
      damage: WeaponDamage.plasma,
    };
    const plasmaHitHighRoll: Shot = {
      roll: DICE_VALUES.HIT - 1,
      computers: 2,
      damage: WeaponDamage.plasma,
    };
    const sortedHits = sortShotsForAssignment([
      plasmaHitHighRoll,
      solitonHit,
      plasmaHitLowRoll,
    ]);
    expect(sortedHits[0]).toBe(plasmaHitLowRoll);
    expect(sortedHits[1]).toBe(solitonHit);
    expect(sortedHits[2]).toBe(plasmaHitHighRoll);
  });

  test('handles no shots', () => {
    const sortedShots = sortShotsForAssignment([]);
    expect(sortedShots.length).toBe(0);
  });
});
