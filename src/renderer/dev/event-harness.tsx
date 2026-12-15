// Dev-only page for event structures: a While loop around an event structure, drawn by the real diagram editor.
// Not part of the app build. Screenshot: node e2e/event-shot.mjs
import { createRoot } from 'react-dom/client';
import '../theme/tokens.css';
import './harness-tokens.css';
import { fakeRegistry } from '../../engine/test-fixtures';
import { describe } from '../../shared/catalog';
import type { PanelItem, ProgramDoc } from '../../shared/model/types';
import { DiagramEditor } from '../diagram/DiagramEditor';
import { Catalog, useCatalog } from '../store/catalog';
import { useMirror } from '../store/mirror';

const PATH = '/Users/demo/LabFlow/event-loop.lfp';
const metas = describe(fakeRegistry());
const item = (id: string, role: 'control' | 'indicator', kind: PanelItem['kind'], k: 'f64' | 'bool', x: number, y: number): PanelItem =>
  ({ id, kind, role, label: id, showLabel: true, x, y, w: 80, h: 24, type: { k }, value: k === 'bool' ? false : 0, props: {} });
const w = (id: string, fn: string, fp: string, tn: string, tp: string) => ({ id, from: { node: fn, port: fp }, to: { node: tn, port: tp } });

const doc: ProgramDoc = {
  format: 'labflow.program', version: 1, id: 'event-loop', name: 'Event loop', description: '',
  panel: { width: 400, height: 300, items: [item('Setpoint', 'control', 'numeric', 'f64', 20, 20), item('Stop', 'control', 'button', 'bool', 20, 80),
    item('Last setpoint', 'indicator', 'numeric', 'f64', 200, 20)] },
  diagram: { notes: [], wires: [w('wo', 'L', 'tun:v', 'Last setpoint', 'value')], nodes: [
    { id: 'L', kind: 'loop.while', x: 40, y: 40, w: 560, h: 330, config: { tunnels: [{ id: 'v', dir: 'out', mode: 'last' }], shifts: [] }, frames: [{ id: 'f0', diagram: {
      notes: [], wires: [w('wt', 'tmo', 'value', 'E', 'timeout'), w('ws', 'E', 'tun:stop', '@out', 'stop'), w('wv', 'E', 'tun:v', '@out', 'tun:v')],
      nodes: [
        { id: 'tmo', kind: 'const', x: 20, y: 30, config: { type: { k: 'i32' }, value: 100 } },
        { id: 'E', kind: 'event', x: 90, y: 40, w: 380, h: 240, config: { tunnels: [{ id: 'stop', dir: 'out', mode: 'value' }, { id: 'v', dir: 'out', mode: 'value' }], dynamic: [] },
          frames: [
            { id: 'f0', events: [{ source: 'Setpoint', type: 'valueChange' }, { source: 'Setpoint', type: 'keyDown' }], diagram: { notes: [], nodes: [
              { id: 'no', kind: 'const', x: 160, y: 150, config: { type: { k: 'bool' }, value: false } },
            ], wires: [w('wn', '@in', 'new', '@out', 'tun:v'), w('wf', 'no', 'value', '@out', 'tun:stop')] } },
            { id: 'f1', events: [{ source: 'Stop', type: 'valueChange' }], diagram: { notes: [], nodes: [], wires: [] } },
            { id: 'f2', isTimeout: true, events: [], diagram: { notes: [], nodes: [], wires: [] } },
          ] },
      ] } }] },
    { id: 'Last setpoint', kind: 'terminal', x: 660, y: 180, config: { item: 'Last setpoint' } },
  ] },
  connector: { inputs: [], outputs: [] }, icon: { text: 'E', glyph: 'none' },
};

(window as unknown as { lf: unknown }).lf = {
  doc: { apply: async () => ({ ok: true, value: undefined }), open: async () => ({ ok: true, value: null }) },
  catalog: { get: async () => metas, ports: async () => ({ error: 'No dynamic ports in the harness.' }) },
};
useCatalog.setState({ catalog: new Catalog(metas), version: 1 });
useMirror.setState({ docs: { d1: doc }, paths: { d1: PATH }, tabs: ['d1'], activeDoc: 'd1', viewMode: { d1: 'diagram' } });

createRoot(document.getElementById('root')!).render(<div style={{ height: '100vh' }}><DiagramEditor docId="d1" /></div>);
