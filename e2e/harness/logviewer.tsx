// A tiny harness that mounts LogViewer on a fake LogFile, so it can be screenshotted without the app shell.
import { createRoot } from 'react-dom/client';
import type { ChannelData, LogFile } from '../../src/shared/datalog/format';
import { LogViewer } from '../../src/renderer/shell/LogViewer';

const N = 20_000;
const volts = new Float64Array(N);
const amps = new Float64Array(N);
for (let i = 0; i < N; i++) {
  volts[i] = 3.3 + 0.4 * Math.sin(i / 300) + 0.05 * Math.sin(i / 7);
  amps[i] = 0.12 + 0.03 * Math.cos(i / 500);
}
const notes = ['warm-up done', 'load step', 'limit reached'];

const data: Record<string, ChannelData> = { 'run 1/volts': volts, 'run 1/amps': amps, 'run 1/note': notes };
const file: LogFile = {
  header: {
    created: '2026-12-14T09:30:00.000Z', program: 'psu-ramp', props: {},
    groups: [{ name: 'run 1', channels: [
      { name: 'volts', unit: 'V', type: 'f64', dt: 0.001 },
      { name: 'amps', unit: 'A', type: 'f64', dt: 0.001 },
      { name: 'note', unit: '', type: 'text' },
    ] }],
  },
  truncated: new URLSearchParams(location.search).has('truncated'),
  props: { operator: 'Sam', station: 'Bench 2', verdict: 'Pass' },
  length: (g, c) => data[`${g}/${c}`].length,
  channel: (g, c, start = 0, count) => {
    const d = data[`${g}/${c}`];
    const end = count === undefined ? d.length : start + count;
    return (Array.isArray(d) ? d.slice(start, end) : (d as Float64Array).slice(start, end)) as ChannelData;
  },
};

createRoot(document.getElementById('root')!).render(
  <LogViewer file={file} title="psu-ramp.lflog" onExportCsv={(name, csv) => { (window as any).__export = { name, csv }; }} />,
);
