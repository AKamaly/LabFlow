// .lvclass import: a class becomes <Class>/<Class>.lfclass (the class format) with its methods
// translated as programs. Parent class, private data and which methods are dynamic dispatch come from the library
// XML profile; with the empty profile the class has no parent and its methods are static, and the report says so.
// Dynamic dispatch is kept as `dynamic: true` on the method; calls run the named class's method until LabFlow
// classes are merged.
// LabVIEW is a trademark of National Instruments.
import { posix } from 'node:path';
import { parseItems, type XmlItem } from './items';
import type { CollectedClass, Collector } from './plan';

export async function readLvclass(c: Collector, src: string, folder: string): Promise<CollectedClass | undefined> {
  if (!c.claim(src)) return c.classes.find((k) => k.src.toLowerCase() === src.toLowerCase());
  const xml = await c.readText(src);
  const file = posix.basename(src);
  if (xml === undefined) {
    c.missing.push(src);
    c.warn(`Class ${file} was not found next to the source.`);
    return undefined;
  }
  c.classXml.set(src, xml);
  const info = c.xml.classInfo?.(xml) ?? {};
  if (!c.xml.classInfo) {
    c.warn(`Class ${file}: parent, private data and dynamic dispatch are not read yet (pending licensed fixtures).`);
  }
  const name = file.replace(/\.lvclass$/i, '');
  const sub = c.outPath(folder, name, '');
  const k: CollectedClass = { name, src, out: `${sub}/${name}.lfclass`, methods: [] };
  if (info.parent) k.parentFile = info.parent;
  if (info.privateData) k.privateData = info.privateData;
  c.classes.push(k);
  const dynamic = new Set((info.dynamic ?? []).map((d) => d.toLowerCase()));
  const base = posix.dirname(src);
  const walk = async (items: XmlItem[]) => {
    for (const item of items) {
      const url = item.url?.replace(/\\/g, '/');
      if (!url) {
        await walk(item.children);
        continue;
      }
      const at = posix.isAbsolute(url) ? url : posix.normalize(posix.join(base, url));
      if (/\.(vi|vim)$/i.test(url)) {
        const vi = await c.addVi(at, sub, file, c.xml.itemScope?.(item) ?? 'public');
        if (vi) k.methods.push({ vi, dynamic: dynamic.has(vi.name.toLowerCase()) });
      } else if (/\.ctl$/i.test(url)) {
        await c.addCtl(at, sub, file);
      } else {
        await c.addItem(item, base, sub, file);
      }
    }
  };
  await walk(parseItems(xml));
  return k;
}
