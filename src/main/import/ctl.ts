// .ctl import: a typedef becomes a .lftype (the typedef format: name, type and control). Reading the
// .ctl goes through the same decoder as a VI, so it waits for the format profile like VIs do.
// LabVIEW is a trademark of National Instruments.
import { posix } from 'node:path';
import type { CollectedTypedef, Collector } from './plan';

export async function readCtl(c: Collector, src: string, folder = ''): Promise<CollectedTypedef | undefined> {
  const t = await c.addCtl(src, folder);
  if (t?.error) c.warn(`Typedef ${posix.basename(src)}: ${t.error}`);
  return t;
}
