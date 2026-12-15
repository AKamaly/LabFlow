// Manifests of the packs that ship inside LabFlow (the DAQ packs). JSON only, so main can list them in the
// Pack Manager without importing pack code.
import labjack from '../../../packs/daq-labjack/lfpack.json';
import mcc from '../../../packs/daq-mcc/lfpack.json';
import nidaqmx from '../../../packs/daq-nidaqmx/lfpack.json';
import type { PackManifest } from './manifest';

export interface BundledManifest { manifest: PackManifest; /** Folder name under packs/ in the repo. */ folder: string }

export const BUNDLED_MANIFESTS: readonly BundledManifest[] = Object.freeze([
  { manifest: labjack as PackManifest, folder: 'daq-labjack' },
  { manifest: mcc as PackManifest, folder: 'daq-mcc' },
  { manifest: nidaqmx as PackManifest, folder: 'daq-nidaqmx' },
]);
