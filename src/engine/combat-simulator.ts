import {
  type CombatOutcomeSummary,
  livingShipCounts,
  OutcomeTally,
} from './combat-result';
import { Fleet } from './fleet';
import { MultiBattle } from './multi-battle';

type CombatSimulationResult = CombatOutcomeSummary & {
  iterations: number;
};

type CombatSimulationOptions = {
  // A timestamp on the same clock as `now`. Past it, the simulator returns the
  // battles it has finished so far.
  deadline?: number;
  now?: () => number;
};

export function simulateCombat(
  fleets: Fleet[],
  iterations: number,
  { deadline = Infinity, now = Date.now }: CombatSimulationOptions = {}
): CombatSimulationResult {
  const tally = new OutcomeTally(fleets.map((fleet) => fleet.name));
  let completed = 0;
  // Always finish one, so there is something to report.
  do {
    fleets.forEach((fleet) => fleet.reset());
    const battle = new MultiBattle(fleets);
    battle.run();
    tally.add(
      {
        lastFleetStanding: battle.getRemainingFleets().at(0)?.name ?? null,
        survivors: Object.fromEntries(
          fleets.map((fleet) => [
            fleet.name,
            livingShipCounts(fleet.getRoster()),
          ])
        ),
        destroyedShipsCreditedToFleet:
          battle.getDestroyedShipsCreditedToFleet(),
        retreatedFromOnlyBattle: battle.getRetreatedFromOnlyBattle().sort(),
      },
      1
    );
    completed++;
  } while (completed < iterations && now() < deadline);
  return { ...tally.summary(completed), iterations: completed };
}
