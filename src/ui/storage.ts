import type { FleetState } from '@ui/state';
import { encodeBattleQuery, parseBattleQuery } from '@ui/share';

// Local persistence for table play: the in-progress setup survives a refresh.
// It is stored as the same query string used in share links, so the URL codec
// is the single format for battle state. All storage access is fail-soft:
// localStorage being unavailable (private mode, embedded webviews) simply
// disables persistence.
const SETUP_KEY = 'luminary:setup';

function read(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Persistence is best-effort.
  }
}

export function saveSetup(fleets: FleetState[]) {
  write(SETUP_KEY, encodeBattleQuery(fleets));
}

export function loadSetup(): FleetState[] | null {
  const query = read(SETUP_KEY);
  return query ? parseBattleQuery(query) : null;
}
