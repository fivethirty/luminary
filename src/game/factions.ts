// Known gaps: Lyra's rerolls are not modeled, and Draco can fight Ancients.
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
