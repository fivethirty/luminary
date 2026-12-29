import { Fleet } from '@calc/fleet';
import { Ship, type ShipConfig, type ShipType } from '@calc/ship';
import type { FleetState } from '@ui/state';
import { cloneShipConfig } from '@game/ship-config';
import { DamageType } from 'src/constants';

export interface CombatFleetInput {
  id: string;
  antimatterSplitter: boolean;
  shipTypes: Array<{
    type: ShipType;
    quantity: number;
    config: Partial<ShipConfig>;
  }>;
}

/** Empty fleets sit out. */
export function snapshotCombatFleets(
  fleets: readonly FleetState[]
): CombatFleetInput[] {
  return fleets
    .map((fleet) => ({
      id: fleet.id,
      antimatterSplitter: fleet.antimatterSplitter,
      shipTypes: fleet.shipTypes
        .filter((shipType) => shipType.quantity > 0)
        .map((shipType) => ({
          type: shipType.type,
          quantity: shipType.quantity,
          config: cloneShipConfig(shipType.config),
        })),
    }))
    .filter((fleet) => fleet.shipTypes.length > 0);
}

export function buildEngineFleets(
  fleetInputs: readonly CombatFleetInput[]
): Fleet[] {
  return fleetInputs.map(
    (fleet) =>
      new Fleet(
        fleet.id,
        fleet.shipTypes.flatMap((shipType) =>
          Array.from(
            { length: shipType.quantity },
            () => new Ship(shipType.type, shipType.config)
          )
        ),
        fleet.antimatterSplitter,
        DamageType.OPTIMAL
      )
  );
}
