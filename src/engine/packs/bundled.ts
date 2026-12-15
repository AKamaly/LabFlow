// The packs LabFlow bundles, imported statically so the packaged app needs no TypeScript at run time.
// The engine builds its PackHost with `new PackHost(bundledPacks())` (host-deps.ts).
import labjack from '../../../packs/daq-labjack/entry';
import mcc from '../../../packs/daq-mcc/entry';
import nidaqmx from '../../../packs/daq-nidaqmx/entry';
import { BUNDLED_MANIFESTS } from './bundled-manifests';
import type { BundledPack } from './host';

const DEFINITIONS: Record<string, unknown> = { 'daq-labjack': labjack, 'daq-mcc': mcc, 'daq-nidaqmx': nidaqmx };

export function bundledPacks(): BundledPack[] {
  return BUNDLED_MANIFESTS.map((b) => ({ manifest: b.manifest, definition: DEFINITIONS[b.manifest.id] }));
}
