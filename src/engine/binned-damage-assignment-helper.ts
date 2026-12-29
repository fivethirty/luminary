import { DamageType } from 'src/constants';
import { AbstractDamagePlanner, DamageScorer } from './abstract-damage-planner';
import { Phase } from './battle';
import { DpsRemovalDamagePlanner } from './dps-removal-damage-planner';
import { NpcDamagePlanner } from './npc-damage-planner';
import { Ship, Shot } from './ship';

export type HeuristicDamageType = DamageType.NPC | DamageType.DPS;

// Shots that deal the same damage and hit the same ships are interchangeable.
type ShotPile = {
  damage: number;
  hits: boolean[];
  count: number;
  // Shots left in every pile are packed into one number, the "state". This is
  // what one shot of this pile adds to it.
  stride: number;
  // How many of this pile's shots each state has left.
  left: Uint16Array;
};

// One way to hit a ship: how many shots to use from each pile.
type Volley = {
  used: { left: Uint16Array; count: number }[];
  stateDelta: number;
  damage: number;
  score: number;
};

const NONE = new Uint16Array(0);

export class BinnedDamageAssignmentHelper {
  private readonly npcDamagePlanner: AbstractDamagePlanner =
    new NpcDamagePlanner();
  private readonly dpsDamagePlanner: AbstractDamagePlanner =
    new DpsRemovalDamagePlanner();

  // Simulated battles repeat the same few thousand decisions, so each answer is
  // kept: the damage to each target, by everything the planners read.
  private readonly known = new Map<string, number[]>();

  assignDamage(
    shots: Shot[],
    targetShips: Ship[],
    damageType: HeuristicDamageType,
    upcomingPhases: Phase[] = [],
    targetShield?: number
  ) {
    if (shots.length === 0) return;
    let key = `${damageType}:${targetShield}`;
    for (const { damage, roll, computers } of shots) {
      key += `|${damage}${roll}${computers}`;
    }
    for (const ship of targetShips) {
      key += `,${ship.configKey()}@${ship.remainingHP()}`;
      for (const phase of upcomingPhases) {
        if (!phase.missilePhase) break;
        if (phase.ships.includes(ship)) key += '!';
      }
    }
    let damage = this.known.get(key);
    if (!damage) {
      [damage] = this.planVolleys(
        [shots],
        targetShips,
        damageType,
        upcomingPhases,
        targetShield
      );
      this.known.set(key, damage);
    }
    targetShips.forEach((ship, i) => ship.takeDamage(damage[i]));
  }

  // The damage each volley deals to each target. The volleys are different
  // results of the same dice, so one table answers all of them.
  //
  // Finds the highest-scoring way to split the shots. A ship's score does not
  // depend on the damage to other ships, so it works through one ship at a time
  // and only has to remember which shots are left.
  planVolleys(
    shotLists: Shot[][],
    targetShips: Ship[],
    damageType: HeuristicDamageType,
    upcomingPhases: Phase[],
    targetShield?: number
  ): number[][] {
    const planner =
      damageType === DamageType.DPS
        ? this.dpsDamagePlanner
        : this.npcDamagePlanner;
    const ships = planner.optimallySortShips(
      targetShips,
      upcomingPhases,
      targetShield
    );
    const { piles, starts } = pileShots(shotLists, ships);

    const scoreDamage = planner.damageScorer(
      ships,
      upcomingPhases,
      targetShield
    );
    const volleys: Volley[][] = [];
    ships.forEach((ship, index) => {
      const previous = ships[index - 1];
      // Identical ships are sorted together and can be hit in the same ways.
      const same =
        previous?.configKey() === ship.configKey() &&
        previous.remainingHP() === ship.remainingHP();
      volleys.push(
        same
          ? volleys[index - 1]
          : possibleVolleys(piles, index, ship.remainingHP(), scoreDamage)
      );
    });
    const allShots = piles.reduce(
      (state, { count, stride }) => state + count * stride,
      0
    );

    // best[i][state]: the best score from ship i onward with those shots left.
    // Shots left after the last ship are overkill on one of the kills.
    const best: Float64Array[] = new Array(ships.length + 1);
    best[ships.length] = Float64Array.from(
      { length: allShots + 1 },
      (_, state) => -planner.overkillPenalty * damageLeft(piles, state)
    );
    for (let i = ships.length - 1; i >= 0; i--) {
      const next = best[i + 1];
      const current = new Float64Array(allShots + 1).fill(-Infinity);
      for (const volley of volleys[i]) {
        for (let state = volley.stateDelta; state <= allShots; state++) {
          if (!hasShots(volley, state)) continue;
          const score = volley.score + next[state - volley.stateDelta];
          if (score > current[state]) current[state] = score;
        }
      }
      best[i] = current;
    }

    const positions = ships.map((ship) => targetShips.indexOf(ship));
    return starts.map((start) => {
      const damage = new Array<number>(ships.length);
      let state = start;
      ships.forEach((ship, i) => {
        const volley = volleys[i].find(
          (option) =>
            hasShots(option, state) &&
            option.score + best[i + 1][state - option.stateDelta] ===
              best[i][state]
        )!;
        damage[positions[i]] = Math.min(volley.damage, ship.remainingHP());
        state -= volley.stateDelta;
      });
      return damage;
    });
  }
}

