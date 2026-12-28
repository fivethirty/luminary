import { formatCompactFleetComposition } from '@ui/fleet-composition';
import {
  getStartingShipConfig,
  isShipPresetKey,
  matchShipPreset,
  SHIP_ABBREVIATIONS,
  SHIP_NAMES,
  SHIP_QUANTITY_LIMITS,
  type ShipDropdownOption,
} from '@ui/ship-presets';
import {
  defaultFleetColorId,
  isFactionId,
  isFleetColorId,
  MAX_FLEETS,
  type FactionId,
  type FleetColorId,
} from '@ui/fleet-metadata';
import {
  isNpcComposition,
  reconcileFactionStructure,
  sanitizeFleetComposition,
} from '@ui/fleet-rules';
import {
  calculateBlueprint,
  createStartingBlueprint,
  isBlueprintShipType,
  isDiscoveryPart,
  normalizeShipBlueprint,
} from '@ui/ship-parts';
import type {
  FleetState,
  PlannerType,
  ShipTypeConfig,
  SimulationResults,
} from '@ui/state';

// Battle setups are shared as a human-readable query string, e.g.
//   ?v=3&d.guardian-wa=1&a.cruiser=2&a.cruiser.parts=elc-ioc-_-nus-hul-nud
// Params are `<fleet>.<preset>=<quantity>`, plus for player ships
// `<fleet>.<preset>.parts=<slots>` and `<fleet>.<preset>.muon=1`, and per-fleet
// flags `<fleet>.ams=1` (antimatter splitter), `<fleet>.planner=dps`,
// `<fleet>.faction=rho-indi`, and `<fleet>.color=red`. Fleet keys are `d`
// (defender) and `a`, `a2`...`a6` (attackers). NPC variants (e.g.
// `guardian-wa`) are named as presets. Decoding is lenient: unknown params are
// ignored, missing or invalid parts fall back to the faction's starting
// blueprint, quantities are clamped, and fleet composition rules (NPCs defend
// only, no mixed player/NPC fleets) are enforced.
//
// Versions 1 and 2 carried free-form stats that can no longer be represented.
// They are rejected rather than loaded with different odds.
const SHARE_VERSION = '3';

function fleetKey(index: number): string {
  if (index === 0) return 'd';
  return index === 1 ? 'a' : `a${index}`;
}

function fleetIndexFromKey(key: string): number | null {
  if (key === 'd') return 0;
  if (key === 'a' || key === 'a1') return 1;
  const match = /^a([2-9])$/.exec(key);
  if (!match) return null;
  const index = Number(match[1]);
  return index < MAX_FLEETS ? index : null;
}

function encodeShip(
  key: string,
  shipType: ShipTypeConfig,
  params: [string, string][],
  factionId: FactionId
) {
  const preset = matchShipPreset(shipType.type, shipType.config);
  params.push([`${key}.${preset}`, String(shipType.quantity)]);

  if (isBlueprintShipType(shipType.type)) {
    const blueprint = normalizeShipBlueprint(
      shipType.type,
      shipType.blueprint,
      factionId
    );
    if (blueprint) {
      params.push([
        `${key}.${preset}.parts`,
        blueprint.slots.map((partId) => partId ?? '_').join('-'),
      ]);
      if (blueprint.muonSource) {
        params.push([`${key}.${preset}.muon`, '1']);
      }
    }
  }
}

// Returns the query string for a battle ('' when there is nothing to share).
export function encodeBattleQuery(fleets: FleetState[]): string {
  const params: [string, string][] = [];

  fleets.slice(0, MAX_FLEETS).forEach((fleet, index) => {
    const key = fleetKey(index);
    fleet.shipTypes.forEach((shipType) =>
      encodeShip(key, shipType, params, fleet.factionId ?? '')
    );
    if (fleet.antimatterSplitter && !isNpcComposition(fleet.shipTypes)) {
      params.push([`${key}.ams`, '1']);
    }
    if (fleet.plannerType !== 'optimal') {
      params.push([`${key}.planner`, fleet.plannerType]);
    }
    if (fleet.factionId) {
      params.push([`${key}.faction`, fleet.factionId]);
    }
    const colorIsManual =
      fleet.colorIsManual ??
      (fleet.colorId !== undefined &&
        fleet.colorId !== defaultFleetColorId(index));
    if (fleet.colorId && colorIsManual) {
      params.push([`${key}.color`, fleet.colorId]);
    }
  });

  if (params.length === 0) return '';
  return new URLSearchParams([['v', SHARE_VERSION], ...params]).toString();
}

interface FleetDraft {
  ships: Map<ShipDropdownOption, ShipTypeConfig>;
  factionId: FactionId;
  colorId?: FleetColorId;
  colorIsManual: boolean;
  antimatterSplitter: boolean;
  plannerType: PlannerType;
  blueprintParts: Map<ShipDropdownOption, string>;
  blueprintMuons: Set<ShipDropdownOption>;
}

