import type { ShipType } from '@calc/ship';
import { isNpcComposition } from '@ui/fleet-rules';

export const MAX_FLEETS = 7;

// Fleet colors by battle position: Tokyo Night colors chosen to be easy to
// tell apart. Headers put near-black text on the color itself, so keep every
// one light enough to read it.
const FLEET_COLORS = [
  { color: '#ff9e64' }, // orange
  { color: '#6183bb' }, // blue
  { color: '#9ece6a' }, // green
  { color: '#f7768e' }, // red
  { color: '#b4f9f8' }, // pale aqua
  { color: '#bb9af7' }, // purple
  { color: '#2ac3de' }, // cyan
] as const;

export function fleetColor(index: number) {
  return FLEET_COLORS[index % FLEET_COLORS.length];
}

export const FACTIONS = [
  { id: '', label: 'No faction' },
  { id: 'terran', label: 'Terran', shortLabel: 'Terran' },
  { id: 'eridani', label: 'Eridani Empire', shortLabel: 'Eridani' },
  { id: 'planta', label: 'Planta', shortLabel: 'Planta' },
  { id: 'mechanema', label: 'Mechanema', shortLabel: 'Mechanema' },
  { id: 'hydran', label: 'Hydran Progress', shortLabel: 'Hydran' },
  { id: 'draco', label: 'Descendants of Draco', shortLabel: 'Draco' },
  { id: 'orion', label: 'Orion Hegemony', shortLabel: 'Orion' },
  { id: 'rho-indi', label: 'Rho Indi Syndicate', shortLabel: 'Rho Indi' },
  { id: 'lyra', label: 'Enlightened of Lyra', shortLabel: 'Lyra' },
  { id: 'exiles', label: 'Exiles', shortLabel: 'Exiles' },
  { id: 'magellan', label: 'Wardens of Magellan', shortLabel: 'Magellan' },
] as const;

export type FactionId = (typeof FACTIONS)[number]['id'];

// The defender may be the game's own ships instead of a player's species.
export const ANCIENTS = 'ancients';

function factionLabel(factionId: FactionId | undefined): string | null {
  if (!factionId) return null;
  return FACTIONS.find((faction) => faction.id === factionId)?.label ?? null;
}

function factionShortLabel(factionId: FactionId | undefined): string | null {
  if (!factionId) return null;
  const faction = FACTIONS.find((candidate) => candidate.id === factionId);
  return faction && 'shortLabel' in faction ? faction.shortLabel : null;
}

interface FleetNameSource {
  factionId?: FactionId;
  shipTypes: readonly { type: ShipType }[];
}

export function fleetRoleName(index: number, fleetCount: number): string {
  if (index === 0) return 'Defender';
  return fleetCount === 2 ? 'Attacker' : `Attacker ${index}`;
}

export function baseFleetName(
  fleet: FleetNameSource,
  index: number,
  fleetCount: number
): string {
  if (index === 0 && isNpcComposition(fleet.shipTypes)) {
    return 'The Ancients';
  }
  return factionLabel(fleet.factionId) ?? fleetRoleName(index, fleetCount);
}

export function deriveFleetNames(fleets: readonly FleetNameSource[]): string[] {
  const baseNames = fleets.map((fleet, index) =>
    baseFleetName(fleet, index, fleets.length)
  );
  return makeNamesUnique(baseNames);
}

export function deriveShortFleetNames(
  fleets: readonly FleetNameSource[]
): string[] {
  const baseNames = fleets.map((fleet, index) => {
    if (index === 0 && isNpcComposition(fleet.shipTypes)) {
      return 'The Ancients';
    }
    return (
      factionShortLabel(fleet.factionId) ?? fleetRoleName(index, fleets.length)
    );
  });
  return makeNamesUnique(baseNames);
}

function makeNamesUnique(baseNames: readonly string[]): string[] {
  const counts = new Map<string, number>();
  baseNames.forEach((name) => counts.set(name, (counts.get(name) ?? 0) + 1));
  const seen = new Map<string, number>();

  return baseNames.map((name) => {
    const occurrence = (seen.get(name) ?? 0) + 1;
    seen.set(name, occurrence);
    return (counts.get(name) ?? 0) > 1 ? `${name} ${occurrence}` : name;
  });
}