// Sorted by what the shots can do rather than by roll, so both engines, which
// may roll differently for the same hits, break ties the same way. Each pile is
// as big as any volley needs, and `starts` is the state each volley starts from.
function pileShots(shotLists: Shot[][], ships: Ship[]) {
  const piles = new Map<string, ShotPile>();
  const pileOf = (shot: Shot): ShotPile | null => {
    const hits = ships.map((ship) => ship.shotHits(shot));
    if (!hits.includes(true)) return null;
    const key = `${shot.damage}:${hits.map(Number).join('')}`;
    const pile = piles.get(key) ?? {
      damage: shot.damage,
      hits,
      count: 0,
      stride: 0,
      left: NONE,
    };
    piles.set(key, pile);
    return pile;
  };
  const known = new Map<number, ShotPile | null>();
  const counts = shotLists.map((shots) => {
    const count = new Map<ShotPile, number>();
    for (const shot of shots) {
      const key = (shot.computers * 10 + shot.roll) * 10 + shot.damage;
      let pile = known.get(key);
      if (pile === undefined) known.set(key, (pile = pileOf(shot)));
      if (pile) count.set(pile, (count.get(pile) ?? 0) + 1);
    }
    for (const [pile, n] of count) pile.count = Math.max(pile.count, n);
    return count;
  });
  const reach = ({ hits }: ShotPile) => hits.filter(Boolean).length;
  const sorted = Array.from(piles.values()).sort(
    (a, b) => reach(a) - reach(b) || b.damage - a.damage
  );
  let states = 1;
  for (const pile of sorted) {
    pile.stride = states;
    states *= pile.count + 1;
  }
  for (const pile of sorted) {
    pile.left = Uint16Array.from(
      { length: states },
      (_, state) => Math.floor(state / pile.stride) % (pile.count + 1)
    );
  }
  const starts = counts.map((count) =>
    Array.from(count).reduce((state, [pile, n]) => state + n * pile.stride, 0)
  );
  return { piles: sorted, starts };
}

// Every useful way to hit one ship, including not at all. A kill never uses a
// shot it could do without.
function possibleVolleys(
  piles: ShotPile[],
  shipIndex: number,
  hp: number,
  scoreDamage: DamageScorer
): Volley[] {
  const volleys: Volley[] = [];
  const add = (
    pileIndex: number,
    used: Volley['used'],
    stateDelta: number,
    damage: number,
    smallestShot: number
  ) => {
    if (pileIndex === piles.length) {
      if (damage - smallestShot >= hp) return;
      const score = damage === 0 ? 0 : scoreDamage(shipIndex, hp, damage);
      volleys.push({ used, stateDelta, damage, score });
      return;
    }
    const { count, damage: shotDamage, hits, stride, left } = piles[pileIndex];
    const useful = Math.ceil((hp - damage) / shotDamage);
    const most = hits[shipIndex] ? Math.min(count, Math.max(0, useful)) : 0;
    for (let n = most; n > 0; n--) {
      add(
        pileIndex + 1,
        [...used, { left, count: n }],
        stateDelta + n * stride,
        damage + n * shotDamage,
        Math.min(smallestShot, shotDamage)
      );
    }
    add(pileIndex + 1, used, stateDelta, damage, smallestShot);
  };
  add(0, [], 0, 0, Infinity);
  return volleys;
}

function hasShots({ used }: Volley, state: number): boolean {
  for (let i = 0; i < used.length; i++) {
    if (used[i].left[state] < used[i].count) return false;
  }
  return true;
}

function damageLeft(piles: ShotPile[], state: number): number {
  return piles.reduce(
    (total, { damage, left }) => total + damage * left[state],
    0
  );
}
