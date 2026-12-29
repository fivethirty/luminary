import { survivorsInFleetOrder } from '@ui/fleet-composition';
import {
  getStartingShipConfig,
  matchShipPreset,
  SHIP_NAMES,
} from '@game/ship-presets';
import { ANCIENTS, type FactionId } from '@game/factions';
import { MAX_FLEETS } from '@ui/fleet-metadata';
import { isNpcComposition } from '@game/fleet-rules';
import { isBlueprintShipType, normalizeShipBlueprint } from '@game/ship-parts';
import {
  decodeBattleCode,
  encodeBattleCode,
  type CodedFleet,
  type CodedShip,
} from '@ui/share-code';
import type { FleetState, ShipTypeConfig, SimulationResults } from '@ui/state';

// Battle setups are shared as `#5<code>`: the first character is the format
// version and share-code.ts defines the rest. Links are short-lived, so only
// the current version is read; others are rejected rather than misread.
//
// A decoded battle is only what the link says. replaceFleets makes it legal.
const SHARE_VERSION = '5';

function codedShip(shipType: ShipTypeConfig, factionId: FactionId): CodedShip {
  const ship: CodedShip = {
    preset: matchShipPreset(shipType.type, shipType.config),
    quantity: shipType.quantity,
  };
  if (isBlueprintShipType(shipType.type)) {
    ship.blueprint = normalizeShipBlueprint(
      shipType.type,
      shipType.blueprint,
      factionId
    );
  }
  return ship;
}

function codedFleet(fleet: FleetState): CodedFleet {
  const npc = isNpcComposition(fleet.shipTypes);
  const factionId = npc ? '' : (fleet.factionId ?? '');
  return {
    factionId: npc ? ANCIENTS : factionId,
    antimatterSplitter: fleet.antimatterSplitter && !npc,
    plannerType: fleet.plannerType,
    ships: fleet.shipTypes
      .filter((ship) => ship.quantity > 0)
      .map((ship) => codedShip(ship, factionId)),
  };
}

function isDefaultFleet(fleet: CodedFleet): boolean {
  return (
    fleet.ships.length === 0 &&
    !fleet.factionId &&
    !fleet.antimatterSplitter &&
    fleet.plannerType === 'optimal'
  );
}

// A hash stays in the browser: the server never sees it.
export function encodeBattleHash(fleets: FleetState[]): string {
  const coded = fleets.slice(0, MAX_FLEETS).map(codedFleet);
  // Untouched fleets at the end carry no information.
  while (coded.length > 0 && isDefaultFleet(coded[coded.length - 1])) {
    coded.pop();
  }
  if (coded.length === 0) return '';
  return `#${SHARE_VERSION}${encodeBattleCode(coded)}`;
}

/** Reads a link's battle, to be loaded with replaceFleets. */
export function parseBattleHash(hash: string): FleetState[] | null {
  const prefix = `#${SHARE_VERSION}`;
  if (!hash.startsWith(prefix)) return null;
  const coded = decodeBattleCode(hash.slice(prefix.length));
  if (!coded || coded.length === 0) return null;

  return Array.from({ length: Math.max(2, coded.length) }, (_, index) =>
    decodedFleet(coded[index], index)
  );
}

function decodedFleet(
  coded: CodedFleet | undefined,
  fleetIndex: number
): FleetState {
  const faction = coded?.factionId ?? '';
  const npc = faction === ANCIENTS;
  // Ships at 0 are left out of links, but an Ancients fleet is known by its
  // ships, so give an empty one a ship to be known by.
  const ships: CodedShip[] =
    npc && coded?.ships.length === 0
      ? [{ preset: 'ancient', quantity: 0 }]
      : (coded?.ships ?? []);
  return {
    id: `fleet-${fleetIndex}`,
    name: '',
    shipTypes: ships.map(({ preset, quantity, blueprint }, shipIndex) => ({
      id: `ship-shared-${fleetIndex}-${shipIndex}`,
      ...getStartingShipConfig(preset),
      quantity,
      blueprint,
    })),
    factionId: npc ? '' : faction,
    antimatterSplitter: coded?.antimatterSplitter ?? false,
    plannerType: coded?.plannerType ?? 'optimal',
  };
}

export function battleUrl(fleets: FleetState[]): string {
  const { origin, pathname } = window.location;
  return origin + pathname + encodeBattleHash(fleets);
}

function fleetLineup(fleet: FleetState): string {
  const fielded = fleet.shipTypes.filter((ship) => ship.quantity > 0);
  if (fielded.length === 0) return 'Empty fleet';
  return fielded
    .map((shipType) => {
      const name = SHIP_NAMES[matchShipPreset(shipType.type, shipType.config)];
      if (shipType.quantity === 1) return name;
      return `${shipType.quantity}× ${name}`;
    })
    .join(', ');
}

const BAR_WIDTH = 20;

function oddsBar(probability: number): string {
  const filled = Math.round(probability * BAR_WIDTH);
  return '█'.repeat(filled) + '░'.repeat(BAR_WIDTH - filled);
}

// A plain-text battle report sized for chat: a one-line matchup, a fenced
// monospace block with the odds bars, and the share URL left bare so chat
// clients unfurl it.
export function formatChatReport(
  fleets: FleetState[],
  results: SimulationResults,
  url?: string
): string {
  const rows: [string, number][] = fleets.map((fleet) => [
    fleet.name,
    results.victoryProbability[fleet.id] ?? 0,
  ]);
  if (results.drawProbability > 0) {
    rows.push(['Draw', results.drawProbability]);
  }

  const nameWidth = Math.max(...rows.map(([name]) => name.length));
  const lines = rows.map(([name, probability]) => {
    const percent = `${(probability * 100).toFixed(1)}%`;
    return `${name.padEnd(nameWidth)}  ${percent.padStart(6)}  ${oddsBar(probability)}`;
  });

  const survivorParts = fleets.flatMap((fleet) => {
    const survivors = survivorsInFleetOrder(
      fleet,
      results.expectedSurvivors[fleet.id] ?? {}
    ).map(([type, count]) => `${count.toFixed(1)}× ${type}`);
    return survivors.length > 0
      ? [`${fleet.name} ${survivors.join(', ')}`]
      : [];
  });
  if (survivorParts.length > 0) {
    lines.push('');
    lines.push(`Avg survivors (wins): ${survivorParts.join(' · ')}`);
  }

  lines.push('', results.methodNote);

  const matchup = fleets.map(fleetLineup).join('  vs  ');
  const report = `⚔ ${matchup}\n\`\`\`\n${lines.join('\n')}\n\`\`\``;
  return url ? `${report}\n${url}` : report;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
