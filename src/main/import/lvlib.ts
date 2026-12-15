// .lvlib import: a library becomes a project folder, and its items keep their access scope in
// <Library>/<Library>.lflib.json. Scope comes from the library XML profile; with the empty profile every item is
// public and the report says so.
// LabVIEW is a trademark of National Instruments.
import { posix } from 'node:path';
import { parseItems } from './items';
import type { CollectedLibrary, Collector } from './plan';

export async function readLvlib(c: Collector, src: string, folder: string): Promise<CollectedLibrary | undefined> {
  if (!c.claim(src)) return c.libraries.find((l) => l.src.toLowerCase() === src.toLowerCase());
  const xml = await c.readText(src);
  const file = posix.basename(src);
  if (xml === undefined) {
    c.missing.push(src);
    c.warn(`Library ${file} was not found next to the source.`);
    return undefined;
  }
  if (!c.xml.itemScope) c.warn(`Library ${file}: access scope is not read yet (pending licensed fixtures), so every item is public.`);
  const name = file.replace(/\.lvlib$/i, '');
  const sub = c.outPath(folder, name, '');
  const lib: CollectedLibrary = { name, src, out: `${sub}/${name}.lflib.json`, items: [] };
  c.libraries.push(lib);
  const base = posix.dirname(src);
  for (const item of parseItems(xml)) {
    const scope = c.xml.itemScope?.(item) ?? 'public';
    for (const out of await c.addItem(item, base, sub, file, scope)) lib.items.push({ out, scope });
  }
  return lib;
}