function draftShip(
  draft: FleetDraft,
  preset: ShipDropdownOption,
  fleetIndex: number,
  shipIndex: number
): ShipTypeConfig | null {
  const existing = draft.ships.get(preset);
  if (existing) return existing;

  const variant = getStartingShipConfig(preset, draft.factionId);
  // One entry per ship type: a second preset of the same type (e.g. `ancient`
  // and `ancient-wa`) is ignored, matching the UI's dropdown behavior.
  const typeTaken = [...draft.ships.values()].some(
    (ship) => ship.type === variant.type
  );
  if (typeTaken) return null;

  const ship: ShipTypeConfig = {
    id: `ship-shared-${fleetIndex}-${shipIndex}`,
    type: variant.type,
    quantity: 1,
    config: variant.config,
  };
  draft.ships.set(preset, ship);
  return ship;
}

export function parseBattleQuery(search: string): FleetState[] | null {
  const params = new URLSearchParams(search);
  if (params.get('v') !== SHARE_VERSION) return null;

  const drafts = new Map<number, FleetDraft>();
  const getDraft = (index: number): FleetDraft => {
    let draft = drafts.get(index);
    if (!draft) {
      draft = {
        ships: new Map(),
        factionId: '',
        colorId: undefined,
        colorIsManual: false,
        antimatterSplitter: false,
        plannerType: 'optimal',
        blueprintParts: new Map(),
        blueprintMuons: new Set(),
      };
      drafts.set(index, draft);
    }
    return draft;
  };

  // Ship params are based on faction-aware defaults. Read faction metadata
  // first so decoding is independent of query-parameter order.
  for (const [key, value] of params.entries()) {
    const parts = key.split('.');
    if (parts.length !== 2 || parts[1] !== 'faction') continue;
    const fleetIndex = fleetIndexFromKey(parts[0]);
    if (fleetIndex !== null && isFactionId(value)) {
      getDraft(fleetIndex).factionId = value;
    }
  }

  let recognized = false;
  for (const [key, value] of params.entries()) {
    const parts = key.split('.');
    if (parts.length < 2 || parts.length > 3) continue;
    const fleetIndex = fleetIndexFromKey(parts[0]);
    if (fleetIndex === null) continue;

    if (parts.length === 2 && parts[1] === 'ams') {
      getDraft(fleetIndex).antimatterSplitter = value === '1';
      recognized = true;
      continue;
    }
    if (parts.length === 2 && parts[1] === 'planner') {
      if (value === 'npc' || value === 'dps' || value === 'optimal') {
        getDraft(fleetIndex).plannerType = value;
        recognized = true;
      }
      continue;
    }
    if (parts.length === 2 && parts[1] === 'faction') {
      if (isFactionId(value)) {
        getDraft(fleetIndex).factionId = value;
        recognized = true;
      }
      continue;
    }
    if (parts.length === 2 && parts[1] === 'color') {
      if (isFleetColorId(value)) {
        getDraft(fleetIndex).colorId = value;
        getDraft(fleetIndex).colorIsManual = true;
        recognized = true;
      }
      continue;
    }

    if (!isShipPresetKey(parts[1])) continue;
    const draft = getDraft(fleetIndex);
    const ship = draftShip(draft, parts[1], fleetIndex, draft.ships.size);
    if (!ship) continue;

    const numeric = Number(value);
    if (parts.length === 2) {
      recognized = true;
      if (Number.isFinite(numeric)) {
        ship.quantity = Math.min(
          SHIP_QUANTITY_LIMITS[ship.type],
          Math.max(1, Math.round(numeric))
        );
      }
      continue;
    }

    if (parts[2] === 'parts') {
      draft.blueprintParts.set(parts[1], value);
      recognized = true;
      continue;
    }
    if (parts[2] === 'muon') {
      if (value === '1') draft.blueprintMuons.add(parts[1]);
      recognized = true;
      continue;
    }
  }

  if (!recognized) return null;

  finalizeBlueprintDrafts(drafts);

  const fleetCount = Math.max(2, ...[...drafts.keys()].map((i) => i + 1));
  return Array.from({ length: fleetCount }, (_, index) => {
    const draft = drafts.get(index);
    const isDefender = index === 0;
    const factionId = draft?.factionId ?? '';
    const reconciledShips = draft
      ? reconcileFactionStructure(
          [...draft.ships.values()],
          factionId,
          isDefender
        )
      : [];
    const shipTypes = sanitizeFleetComposition(
      reconciledShips,
      isDefender,
      factionId
    );
    shipTypes.forEach((ship) => {
      if (!isBlueprintShipType(ship.type)) return;
      // Faction reconciliation can change a structure's type, which leaves it
      // with parts for the wrong hull.
      const blueprint =
        normalizeShipBlueprint(ship.type, ship.blueprint, factionId) ??
        createStartingBlueprint(ship.type, factionId);
      ship.blueprint = blueprint;
      ship.config = calculateBlueprint(ship.type, blueprint, factionId).config;
    });
    return {
      id: `fleet-${index}`,
      name: '',
      shipTypes,
      factionId,
      colorId: draft?.colorId ?? defaultFleetColorId(index),
      colorIsManual: draft?.colorIsManual ?? false,
      antimatterSplitter:
        (draft?.antimatterSplitter ?? false) && !isNpcComposition(shipTypes),
      plannerType: draft?.plannerType ?? 'optimal',
    };
  });
}

