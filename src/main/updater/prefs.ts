// The update settings in settings.json: { "updates": { "autoCheck": true, "lastCheck": <ms since 1970> } }.
// autoCheck is on unless the user turned it off. The automatic check runs at most once a day.
import type { SettingsData, SettingsStore } from '../settings';

export interface UpdatePrefs { autoCheck: boolean; lastCheck: number }

export const DAY_MS = 24 * 60 * 60 * 1000;
/** How long after start-up the automatic check waits, so it never slows the launch. */
export const STARTUP_DELAY_MS = 60 * 1000;

export function readPrefs(data: SettingsData): UpdatePrefs {
  const u = (data.updates && typeof data.updates === 'object' ? data.updates : {}) as Record<string, unknown>;
  const last = Number(u.lastCheck);
  return { autoCheck: u.autoCheck !== false, lastCheck: Number.isFinite(last) && last > 0 ? last : 0 };
}

export function writePrefs(data: SettingsData, patch: Partial<UpdatePrefs>): SettingsData {
  return { ...data, updates: { ...readPrefs(data), ...patch } };
}

/** True when the automatic check should run now: it is on and the last one was a day ago or more (or in the future). */
export function autoCheckDue(p: UpdatePrefs, now: number): boolean {
  return p.autoCheck && (p.lastCheck === 0 || now - p.lastCheck >= DAY_MS || p.lastCheck > now);
}

export async function loadPrefs(store: SettingsStore): Promise<UpdatePrefs> {
  return readPrefs(await store.load());
}

export async function savePrefs(store: SettingsStore, patch: Partial<UpdatePrefs>): Promise<UpdatePrefs> {
  return readPrefs(await store.update((d) => writePrefs(d, patch)));
}
