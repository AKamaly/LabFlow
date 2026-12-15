// The Layout setting (LabFlow or Classic), kept in settings.json next to the recent files.
import { DEFAULT_LAYOUT, isLayout, type Layout } from '../../shared/classic';
import type { SettingsStore } from '../settings';

export async function readLayout(store: SettingsStore): Promise<Layout> {
  const v = (await store.load())['layout'];
  return isLayout(v) ? v : DEFAULT_LAYOUT;
}

export async function writeLayout(store: SettingsStore, layout: Layout): Promise<Layout> {
  if (!isLayout(layout)) throw new Error(`Unknown layout "${String(layout)}".`);
  await store.update((s) => ({ ...s, layout }));
  return layout;
}
