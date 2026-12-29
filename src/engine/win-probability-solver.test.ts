import { describe, expect, test } from 'bun:test';
import { Ship, ShipType } from './ship';
import { Fleet } from './fleet';
import { simulateCombat } from './combat-simulator';
import { BattleModel } from './battle-state';
import { DEFAULT_CAPS, WinProbabilitySolver } from './win-probability-solver';
import { buildShips, MATCHUPS } from '../../scripts/matchups';
import { outcomeProbabilities } from './test-helpers';

function seededD6(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1_664_525) + 1_013_904_223) >>> 0;
    return Math.floor((state / 0x1_0000_0000) * 6) + 1;
  };
}

describe('WinProbabilitySolver (policy mode)', () => {
  test('closed-form 1v1 interceptor duel: attacker wins 5/11', () => {
    // Each shot hits on a 6: W = (5/6)(1/6) + (5/6)(5/6)W, so W = 5/11.
    const make = () =>
      new Ship(ShipType.Interceptor, { initiative: 3, cannons: { ion: 1 } });
    const model = new BattleModel([make()], [make()], false, false);

    const attacker = new WinProbabilitySolver(model, {
      perspective: 'A',
      assignments: 'policy',
    }).solve();
    expect(attacker.ok).toBe(true);
    expect(attacker.winProbability).toBeCloseTo(5 / 11, 9);

    const defender = new WinProbabilitySolver(model, {
      perspective: 'D',
      assignments: 'policy',
    }).solve();
    expect(defender.ok).toBe(true);
    expect(defender.winProbability).toBeCloseTo(6 / 11, 9);
  });

  test('healing plasma duel solves its all-miss cycle exactly: 5/11', () => {
    // The only cycle is both missing, which is solved exactly.
    const make = () =>
      new Ship(ShipType.Cruiser, {
        initiative: 2,
        hull: 1,
        heal: 1,
        cannons: { plasma: 1 },
      });
    const solver = new WinProbabilitySolver(
      new BattleModel([make()], [make()], false, false),
      { perspective: 'A', assignments: 'policy' }
    );
    const result = solver.solve();
    expect(result.ok).toBe(true);
    expect(result.sweeps).toBe(1);
    expect(result.winProbability).toBeCloseTo(5 / 11, 12);
    expect(outcomeProbabilities(solver).pAttacker).toBeCloseTo(5 / 11, 12);
  });

  test('a slow healing cycle is solved exactly instead of failing at the sweep cap', () => {
    // The kill chance each round is 100/46656, which would take thousands of
    // sweeps.
    const computers = [4, 4, 3, 0, 0, 0];
    const solver = new WinProbabilitySolver(
      new BattleModel(
        computers.map(
          (c) =>
            new Ship(ShipType.Interceptor, {
              initiative: 3,
              computers: c,
              cannons: { ion: 1 },
            })
        ),
        [new Ship(ShipType.Dreadnought, { initiative: 1, hull: 5, heal: 5 })],
        false,
        false
      ),
      { perspective: 'A', assignments: 'policy' }
    );
    const result = solver.solve();
    expect(result.ok).toBe(true);
    expect(result.sweeps).toBe(1);
    expect(result.winProbability).toBeCloseTo(1, 9);
    const outcome = outcomeProbabilities(solver);
    expect(outcome.ok).toBe(true);
    expect(outcome.pAttacker).toBeCloseTo(1, 9);
    expect(outcome.residual).toBeLessThan(1e-9);
  });

  test('decision ties within the tolerance resolve to the lowest option', () => {
    // Tiny differences are rounding, so the first option wins.
    const make = () =>
      new Ship(ShipType.Interceptor, { initiative: 3, cannons: { ion: 1 } });
    const solver = new WinProbabilitySolver(
      new BattleModel([make()], [make()], false, false),
      { perspective: 'A', assignments: 'minimax' }
    );
    type Choosable = {
      values: Float64Array;
      optionNode: { data: Int32Array };
      chooseOption: (from: number, to: number, role: 'A' | 'D') => number;
    };
    const internal = solver as unknown as Choosable;
    internal.values = Float64Array.of(
      0.5,
      0.5 + 5e-10,
      0.5 + 2e-9,
      0.5 - 5e-10
    );
    internal.optionNode.data = Int32Array.of(
      ...[0, 1, 2, 3],
      ...[1, 0, 3],
      ...[0, 1, 3],
      ...[0, 3, 1],
      ...[3, 0, 1]
    );
    // Attacker maximizes: 2e-9 above the rest is a real preference.
    expect(internal.chooseOption(0, 4, 'A')).toBe(2);
    // Without option 2, options 0 and 1 tie and the first listed wins.
    expect(internal.chooseOption(4, 7, 'A')).toBe(1);
    expect(internal.chooseOption(7, 10, 'A')).toBe(0);
    // Defender minimizes: 3 is within the tolerance of 0, so whichever of the
    // two is listed first wins.
    expect(internal.chooseOption(10, 13, 'D')).toBe(0);
    expect(internal.chooseOption(13, 16, 'D')).toBe(3);
  });

  describe('deadline enforcement', () => {
    const duelModel = () => {
      const make = () =>
        new Ship(ShipType.Interceptor, {
          initiative: 3,
          cannons: { ion: 1 },
        });
      return new BattleModel([make()], [make()], false, false);
    };

    test('a tiny budget aborts graph construction using the injected clock', () => {
      let timestamp = 0;
      const result = new WinProbabilitySolver(duelModel(), {
        perspective: 'A',
        assignments: 'policy',
        caps: { ...DEFAULT_CAPS, maxMillis: 2 },
        now: () => timestamp++,
      }).solve();

      expect(result.ok).toBe(false);
      expect(result.reason).toBe('time budget exceeded');
      expect(result.states).toBe(1);
      expect(timestamp).toBeLessThan(10);
    });

    test('terminal propagation observes the original solve deadline', () => {
      let timestamp = 0;
      const solver = new WinProbabilitySolver(duelModel(), {
        perspective: 'A',
        assignments: 'policy',
        caps: { ...DEFAULT_CAPS, maxMillis: 1 },
        now: () => timestamp,
      });

      expect(solver.solve().ok).toBe(true);
      timestamp = 1;
      const distribution = solver.solveTerminalDistribution();

      expect(distribution.ok).toBe(false);
      expect(distribution.reason).toBe('time budget exceeded');
      expect(distribution.entries).toEqual([]);
    });
  });

  test('solver reports not-ok with a reason when a budget is exceeded', () => {
    const matchup = MATCHUPS.find((m) => m.name.startsWith('HET: fast weak'))!;
    const model = new BattleModel(
      buildShips(matchup.player),
      buildShips(matchup.enemy),
      false,
      false
    );
    const solved = new WinProbabilitySolver(model, {
      perspective: 'A',
      assignments: 'minimax',
      caps: {
        maxStates: 1,
        maxOutcomesPerSlot: 20_000,
        maxSweeps: 10_000,
        convergence: 1e-10,
        maxMillis: Infinity,
      },
    }).solve();
    expect(solved.ok).toBe(false);
    expect(solved.reason).toContain('maxStates');
  });

  describe('exact policy win probability matches simulation', () => {
    const ITERATIONS = 2_500;
    const noHeal = MATCHUPS.filter((m) => m.noHeal);

    for (const [index, matchup] of noHeal.entries()) {
      test(`${matchup.name} (±0.04)`, () => {
        // Player is the attacker (last fleet in MultiBattle ordering).
        const model = new BattleModel(
          buildShips(matchup.player),
          buildShips(matchup.enemy),
          false,
          false
        );
        const solved = new WinProbabilitySolver(model, {
          perspective: 'A',
          assignments: 'policy',
        }).solve();
        expect(solved.ok).toBe(true);

        const rollD6 = seededD6(0x5eed + index);
        const enemyFleet = new Fleet(
          'Enemy',
          buildShips(matchup.enemy, rollD6)
        );
        const playerFleet = new Fleet(
          'Player',
          buildShips(matchup.player, rollD6)
        );
        const sim = simulateCombat([enemyFleet, playerFleet], ITERATIONS);
        const simulated = sim.lastFleetStanding['Player'];

        expect(Math.abs(solved.winProbability - simulated)).toBeLessThan(0.04);
      });
    }
  });
});
