// .lvproj import: every item of the project tree (VIs, typedefs, libraries, classes, folders), with VIs at
// the top of the LabFlow project as the .lvproj layout places them. Dependencies are skipped: they list vi.lib and the
// toolchain, which LabFlow maps by name and never reads.
// LabVIEW is a trademark of National Instruments.
import { posix } from 'node:path';
import { parseItems } from './items';
import type { Collector } from './plan';

export async function readLvproj(c: Collector, src: string): Promise<void> {
  const xml = await c.readText(src);
  if (xml === undefined || (!xml.includes('<Item') && !xml.includes('<Project'))) {
    throw new Error('Not a readable LabVIEW project file.');
  }
  const base = posix.dirname(src);
  for (const item of parseItems(xml)) await c.addItem(item, base, '');
}