function finalizeBlueprintDrafts(drafts: Map<number, FleetDraft>) {
  for (const draft of drafts.values()) {
    const usedDiscoveries = new Set<string>();
    for (const [preset, ship] of draft.ships) {
      const encoded = draft.blueprintParts.get(preset);
      if (!encoded || !isBlueprintShipType(ship.type)) continue;
      const slots = encoded
        .split('-')
        .map((partId) => (partId === '_' ? null : partId));
      const blueprint = normalizeShipBlueprint(
        ship.type,
        {
          slots,
          muonSource: draft.blueprintMuons.has(preset),
        },
        draft.factionId
      );
      if (!blueprint) continue;

      const discoveries = blueprint.slots.filter((partId): partId is string =>
        Boolean(partId && isDiscoveryPart(partId))
      );
      if (blueprint.muonSource) discoveries.push('mus');
      if (
        new Set(discoveries).size !== discoveries.length ||
        discoveries.some((partId) => usedDiscoveries.has(partId))
      ) {
        continue;
      }
      discoveries.forEach((partId) => usedDiscoveries.add(partId));
      ship.blueprint = blueprint;
    }
  }
}

// The full shareable URL for a battle, based on the current page location.
export function battleUrl(fleets: FleetState[]): string {
  const query = encodeBattleQuery(fleets);
  const base = window.location.origin + window.location.pathname;
  return query ? `${base}?${query}` : base;
}

function fleetLineup(fleet: FleetState, short = false): string {
  if (short) {
    const composition: Record<string, number> = {};
    const abbreviations: Record<string, string> = {};
    for (const shipType of fleet.shipTypes) {
      composition[shipType.type] =
        (composition[shipType.type] ?? 0) + shipType.quantity;
      abbreviations[shipType.type] =
        SHIP_ABBREVIATIONS[matchShipPreset(shipType.type, shipType.config)];
    }
    return formatCompactFleetComposition(composition, abbreviations);
  }

  if (fleet.shipTypes.length === 0) return 'Empty fleet';
  return fleet.shipTypes
    .map((shipType) => {
      const name = SHIP_NAMES[matchShipPreset(shipType.type, shipType.config)];
      if (shipType.quantity === 1) return name;
      return `${shipType.quantity}× ${name}`;
    })
    .join(', ');
}

// A compact one-line description of the matchup, e.g. "2× Cruiser vs Guardian".
// NPC variants are tagged in both forms ("Guardian (WA)" / "Guard (WA)");
// `short` also single-letters player hulls for tight spaces.
export function battleLabel(fleets: FleetState[], short = false): string {
  return fleets.map((fleet) => fleetLineup(fleet, short)).join(' vs ');
}

function formatCount(count: number): string {
  return count % 1 === 0 ? count.toString() : count.toFixed(1);
}

const BAR_WIDTH = 20;

function oddsBar(probability: number): string {
  const filled = Math.round(probability * BAR_WIDTH);
  return '█'.repeat(filled) + '░'.repeat(BAR_WIDTH - filled);
}

function resultForFleet<T>(
  byFleet: Record<string, T>,
  fleet: FleetState
): T | undefined {
  // Results are ID-keyed. The name fallback keeps the formatter tolerant of
  // older callers and hand-built test/report data at this presentation edge.
  return byFleet[fleet.id] ?? byFleet[fleet.name];
}

// How the odds were computed, as shown under the results and in chat reports:
// the tier's method and targeting label plus, for sampled runs, the number of
// iterations, so a fallback result is never mistaken for the requested one.
export function methodSummary(results: SimulationResults): string {
  return results.method === 'exact'
    ? `${results.methodLabel} · deterministic`
    : `${results.methodLabel} · ${results.iterations.toLocaleString()} iterations`;
}

// A plain-text battle report sized for chat: a one-line matchup, a fenced
// monospace block with the odds bars and the method line, and the share URL
// left bare so chat clients unfurl it.
export function formatChatReport(
  fleets: FleetState[],
  results: SimulationResults,
  url?: string
): string {
  const rows: [string, number][] = fleets.map((fleet) => [
    fleet.name,
    resultForFleet(results.victoryProbability, fleet) ?? 0,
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
    const survivors = Object.entries(
      resultForFleet(results.expectedSurvivors, fleet) ?? {}
    )
      .filter(([, count]) => count > 0)
      .map(([type, count]) => `${formatCount(count)}× ${type}`);
    return survivors.length > 0
      ? [`${fleet.name} ${survivors.join(', ')}`]
      : [];
  });
  lines.push('');
  if (survivorParts.length > 0) {
    lines.push(`Avg survivors (wins): ${survivorParts.join(' · ')}`);
  }
  lines.push(methodSummary(results));

  const matchup = fleets.map((fleet) => fleetLineup(fleet)).join('  vs  ');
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
