import { DICE_VALUES } from 'src/constants';
import { Fleet } from './fleet';
import { RiftShot, Ship, ShipType, Shot } from './ship';
import {
  battleSchedule,
  terminalFromStalemate,
  terminalFromSurvival,
  type Terminal,
} from './battle-rules';

// Rule changes here must also be made in the exact model, battle-state.ts.
// Rules both can share belong in battle-rules.ts.
const MAX_ROUNDS: number = 100;
export const BattleOutcome = {
  Attacker: 'attacker',
  Defender: 'defender',
  Draw: 'draw',
} as const;

export type Phase = {
  ships: Ship[];
  initiative: number;
  // The ship type activating in this phase. Battles build one phase per
  // (initiative, ship type); undefined (planner probes) means every type.
  shipType?: ShipType;
  shootingFleet: Fleet;
  targetFleet: Fleet;
  missilePhase?: boolean;
};

export type BattleOutcome = (typeof BattleOutcome)[keyof typeof BattleOutcome];

export interface BattleResult {
  outcome: BattleOutcome;
  victors: Ship[];
}

export class Battle {
  constructor(
    private attacker: Fleet,
    private defender: Fleet
  ) {}

  fight(): BattleResult {
    return this.resumeFight(this.getAllPhases());
  }

  // Runs a battle forward from an arbitrary point in its phase queue. `fight`
  // starts from a freshly built queue. Because missile phases live only in the
  // queue (a ship never records that it has fired), resuming from a queue that
  // omits the already-fired missile phases is what prevents missiles firing
  // twice.
  resumeFight(phases: Phase[]): BattleResult {
    while (phases[0]?.missilePhase) {
      const result = this.resolveMissilePhase(phases.shift()!, phases);
      if (result) return result;
    }

    let rounds = 0;
    while (rounds < MAX_ROUNDS) {
      rounds++;

      // An Engagement Round activates every queued phase once before the
      // end-of-round heal and stalemate check, so iterate over the queue
      // length at the start of the round: a phase dropped mid-round (its ship
      // type destroyed) must not push the last phases into the next round.
      const phaseCount = phases.length;
      for (let i = 0; i < phaseCount; i++) {
        const phase = phases.shift()!;
        if (phase.ships.filter((ship) => ship.isAlive()).length > 0) {
          phases.push(phase);
        }
        const cannonResult = this.resolveCannonPhase(phase, phases);
        if (cannonResult) {
          this.attacker.heal();
          this.defender.heal();
          return cannonResult;
        }
      }

      this.attacker.heal();
      this.defender.heal();

      const stalemate = terminalFromStalemate(
        this.attacker.hasCannons(),
        this.defender.hasCannons()
      );
      if (stalemate) return this.toResult(stalemate);
    }

    return this.toResult('DefenderWins');
  }

  private getAllPhases(): Phase[] {
    return battleSchedule(
      this.attacker.getLivingShips(),
      this.defender.getLivingShips()
    ).map(({ role, initiative, shipType, missile }) => {
      const [shootingFleet, targetFleet] =
        role === 'A'
          ? [this.attacker, this.defender]
          : [this.defender, this.attacker];
      const ships = shootingFleet.getLivingShipsAtInitiative(
        initiative,
        shipType
      );
      return {
        ships: missile ? ships.filter((ship) => ship.hasMissiles()) : ships,
        initiative,
        shipType,
        shootingFleet,
        targetFleet,
        missilePhase: missile,
      };
    });
  }

  private resolveMissilePhase(
    { shootingFleet, initiative, shipType, targetFleet }: Phase,
    upcomingPhases: Phase[]
  ): BattleResult | null {
    const shooterMissiles = shootingFleet.shootMissilesForInitiative(
      initiative,
      targetFleet.getMinShield(),
      shipType
    );
    shootingFleet.assignDamage(
      shooterMissiles,
      targetFleet.getLivingShips(),
      upcomingPhases
    );
    if (!targetFleet.isAlive()) {
      return {
        outcome:
          shootingFleet === this.attacker
            ? BattleOutcome.Attacker
            : BattleOutcome.Defender,
        victors: shootingFleet.getLivingShips(),
      };
    }

    return null;
  }

  private resolveCannonPhase(
    { shootingFleet, targetFleet, initiative, shipType }: Phase,
    upcomingPhases: Phase[]
  ): BattleResult | null {
    const battleResult = this.resolveFleetCannonFire(
      shootingFleet,
      targetFleet,
      initiative,
      shipType,
      upcomingPhases
    );
    if (battleResult) return battleResult;
    return null;
  }

  private resolveFleetCannonFire(
    firingFleet: Fleet,
    targetFleet: Fleet,
    initiative: number,
    shipType: ShipType | undefined,
    upcomingPhases: Phase[]
  ): BattleResult | null {
    const cannons = firingFleet.shootCannonsForInitiative(
      initiative,
      targetFleet.getMinShield(),
      shipType
    );
    const rifts = firingFleet.shootRiftCannonsForInitiative(
      initiative,
      shipType
    );
    const riftTargetShots = this.convertRiftShotsToShots(rifts, 'targetDamage');
    const riftSelfShots = this.convertRiftShotsToShots(rifts, 'selfDamage');
    // Assigning self damage to the firing fleet's rift ships in case it shifts the damage assignment logic
    firingFleet.assignRiftSelfDamage(riftSelfShots);
    firingFleet.assignDamage(
      [...cannons, ...riftTargetShots],
      targetFleet.getLivingShips(),
      upcomingPhases
    );
    return this.checkBattleOutcome();
  }

  private convertRiftShotsToShots(
    rifts: RiftShot[],
    field: 'targetDamage' | 'selfDamage'
  ): Shot[] {
    return rifts
      .filter((rift) => rift[field] > 0)
      .map((rift) => ({
        damage: rift[field],
        computers: 0,
        roll: DICE_VALUES.HIT,
      }));
  }

  private checkBattleOutcome(): BattleResult | null {
    const terminal = terminalFromSurvival(
      this.attacker.isAlive(),
      this.defender.isAlive()
    );
    return terminal && this.toResult(terminal);
  }

  private toResult(terminal: Terminal): BattleResult {
    switch (terminal) {
      case 'Draw':
        return { outcome: BattleOutcome.Draw, victors: [] };
      case 'DefenderWins':
        return {
          outcome: BattleOutcome.Defender,
          victors: this.defender.getLivingShips(),
        };
      case 'AttackerWins':
        return {
          outcome: BattleOutcome.Attacker,
          victors: this.attacker.getLivingShips(),
        };
    }
  }
}
