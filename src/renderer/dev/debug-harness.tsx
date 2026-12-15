// Dev-only page for the debugger: runs a real compiled program through the real scheduler and DebugController in the
// browser, with Highlight Flow on, a breakpoint and two probes, and draws it with the real diagram and Probes dock.
// Not part of the app build. Screenshot: node e2e/debug-shot.mjs
import { createRoot } from 'react-dom/client';
import '../theme/tokens.css';
import './harness-tokens.css';
import { compile } from '../../engine/compile';
import type { RunEvent, RunIO } from '../../engine/contracts';
import { createDebugController } from '../../engine/debug';
import { run } from '../../engine/scheduler';
import { BOOL, F64, ProgramBuilder, fakeRegistry, fakeUi, noSessions } from '../../engine/test-fixtures';
import { describe } from '../../shared/catalog';
import type { ProgramDoc } from '../../shared/model/types';
import { DiagramEditor } from '../diagram/DiagramEditor';
import { useDebug } from '../run/debug-store';
import { wireLabel } from '../run/highlight';
import { Probes } from '../run/Probes';
import { Catalog, useCatalog } from '../store/catalog';
import { useMirror } from '../store/mirror';

const PATH = '/Users/demo/LabFlow/limit-check.lfp';
const reg = fakeRegistry();
const metas = describe(reg);

function program(): ProgramDoc {
  return new ProgramBuilder('Limit check')
    .control('Voltage', F64, 3.3, { x: 40, y: 40 }).control('Gain', F64, 2, { x: 40, y: 136 })
    .node('mul', 'num.mul', {}, 200, 72).const('offset', F64, 0.5, 200, 184)
    .node('add', 'num.add', {}, 360, 96).indicator('Result', F64, { x: 528, y: 104 })
    .const('limit', F64, 5, 360, 232).node('ge', 'cmp.ge', {}, 528, 208).indicator('Pass', BOOL, { x: 688, y: 216 })
    .wire('Voltage.value', 'mul.a', 'w1').wire('Gain.value', 'mul.b', 'w2').wire('mul.result', 'add.a', 'w3')
    .wire('offset.value', 'add.b', 'w4').wire('add.result', 'Result.value', 'w5').wire('add.result', 'ge.x', 'w6')
    .wire('limit.value', 'ge.y', 'w7').wire('ge.result', 'Pass.value', 'w8').doc;
}

const doc = program();
(window as unknown as { lf: unknown }).lf = {
  doc: { apply: async () => ({ ok: true, value: undefined }), open: async () => ({ ok: true, value: null }) },
  catalog: { get: async () => metas, ports: async () => ({ error: 'No dynamic ports in the harness.' }) },
};
useCatalog.setState({ catalog: new Catalog(metas), version: 1 });
useMirror.setState({ docs: { d1: doc }, paths: { d1: PATH }, tabs: ['d1'], activeDoc: 'd1', viewMode: { d1: 'diagram' }, running: { d1: true } });

const dbg = useDebug.getState();
dbg.toggleHighlight();
dbg.toggleBreakpoint(PATH, '', 'ge');
const title = (k: string) => metas.find((m) => m.kind === k)?.title;
dbg.toggleProbe(PATH, '', 'w3', wireLabel(doc, '', 'w3', title));
dbg.toggleProbe(PATH, '', 'w5', wireLabel(doc, '', 'w5', title));

function start(): void {
  const c = compile(PATH, (p) => (p === PATH ? doc : undefined), reg);
  if (!c.ok) throw new Error(c.errors.map((e) => e.message).join('\n'));
  const emit = (e: RunEvent) => useDebug.getState().onEngineEvent({ runId: 'r1', ...e });
  const io: RunIO = { readControl: () => undefined, writeIndicator: () => undefined, emit, ui: fakeUi(), sessions: noSessions() };
  useDebug.getState().onEngineEvent({ t: 'started', runId: 'r1' });
  const ctl = createDebugController(useDebug.getState().runField()!, emit);
  void run(c.graph, io, 'r1', { debug: ctl }).done.then((result) =>
    useDebug.getState().onEngineEvent({ t: 'finished', runId: 'r1', result, indicators: {} }));
}

function Page(): JSX.Element {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100vh' }}>
      <div style={{ flex: 1, minHeight: 0 }}><DiagramEditor docId="d1" /></div>
      <div style={{ borderTop: '1px solid var(--border)', background: 'var(--panel)', height: 150, overflow: 'auto' }}>
        <div style={{ padding: '6px 8px', fontSize: 12, fontWeight: 600, color: 'var(--muted)' }}>Probes</div>
        <Probes />
      </div>
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Page />);
setTimeout(start, 500);   // let the diagram fit and measure first
