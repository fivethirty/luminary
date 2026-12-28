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
import {
  decodeBattleCode,
  encodeBattleCode,
  type CodedFleet,
  type CodedShip,
} from '@ui/share-code';
import type {
  FleetState,
  PlannerType,
  ShipTypeConfig,
  SimulationResults,
} from '@ui/state';

// Battle setups are shared as `?b=4<code>`: the first character is the format
// version and share-code.ts defines the rest.
// Decoded setups go through the same rules as any other import: invalid parts
// fall back to the faction's starting blueprint, quantities are clamped, and
// fleet composition rules (NPCs defend only, no mixed player/NPC fleets) are
// enforced.
//
// Version 3 links are still read. They spell the setup out, for example
//   ?v=3&d.guardian-wa=1&a.cruiser=2&a.cruiser.parts=elc-ioc-_-nus-hul-nud
// with `<fleet>.<preset>=<quantity>`, `<fleet>.<preset>.parts=<slots>`,
// `<fleet>.<preset>.muon=1`, and the per-fleet `ams`, `planner`, `faction`, and
// `color` params. Fleet keys are `d` (defender) and `a`, `a2`...`a6`.
//
// Versions 1 and 2 carried free-form stats that can no longer be represented.
// They are rejected rather than loaded with different odds.
const SHARE_VERSION = '4';
const SPELLED_OUT_VERSION = '3';

function fleetIndexFromKey(key: string): number | null {
  if (key === 'd') return 0;
  if (key === 'a' || key === 'a1') return 1;
  const match = /^a([2-9])$/.exec(key);
  if (!match) return null;
  const index = Number(match[1]);
  return index < MAX_FLEETS ? index : null;
}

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

function codedFleet(fleet: FleetState, index: number): CodedFleet {
  const factionId = fleet.factionId ?? '';
  const colorIsManual =
    fleet.colorIsManual ??
    (fleet.colorId !== undefined &&
      fleet.colorId !== defaultFleetColorId(index));
  return {
    factionId,
    colorId: colorIsManual ? fleet.colorId : undefined,
    antimatterSplitter:
      fleet.antimatterSplitter && !isNpcComposition(fleet.shipTypes),
    plannerType: fleet.plannerType,
    ships: fleet.shipTypes.map((ship) => codedShip(ship, factionId)),
  };
}

function isDefaultFleet(fleet: CodedFleet): boolean {
  return (
    fleet.ships.length === 0 &&
    !fleet.factionId &&
    !fleet.colorId &&
    !fleet.antimatterSplitter &&
    fleet.plannerType === 'optimal'
  );
}

// Returns the query string for a battle ('' when there is nothing to share).
export function encodeBattleQuery(fleets: FleetState[]): string {
  const coded = fleets.slice(0, MAX_FLEETS).map(codedFleet);
  // Untouched fleets at the end carry no information.
  while (coded.length > 0 && isDefaultFleet(coded[coded.length - 1])) {
    coded.pop();
  }
  if (coded.length === 0) return '';
  return new URLSearchParams({
    b: SHARE_VERSION + encodeBattleCode(coded),
  }).toString();
}

interface FleetDraft {
  ships: Map<ShipDropdownOption, ShipTypeConfig>;
  factionId: FactionId;
  colorId?: FleetColorId;
  colorIsManual: boolean;
  antimatterSplitter: boolean;
  plannerType: PlannerType;
  blueprintParts: Map<ShipDropdownOption, (string | null)[]>;
  blueprintMuons: Set<ShipDropdownOption>;
}

function createDraft(): FleetDraft {
  return {
    ships: new Map(),
    factionId: '',
    colorId: undefined,
    colorIsManual: false,
    antimatterSplitter: false,
    plannerType: 'optimal',
    blueprintParts: new Map(),
    blueprintMuons: new Set(),
  };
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

function setDraftQuantity(ship: ShipTypeConfig, quantity: number) {
  ship.quantity = Math.min(
    SHIP_QUANTITY_LIMITS[ship.type],
    Math.max(1, Math.round(quantity))
  );
}

export function parseBattleQuery(search: string): FleetState[] | null {
  const params = new URLSearchParams(search);
  const versionedCode = params.get('b');
  if (versionedCode !== null) {
    return versionedCode.startsWith(SHARE_VERSION)
      ? parseBattleCode(versionedCode.slice(SHARE_VERSION.length))
      : null;
  }
  return params.get('v') === SPELLED_OUT_VERSION
    ? parseSpelledOutBattle(params)
    : null;
}

function parseBattleCode(code: string): FleetState[] | null {
  const fleets = decodeBattleCode(code);
  if (!fleets || fleets.length === 0) return null;

  const drafts = new Map<number, FleetDraft>();
  fleets.forEach((fleet, fleetIndex) => {
    const draft = createDraft();
    draft.factionId = fleet.factionId;
    draft.colorId = fleet.colorId;
    draft.colorIsManual = fleet.colorId !== undefined;
    draft.antimatterSplitter = fleet.antimatterSplitter;
    draft.plannerType = fleet.plannerType;
    fleet.ships.forEach(({ preset, quantity, blueprint }, shipIndex) => {
      const ship = draftShip(draft, preset, fleetIndex, shipIndex);
      if (!ship) return;
      setDraftQuantity(ship, quantity);
      if (!blueprint) return;
      draft.blueprintParts.set(preset, blueprint.slots);
      if (blueprint.muonSource) draft.blueprintMuons.add(preset);
    });
    drafts.set(fleetIndex, draft);
  });
  return buildFleets(drafts);
}

function parseSpelledOutBattle(params: URLSearchParams): FleetState[] | null {
  const drafts = new Map<number, FleetDraft>();
  const getDraft = (index: number): FleetDraft => {
    let draft = drafts.get(index);
    if (!draft) {
      draft = createDraft();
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
      if (Number.isFinite(numeric)) setDraftQuantity(ship, numeric);
      continue;
    }

    if (parts[2] === 'parts') {
      draft.blueprintParts.set(
        parts[1],
        value.split('-').map((partId) => (partId === '_' ? null : partId))
      );
      recognized = true;
      continue;
    }
    if (parts[2] === 'muon') {
      if (value === '1') draft.blueprintMuons.add(parts[1]);
      recognized = true;
      continue;
    }
  }

  return recognized ? buildFleets(drafts) : null;
}

// Applies faction, role, and composition rules to decoded drafts.
function buildFleets(drafts: Map<number, FleetDraft>): FleetState[] {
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
      const slots = draft.blueprintParts.get(preset);
      if (!slots || !isBlueprintShipType(ship.type)) continue;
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
