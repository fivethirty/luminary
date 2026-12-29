import { describe, expect, test } from 'bun:test';
import { DamageType } from 'src/constants';
import type { CombatOutcomeSummary } from './combat-result';
import { runCombat } from './combat-runner';
import { Fleet } from './fleet';
import { Ship, ShipType } from './ship';

const { OPTIMAL, DPS, NPC } = DamageType;

const summary = (defenderWins: number): CombatOutcomeSummary => ({
  lastFleetStanding: { defender: defenderWins, attacker: 1 - defenderWins },
  drawPercentage: 0,
  expectedSurvivors: {},
  survivorDistribution: [],
});

// Runs a battle between fleets with this targeting on a fake clock. Each exact
// solve takes the next of `solves`, and fails if it was given less time.
function run(targeting: DamageType[], solves: number[]) {
  let clock = 0;
  const attempts: { targeting: DamageType[]; maxMillis: number }[] = [];
  const simulations: {
    targeting: DamageType[];
    iterations: number;
    deadline?: number;
  }[] = [];
  const targetingOf = (fleets: Fleet[]) =>
    fleets.map((fleet) => fleet.getDamageType());
  const result = runCombat(
    targeting.map(
      (type, index) =>
        new Fleet(`${index}`, [new Ship(ShipType.Interceptor)], false, type)
    ),
    {
      now: () => clock,
      computeExact: (
        fleets,
        { maxMillis } = { maxMillis: Infinity } as never
      ) => {
        const needed = solves[attempts.length];
        attempts.push({ targeting: targetingOf(fleets), maxMillis });
        clock += Math.min(needed, maxMillis);
        return needed <= maxMillis
          ? {
              ok: true,
              summary: summary(attempts.length / 10),
              engagementSolves: 1,
            }
          : { ok: false, reason: 'time budget exceeded' };
      },
      simulate: (fleets, iterations, options) => {
        simulations.push({
          targeting: targetingOf(fleets),
          iterations,
          deadline: options?.deadline,
        });
        clock += 1_000;
        return { ...summary(0.5), iterations };
      },
    }
  );
  return { result, attempts, simulations };
}

describe('runCombat', () => {
  test('solves with Max DPS first, then with Optimal in the time left', () => {
    const { result, attempts } = run([OPTIMAL, OPTIMAL], [100, 200]);
    expect(attempts).toEqual([
      { targeting: [DPS, DPS], maxMillis: 600 },
      { targeting: [OPTIMAL, OPTIMAL], maxMillis: 500 },
    ]);
    expect(result).toEqual({
      ...summary(0.2),
      tier: 'exact-optimal',
      timeTaken: 300,
    });
  });

  test('keeps the Max DPS odds when Optimal runs out of time', () => {
    const { result, simulations } = run([OPTIMAL, OPTIMAL], [100, 9_999]);
    expect(result).toEqual({
      ...summary(0.1),
      tier: 'exact-dps',
      timeTaken: 600,
    });
    expect(simulations).toEqual([]);
  });

  test('does not start Optimal with no time left', () => {
    const { result, attempts } = run([OPTIMAL, OPTIMAL], [600]);
    expect(attempts).toHaveLength(1);
    expect(result.tier).toBe('exact-dps');
  });

  test('solves once when no fleet asked for Optimal', () => {
    const { result, attempts } = run([DPS, NPC], [100]);
    expect(attempts.map((attempt) => attempt.targeting)).toEqual([[DPS, NPC]]);
    expect(result.tier).toBe('exact-dps');
  });

  test('simulates when Max DPS cannot be solved, keeping NPC targeting', () => {
    const { result, attempts, simulations } = run([OPTIMAL, NPC], [9_999]);
    expect(attempts).toHaveLength(1);
    expect(simulations).toEqual([
      { targeting: [DPS, NPC], iterations: 5_000, deadline: 5_000 },
    ]);
    expect(result).toEqual({
      ...summary(0.5),
      tier: 'monte-carlo-dps',
      iterations: 5_000,
      timeTaken: 1_600,
    });
  });
});
