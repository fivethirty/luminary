import { survivorsInFleetOrder } from '@ui/fleet-composition';
import {
  getStartingShipConfig,
  matchShipPreset,
  SHIP_NAMES,
  SHIP_QUANTITY_LIMITS,
} from '@game/ship-presets';
import { ANCIENTS, type FactionId } from '@game/factions';
import { MAX_FLEETS } from '@ui/fleet-metadata';
import {
  isNpcComposition,
  reconcileFactionStructure,
  sanitizeFleetComposition,
} from '@game/fleet-rules';
import {
  calculateBlueprint,
  createStartingBlueprint,
  isBlueprintShipType,
  normalizeShipBlueprint,
} from '@game/ship-parts';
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
// Decoded setups go through the same rules as any other import: invalid parts
// fall back to the faction's starting blueprint, quantities are clamped, and
// fleet composition rules (NPCs defend only, no mixed player/NPC fleets) are
// enforced.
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

export function parseBattleHash(hash: string): FleetState[] | null {
  const prefix = `#${SHARE_VERSION}`;
  if (!hash.startsWith(prefix)) return null;
  const coded = decodeBattleCode(hash.slice(prefix.length));
  if (!coded || coded.length === 0) return null;

  return Array.from({ length: Math.max(2, coded.length) }, (_, index) =>
    decodedFleet(coded[index], index)
  );
}

function decodedFleet(coded: CodedFleet | undefined, index: number) {
  const faction = coded?.factionId ?? '';
  const npc = faction === ANCIENTS;
  const factionId = npc ? '' : faction;
  const isDefender = index === 0;
  // Ships at 0 are left out of links, but an Ancients fleet is known by its
  // ships, so give an empty one a ship to be known by.
  const ships: CodedShip[] =
    npc && coded?.ships.length === 0
      ? [{ preset: 'ancient', quantity: 0 }]
      : (coded?.ships ?? []);
  const shipTypes = sanitizeFleetComposition(
    reconcileFactionStructure(decodedShips(ships, factionId, index), factionId),
    isDefender,
    factionId
  );
  shipTypes.forEach((ship) => {
    if (!isBlueprintShipType(ship.type)) return;
    // Faction reconciliation can change a structure's type, which leaves it
    // with parts for the wrong hull.
    ship.blueprint =
      normalizeShipBlueprint(ship.type, ship.blueprint, factionId) ??
      createStartingBlueprint(ship.type, factionId);
    ship.config = calculateBlueprint(
      ship.type,
      ship.blueprint,
      factionId
    ).config;
  });
  const fleet: FleetState = {
    id: `fleet-${index}`,
    name: '',
    shipTypes,
    factionId,
    antimatterSplitter:
      (coded?.antimatterSplitter ?? false) && !isNpcComposition(shipTypes),
    plannerType: coded?.plannerType ?? 'optimal',
  };
  return fleet;
}

function decodedShips(
  ships: readonly CodedShip[],
  factionId: FactionId,
  fleetIndex: number
): ShipTypeConfig[] {
  return ships.map(({ preset, quantity, blueprint }, shipIndex) => {
    const { type, config } = getStartingShipConfig(preset);
    const ship: ShipTypeConfig = {
      id: `ship-shared-${fleetIndex}-${shipIndex}`,
      type,
      quantity: Math.min(quantity, SHIP_QUANTITY_LIMITS[type]),
      config,
    };
    const parts =
      isBlueprintShipType(type) &&
      normalizeShipBlueprint(type, blueprint, factionId);
    if (parts) ship.blueprint = parts;
    return ship;
  });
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
