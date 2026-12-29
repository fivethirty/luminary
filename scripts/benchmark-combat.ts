/**
 * Times battles from quick to too complex to solve, to compare before and after
 * a change to the solver. Prints a line of JSON for each. Run with:
 *
 *   bun run benchmark:combat [runs]
 */
import { runCombat } from '../src/engine/combat-runner';
import { Fleet } from '../src/engine/fleet';
import { Ship, type ShipConfig, ShipType } from '../src/engine/ship';
import { DamageType } from '../src/constants';

type ShipGroup = [count: number, type: ShipType, config: ShipConfig];
type FleetShips = ShipGroup[];

const interceptors = (count: number, config: ShipConfig = {}): ShipGroup => [
  count,
  ShipType.Interceptor,
  { initiative: 3, cannons: { ion: 1 }, ...config },
];
const cruisers = (count: number, config: ShipConfig = {}): ShipGroup => [
  count,
  ShipType.Cruiser,
  { initiative: 2, hull: 1, cannons: { ion: 1 }, ...config },
];
const dreadnoughts = (count: number): ShipGroup => [
  count,
  ShipType.Dreadnought,
  { initiative: 1, hull: 2, cannons: { plasma: 1 } },
];

const mirror = (...ships: FleetShips): FleetShips[] => [ships, ships];
const atInitiatives = (...initiatives: number[]): FleetShips[] =>
  initiatives.map((initiative) => [interceptors(1, { initiative })]);
const differentWeapons: FleetShips[] = [
  { ion: 1 },
  { plasma: 1 },
  { soliton: 1 },
  { antimatter: 1 },
].map((cannons) => [interceptors(1, { cannons })]);
const everyShip: FleetShips = [
  interceptors(8),
  cruisers(4),
  dreadnoughts(2),
  [4, ShipType.Starbase, { initiative: 4, hull: 2, cannons: { ion: 1 } }],
];

// Fleets are listed defender first.
const battles: Record<string, FleetShips[]> = {
  'interceptor + cruiser mirror': mirror(interceptors(1), cruisers(1)),
  '10 interceptors mirror': mirror(interceptors(10)),
  '3 interceptors + cruiser mirror': mirror(interceptors(3), cruisers(1)),
  '4 identical fleets': atInitiatives(3, 3, 3, 3),
  '3 identical mixed fleets': Array.from({ length: 3 }, () => [
    interceptors(2),
    cruisers(1),
  ]),
  '4 fleets at initiative 5, 4, 3, 3': atInitiatives(5, 4, 3, 3),
  '4 fleets at initiative 1, 2, 3, 3': atInitiatives(1, 2, 3, 3),
  'interceptors vs missile cruiser': [
    [interceptors(3)],
    [cruisers(1, { computers: 2, missiles: { plasma: 2 } })],
  ],
  'healing plasma cruiser mirror': mirror(
    cruisers(1, { heal: 1, cannons: { plasma: 1 } })
  ),
  'every cannon mirror': mirror(
    interceptors(1, {
      cannons: { ion: 1, plasma: 1, soliton: 1, antimatter: 1 },
    })
  ),
  '4 fleets with different weapons': differentWeapons,
  '4 fleets with different weapons, Max DPS': differentWeapons,
  'interceptor, cruiser, interceptor, cruiser': [
    [interceptors(1)],
    [cruisers(1)],
    [interceptors(1)],
    [cruisers(1)],
  ],
  '8 interceptors + 4 cruisers mirror': mirror(interceptors(8), cruisers(4)),
  '8 interceptors + 4 cruisers + 2 dreadnoughts mirror': mirror(
    interceptors(8),
    cruisers(4),
    dreadnoughts(2)
  ),
  '3 fleets of every ship': [everyShip, everyShip, everyShip],
};

const runs = Math.max(1, Number.parseInt(process.argv[2] ?? '3', 10) || 3);
for (const [battle, fleets] of Object.entries(battles)) {
  const targeting = battle.endsWith('Max DPS')
    ? DamageType.DPS
    : DamageType.OPTIMAL;
  const run = () => {
    const engineFleets = buildFleets(fleets, targeting);
    const startedAt = performance.now();
    const result = runCombat(engineFleets);
    return { ...result, millis: performance.now() - startedAt };
  };
  // The first run is slower while the code warms up, so it is not counted.
  run();
  const results = Array.from({ length: runs }, run).sort(
    (a, b) => a.millis - b.millis
  );
  const median = results[Math.floor(runs / 2)];
  console.log(
    JSON.stringify({
      battle,
      medianMs: round(median.millis, 1),
      slowestMs: round(results[runs - 1].millis, 1),
      tier: median.tier,
      wins: Object.values(median.lastFleetStanding).map((odds) =>
        round(odds, 4)
      ),
      draw: round(median.drawPercentage, 4),
    })
  );
}

function round(value: number, digits: number): number {
  return Number(value.toFixed(digits));
}

function buildFleets(fleets: FleetShips[], targeting: DamageType): Fleet[] {
  return fleets.map((groups, index) => {
    const ships = groups.flatMap(([count, type, config]) =>
      Array.from({ length: count }, () => new Ship(type, config))
    );
    return new Fleet(`${index}`, ships, false, targeting);
  });
}
