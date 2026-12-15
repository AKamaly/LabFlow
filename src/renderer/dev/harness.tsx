// Dev-only page that renders the panel, chart and palette components with sample data. Not part of the app build.
import { StrictMode, useEffect, useMemo, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './harness-tokens.css';
import { applyOp } from '../../shared/model/apply';
import { newProgram } from '../../shared/model/schema';
import type { EditOp, ProgramDoc } from '../../shared/model/types';
import { ChartView } from '../charts/ChartView';
import { ControlPalette } from '../palette/ControlPalette';
import { controlCatalogEntries } from '../palette/catalog';
import { NodePalette } from '../palette/NodePalette';
import { QuickAdd } from '../palette/QuickAdd';
import type { CatalogEntry } from '../palette/search';
import { dualReadout } from '../panel/composite/samples';
import { addCompositeItemOp, addPanelItemOp } from '../panel/ops';
import { PanelEditor, type PanelEditorHandle } from '../panel/PanelEditor';
import { CompareWindow } from '../shell/CompareWindow';
import { GitPanel, type GitPanelApi } from '../shell/GitPanel';
import { FindPanel } from '../shell/FindPanel';
import { InstrumentsWindow, type InstrumentsApi } from '../shell/InstrumentsWindow';
import { classifyUsbDaq } from '../../io/daq/usb-daq';
import { ProjectTree, type IdentifyState } from '../shell/ProjectTree';
import { cleanUpFrame } from '../diagram/cleanup';
import type { DiagramNode, ProjectDoc } from '../../shared/model/types';
import '../shell/shell.css';
import { AnalyzerPanel } from '../run/AnalyzerPanel';
import { TestExplorer } from '../run/TestExplorer';
import type { Finding } from '../../engine/analyzer/rules';
import type { TestReport } from '../../engine/testing/runner';
import { PackManager } from '../shell/PackManager';
import { StructureSettings } from '../diagram/StructureSettings';
import { newExtraStructure } from '../diagram/structure-extras';
import type { InstalledPack, PackManagerApi, PackPermission } from '../../shared/packs';
import { ContextHelp } from '../help/ContextHelp';
import { ExamplesBrowser } from '../help/ExamplesBrowser';
import { HelpWindow } from '../help/HelpWindow';
import { parseGuide, parseNodeReference } from '../../shared/help/content';
import type { NodeMeta } from '../../shared/catalog';
import exampleIndex from '../../../examples/index.json';
import referenceText from '../../../docs/node-reference.md?raw';
import { ClassEditor } from '../shell/ClassEditor';
import type { ClassDoc } from '../../shared/model/classdoc';

// Pick up the real theme tokens when the shell has them.
import.meta.glob('../theme/tokens.css', { eager: true });

const NODES: CatalogEntry[] = [
  ['num.add', 'Add', ['+', 'plus'], 'Math'], ['num.sub', 'Subtract', ['-'], 'Math'], ['num.mul', 'Multiply', ['*', 'times'], 'Math'],
  ['bool.and', 'And', ['all'], 'Logic'], ['cmp.gt', 'Greater Than', ['>'], 'Compare'], ['str.concat', 'Concatenate', ['join'], 'Text'],
  ['arr.build', 'Build List', ['array'], 'Lists'], ['time.wait', 'Wait', ['delay', 'sleep'], 'Timing'],
  ['instr.queryNumber', 'Query Number', ['dmm read', 'measure'], 'Instruments'], ['instr.open', 'Open Instrument', ['connect'], 'Instruments'],
  ['sig.sine', 'Sine Wave', ['sin'], 'Signals'], ['rpt.new', 'New Report', [], 'Reports'],
].map(([id, title, aliases, category]) => ({ id: id as string, title: title as string, aliases: aliases as string[], category: category as string, kind: 'node' as const }));

function sampleDoc(): ProgramDoc {
  let doc = newProgram('Harness');
  doc.panel.width = 760; doc.panel.height = 360;
  let n = 0;
  const id = () => `h${++n}`;
  const add = (kind: Parameters<typeof addPanelItemOp>[1], role: 'control' | 'indicator', x: number, y: number, label: string, patch: object = {}) => {
    const op = addPanelItemOp(doc, kind, role, { x, y }, id);
    if (op.op !== 'addPanelItem') throw new Error('unexpected op');
    doc = applyOp(doc, { ...op, item: { ...op.item, label, ...patch } });
  };
  add('numeric', 'control', 32, 48, 'Voltage', { value: 3.3, props: { format: '%.3f', unit: 'V' }, w: 128 });
  add('slider', 'control', 32, 112, 'Limit', { value: 62 });
  add('toggle', 'control', 32, 176, 'Output enabled', { value: true });
  add('text', 'control', 32, 240, 'Note', { value: 'Bench 2' });
  add('enum', 'control', 32, 304, 'Range', { value: 1 });
  add('led', 'indicator', 280, 48, 'Pass');
  add('led', 'indicator', 336, 48, 'Fail', { props: { onToken: 'bad' } });
  add('gauge', 'indicator', 280, 112, 'Current', { value: 42 });
  add('numeric', 'indicator', 280, 272, 'Reading', { value: 1.234, props: { format: '%.3f', unit: 'A' }, w: 128 });
  add('errorBox', 'indicator', 456, 48, 'Error');
  add('button', 'control', 456, 112, 'Measure');
  return doc;
}

function SinePanel(): JSX.Element {
  const [v, setV] = useState(0);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let i = 0;
    const t = window.setInterval(() => {
      i++;
      setV(Math.sin(i / 8) + 0.1 * Math.sin(i / 1.7));
      setTick(i);
    }, 30);
    return () => window.clearInterval(t);
  }, []);
  return (
    <div style={{ padding: 24, display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>Chart: sine, 200 points of history</div>
      <ChartView kind="chart" value={v} tick={tick} history={200} runId="r1" width={620} height={280} />
      <div>Graph: two waveforms</div>
      <ChartView kind="graph" width={620} height={200}
        value={[{ t0: 0, dt: 0.01, y: Array.from({ length: 100 }, (_, k) => Math.sin(k / 8)) },
          { t0: 0, dt: 0.01, y: Array.from({ length: 100 }, (_, k) => Math.cos(k / 8)) }]} />
    </div>
  );
}

function PanelPage(): JSX.Element {
  const [doc, setDoc] = useState(sampleDoc);
  const ref = useRef<PanelEditorHandle>(null);
  const [log, setLog] = useState('');
  const onApply = (ops: EditOp[], label: string) => {
    setDoc((d) => ops.reduce(applyOp, d));
    setLog(label);
  };
  return (
    <div style={{ height: '100vh' }}>
      <PanelEditor ref={ref} doc={doc} onApply={onApply} resources={['SIM::dmm', 'bench-psu']} />
      <div data-testid="log" style={{ position: 'fixed', right: 12, bottom: 8, fontSize: 11 }}>{log}</div>
    </div>
  );
}

const DUAL_PATH = 'controls/dual-readout.lfcontrol';

function CompositePage(): JSX.Element {
  const ctl = useMemo(dualReadout, []);
  const [doc, setDoc] = useState(() => {
    let d = newProgram('Composite');
    d.panel.width = 760; d.panel.height = 360;
    const place = (role: 'control' | 'indicator', x: number, y: number, w: number, value: unknown, label: string) => {
      const op = addCompositeItemOp(d, ctl, DUAL_PATH, role, { x, y }, (() => { let n = 0; return () => `c${role[0]}${x}${++n}`; })());
      if (op.op !== 'addPanelItem') throw new Error('unexpected op');
      d = applyOp(d, { ...op, item: { ...op.item, w, value, label } });
    };
    place('control', 32, 56, 248, { a: 3.3, b: 1.25 }, 'Rail 1');
    place('indicator', 32, 152, 400, { a: 12, b: -0.5 }, 'Rail 2 (wide)');
    place('indicator', 32, 248, 144, { a: 5, b: 5 }, 'Rail 3 (narrow)');
    return d;
  });
  const ref = useRef<PanelEditorHandle>(null);
  const load = (path: string) => (path === DUAL_PATH ? ctl : undefined);
  const onApply = (ops: EditOp[]) => setDoc((d) => ops.reduce(applyOp, d));
  return (
    <div style={{ height: '100vh', display: 'flex' }}>
      <div style={{ width: 200, padding: 8 }}>
        <ControlPalette projectControls={[{ path: DUAL_PATH, name: ctl.name }]} onPick={(e) => e.path && ref.current?.addComposite(e.path, e.role)} />
      </div>
      <div style={{ flex: 1 }}><PanelEditor ref={ref} doc={doc} onApply={onApply} loadControl={load} /></div>
    </div>
  );
}

function RunPage(): JSX.Element {
  const [doc] = useState(sampleDoc);
  const [vals, setVals] = useState<Record<string, unknown>>({});
  const reading = doc.panel.items.find((p) => p.label === 'Reading')?.id ?? '';
  const led = doc.panel.items.find((p) => p.label === 'Pass')?.id ?? '';
  useEffect(() => {
    let i = 0;
    const t = window.setInterval(() => { i++; setVals({ [reading]: 1 + Math.sin(i / 5), [led]: i % 10 < 6 }); }, 100);
    return () => window.clearInterval(t);
  }, [reading, led]);
  return <div style={{ height: '100vh' }}><PanelEditor doc={doc} onApply={() => undefined} runValues={vals} onSetControl={() => undefined} /></div>;
}

function QuickAddPage(): JSX.Element {
  const entries = useMemo(() => [...NODES, ...controlCatalogEntries(),
    { id: 'sub:./filter.lfp', title: 'Moving Average', aliases: ['subprogram'], category: 'Subprograms', kind: 'sub' as const }], []);
  return (
    <>
      <div style={{ padding: 24 }}>Diagram area behind the overlay.</div>
      <QuickAdd entries={entries} initialQuery={new URLSearchParams(location.search).get('q') ?? ''} hint="Will connect to Add: result" onPick={() => undefined} onClose={() => undefined} />
    </>
  );
}

function PalettesPage(): JSX.Element {
  return (
    <div style={{ display: 'flex', gap: 16, padding: 24, height: 520 }}>
      <NodePalette entries={NODES} onPick={() => undefined} />
      <ControlPalette onPick={() => undefined} />
    </div>
  );
}

function ComparePage(): JSX.Element {
  const [a, b] = useMemo(() => {
    const before = structuredClone(sampleDoc());
    before.diagram.nodes = [];
    before.diagram.nodes.push(
      { id: 'n1', kind: 'const', x: 40, y: 40, config: { type: { k: 'f64' }, value: 3 } },
      { id: 'n2', kind: 'num.add', x: 240, y: 60, config: {} },
      { id: 'n3', kind: 'num.mul', x: 240, y: 160, config: {} },
      { id: 'n4', kind: 'num.inc', x: 440, y: 60, config: {} },
    );
    before.diagram.wires.push(
      { id: 'w1', from: { node: 'n1', port: 'value' }, to: { node: 'n2', port: 'a' } },
      { id: 'w2', from: { node: 'n1', port: 'value' }, to: { node: 'n3', port: 'a' } },
      { id: 'w3', from: { node: 'n2', port: 'sum' }, to: { node: 'n4', port: 'value' } },
    );
    const after = structuredClone(before);
    after.diagram.nodes.find((n) => n.id === 'n1')!.config.value = 5;
    after.diagram.nodes = after.diagram.nodes.filter((n) => n.id !== 'n3');
    after.diagram.wires = after.diagram.wires.filter((w) => w.id !== 'w2');
    after.diagram.nodes.push({ id: 'n5', kind: 'num.sub', x: 240, y: 230, label: 'Offset', config: {} });
    after.diagram.wires.push({ id: 'w4', from: { node: 'n1', port: 'value' }, to: { node: 'n5', port: 'a' } });
    after.diagram.nodes.find((n) => n.id === 'n2')!.x = 280;
    after.panel.items[0].label = 'Supply voltage';
    return [before, after];
  }, []);
  return <div style={{ height: '100vh' }}><CompareWindow a={a} b={b} labelA="Last commit" labelB="Working copy" onClose={() => undefined} /></div>;
}

function GitPage(): JSX.Element {
  const api = useMemo<GitPanelApi>(() => ({
    isRepo: async () => true,
    status: async () => [
      { path: 'programs/psu-ramp.lfp', staged: 'M', unstaged: ' ' },
      { path: 'programs/dmm-chart.lfp', staged: ' ', unstaged: 'M' },
      { path: 'programs/limits.lfp', staged: '?', unstaged: '?' },
      { path: 'notes.txt', staged: ' ', unstaged: 'D' },
    ],
    stage: async () => undefined, unstage: async () => undefined, commit: async () => undefined,
    log: async () => [
      { hash: 'a1b2c3d4e5', short: 'a1b2c3d', author: 'Sam', date: '2026-12-10T09:00:00Z', subject: 'Add limit check to the ramp' },
      { hash: 'b2c3d4e5f6', short: 'b2c3d4e', author: 'Sam', date: '2026-12-08T09:00:00Z', subject: 'First chart of the DMM' },
      { hash: 'c3d4e5f6a7', short: 'c3d4e5f', author: 'Lee', date: '2026-12-01T09:00:00Z', subject: 'Start the project' },
    ],
  }), []);
  return <div style={{ width: 280, height: '100vh', borderRight: '1px solid var(--border)' }}><GitPanel api={api} onCompare={() => undefined} onSetUpMerge={() => undefined} /></div>;
}

function TreePage(): JSX.Element {
  const [doc, setDoc] = useState<ProjectDoc>({ format: 'labflow.project', version: 1, name: 'Power supply bench', programs: ['ramp.lfp', 'limits.lfp', 'lib/filter.lfp', 'report.lfp'],
    instruments: [{ alias: 'bench-dmm', resource: 'TCPIP0::192.168.1.40::5025::SOCKET' }, { alias: 'psu', resource: 'SIM::PSU' }] });
  const [idn, setIdn] = useState<Record<string, IdentifyState>>({
    psu: { status: 'ok', text: 'LabFlow,SIM-PSU,0,1.0' }, 'bench-dmm': { status: 'error', text: 'No reply from TCPIP0::192.168.1.40::5025::SOCKET within 2000 ms (sent: *IDN?)' },
  });
  const root = '/Users/sam/bench';
  return (
    <div style={{ width: 240, height: '100vh', boxSizing: 'border-box', padding: '10px 8px', background: 'var(--panel)', borderRight: '1px solid var(--border)', overflow: 'auto' }}>
      <ProjectTree
        project={{ doc, path: `${root}/bench.lfproj` }} activePath={`${root}/ramp.lfp`} dirtyPaths={[`${root}/limits.lfp`]}
        dependencies={[{ path: '/Users/sam/shared/scale.lfp', missing: false }, { path: '/Users/sam/old/gone.lfp', missing: true }]}
        identify={idn}
        onOpenProgram={() => undefined}
        onNewProgram={async (name) => { if (/^ramp$/i.test(name)) throw new Error('A file named ramp.lfp already exists in the project folder.'); setDoc((d) => ({ ...d, programs: [...d.programs, `${name}.lfp`] })); }}
        onRenameProgram={(rel, name) => setDoc((d) => ({ ...d, programs: d.programs.map((p) => (p === rel ? `${name}.lfp` : p)) }))}
        onRemoveProgram={(rel) => setDoc((d) => ({ ...d, programs: d.programs.filter((p) => p !== rel) }))}
        onIdentify={(a) => setIdn((m) => ({ ...m, [a]: { status: 'ok', text: 'LabFlow,SIM-DMM,0,1.0' } }))}
        onOpenDependency={() => undefined} onOpenInstruments={() => undefined}
      />
    </div>
  );
}

const guideFiles = import.meta.glob('../../../docs/help/*.md', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const helpGuides = Object.entries(guideFiles).map(([path, text]) => parseGuide(path.split('/').pop() ?? path, text)).sort((a, b) => a.order - b.order);
const helpNodes = parseNodeReference(referenceText);

function HelpPage(): JSX.Element {
  return <HelpWindow guides={helpGuides} nodes={helpNodes} initialQuery="" initialSelection="structures" onClose={() => undefined} />;
}

const queryNumberMeta: NodeMeta = {
  kind: 'instr.queryNumber', title: 'Query Number', category: 'Instruments', aliases: ['measure'], glyph: '?', effects: 'instrument', pack: 'core',
  doc: helpNodes.find((n) => n.kind === 'instr.queryNumber')?.doc ?? '',
  inputs: [
    { id: 'session', label: 'session', type: { k: 'session' } }, { id: 'command', label: 'command', type: { k: 'string' } },
    { id: 'errIn', label: 'error in', type: { k: 'error' }, optional: true },
  ],
  outputs: [
    { id: 'session', label: 'session', type: { k: 'session' } }, { id: 'value', label: 'value', type: { k: 'f64' } }, { id: 'errOut', label: 'error out', type: { k: 'error' } },
  ],
  defaultPorts: { inputs: [], outputs: [] }, configSchema: {},
};

function ContextPage(): JSX.Element {
  const catalog = useMemo(() => ({ get: (k: string) => (k === 'instr.queryNumber' ? queryNumberMeta : undefined) }), []);
  return (
    <div style={{ height: '100vh', background: 'var(--bg)', backgroundImage: 'radial-gradient(var(--grid) 1px, transparent 1px)', backgroundSize: '16px 16px' }}>
      <div style={{ position: 'absolute', left: 80, top: 100, padding: '10px 16px', border: '2px solid var(--accent)', borderRadius: 8, background: 'var(--card)', color: 'var(--fg)', fontSize: 13 }}>Query Number</div>
      <ContextHelp target={{ kind: 'node', nodeKind: 'instr.queryNumber' }} catalog={catalog} locked={false} onToggleLock={() => undefined} onClose={() => undefined} onMore={() => undefined} />
    </div>
  );
}

function findDocs(): Record<string, ProgramDoc> {
  const a = structuredClone(sampleDoc());
  a.name = 'Ramp';
  a.diagram.nodes.push(
    { id: 'n1', kind: 'num.add', x: 0, y: 0, label: 'Add offset', config: {} },
    { id: 'n2', kind: 'const', x: 0, y: 0, config: { type: { k: 'f64' }, value: 3.3 } },
    { id: 'n3', kind: 'instr.queryNumber', x: 0, y: 0, config: {} },
    { id: 'n4', kind: 'sub', x: 0, y: 0, config: { path: 'lib/filter.lfp' } });
  a.diagram.notes.push({ id: 'nt', x: 0, y: 0, text: 'Offset comes from the calibration sheet' });
  const b = newProgram('Limits');
  b.diagram.nodes.push({ id: 'm1', kind: 'cmp.inRange', x: 0, y: 0, label: 'Offset check', config: {} });
  return { A: a, B: b };
}

function FindPage(): JSX.Element {
  const docs = useMemo(findDocs, []);
  const titles: Record<string, string> = { 'num.add': 'Add', 'instr.queryNumber': 'Query Number', 'cmp.inRange': 'In Range', const: 'Constant', sub: 'Subprogram' };
  const [picked, setPicked] = useState('');
  return (
    <div style={{ position: 'relative', height: '100vh' }}>
      <div style={{ padding: 24, color: 'var(--subtle)' }}>Diagram area behind Find. {picked}</div>
      <FindPanel docs={docs} titleOf={(k) => titles[k]} initialQuery={new URLSearchParams(location.search).get('q') ?? 'off'} onJump={(r) => setPicked(`Jumped to ${r.docName} ${r.id}`)} onClose={() => undefined} />
    </div>
  );
}

function InstrumentsPage(): JSX.Element {
  const api = useMemo<InstrumentsApi>(() => ({
    find: async () => [
      { resource: 'USB0::0x0957::0x1755::MY57001234::INSTR', via: 'usb', description: 'USB test and measurement device' },
      { resource: 'TCPIP0::192.168.1.40::5025::SOCKET', via: 'mdns', description: 'bench-dmm on the local network' },
      { resource: 'ASRL/dev/cu.usbserial-1410::INSTR', via: 'serial', description: 'USB serial adapter' },
      { resource: 'SIM::DMM', via: 'sim', description: 'Simulated multimeter' },
      { resource: 'SIM::PSU', via: 'sim', description: 'Simulated power supply' },
      { resource: 'SIM::SCOPE', via: 'sim', description: 'Simulated oscilloscope' },
    ],
    identify: async (r) => {
      if (r.startsWith('ASRL')) throw new Error(`No reply from ${r} within 2000 ms (sent: *IDN?)`);
      return r.startsWith('USB') ? 'KEYSIGHT TECHNOLOGIES,34461A,MY57001234,A.03.01' : r.startsWith('TCPIP') ? 'RIGOL TECHNOLOGIES,DP832,DP8C1,00.01.16' : 'LabFlow,SIM-DMM,0,1.0';
    },
    daqDevices: async () => classifyUsbDaq([{ vid: 0x3923, pid: 0x7272 }, { vid: 0x0cd5, pid: 0x0007 }]),
  }), []);
  const [aliases, setAliases] = useState([{ alias: 'psu', resource: 'SIM::PSU' }]);
  const [auto] = useState(true);
  useEffect(() => {
    const t = window.setTimeout(() => {
      const rows = (r: string) => document.querySelector(`[data-testid="resource-${r}"]`);
      const click = (el: Element | null | undefined, text: string) => (Array.from(el?.querySelectorAll('button') ?? []).find((b) => b.textContent?.startsWith(text)) as HTMLButtonElement | undefined)?.click();
      click(rows('USB0::0x0957::0x1755::MY57001234::INSTR'), 'Identify');
      click(rows('ASRL/dev/cu.usbserial-1410::INSTR'), 'Identify');
      window.setTimeout(() => { click(rows('USB0::0x0957::0x1755::MY57001234::INSTR'), 'Add to project'); }, 150);
    }, 200);
    return () => window.clearTimeout(t);
  }, []);
  return <InstrumentsWindow api={api} aliases={aliases} autoFind={auto} onAddAlias={(alias, resource) => setAliases((a) => [...a, { alias, resource }])} onClose={() => undefined} />;
}

function CleanUpPage(): JSX.Element {
  const base = useMemo(() => [
    { id: 'a', t: 'Constant', x: 40, y: 200, w: 72, h: 32 }, { id: 'b', t: 'Constant', x: 60, y: 20, w: 72, h: 32 }, { id: 'c', t: 'Add', x: 130, y: 120, w: 96, h: 56 },
    { id: 'd', t: 'Multiply', x: 150, y: 40, w: 96, h: 56 }, { id: 'e', t: 'For Loop', x: 100, y: 260, w: 240, h: 120 }, { id: 'f', t: 'Chart', x: 20, y: 330, w: 96, h: 40 },
  ], []);
  const wires = [['a', 'c'], ['b', 'c'], ['c', 'd'], ['c', 'e'], ['d', 'f']];
  const moved = useMemo(() => {
    const out = cleanUpFrame({ nodes: base.map((n) => ({ id: n.id, kind: 'x', x: n.x, y: n.y, w: n.w, h: n.h, config: {} })), notes: [],
      wires: wires.map(([f, t], i) => ({ id: `w${i}`, from: { node: f, port: 'o' }, to: { node: t, port: 'i' } })) }, Object.fromEntries(base.map((n) => [n.id, { w: n.w, h: n.h }])));
    return new Map(out.map((o) => [o.id, o]));
  }, [base]);
  const view = (title: string, tidy: boolean) => {
    const pos = (id: string) => (tidy ? moved.get(id)! : base.find((n) => n.id === id)!);
    const dim = (id: string) => base.find((n) => n.id === id)!;
    return (
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ margin: '0 0 6px', color: 'var(--muted)' }}>{title}</div>
        <svg viewBox="0 0 760 420" width="100%" style={{ background: 'var(--bg)', border: '1px solid var(--border)' }}>
          {wires.map(([f, t]) => <path key={f + t} d={`M${pos(f).x + dim(f).w},${pos(f).y + dim(f).h / 2} L${pos(t).x},${pos(t).y + dim(t).h / 2}`} stroke="var(--wire-number)" strokeWidth="2" fill="none" />)}
          {base.map((n) => <g key={n.id}><rect x={pos(n.id).x} y={pos(n.id).y} width={n.w} height={n.h} rx="6" fill="var(--card)" stroke="var(--border)" /><text x={pos(n.id).x + 8} y={pos(n.id).y + 20} fill="var(--fg)" fontSize="12">{n.t}</text></g>)}
        </svg>
      </div>
    );
  };
  return <div style={{ display: 'flex', gap: 16, padding: 16 }}>{view('Before', false)}{view('After Clean Up', true)}</div>;
}


function AnalyzerPage(): JSX.Element {
  const findings: Finding[] = [
    { rule: 'while-never-stops', severity: 'error', program: 'programs/psu-ramp.lfp', frame: '', nodeId: 'n4', message: 'This While Loop never stops: its stop input is a constant false, and the loop stops on true.' },
    { rule: 'parallel-write', severity: 'error', program: 'programs/psu-ramp.lfp', frame: '', nodeId: 't2', message: 'Two branches write the indicator "Voltage" with nothing fixing their order. Wire one after the other, for example through error wires.' },
    { rule: 'error-out-unwired', severity: 'warning', program: 'programs/psu-ramp.lfp', frame: 'n4/f0', nodeId: 'n9', message: 'Query Number has its error out unwired, so a failure here goes unnoticed. Wire it on, or to an error indicator.' },
    { rule: 'instrument-not-closed', severity: 'warning', program: 'programs/dmm-chart.lfp', frame: '', nodeId: 'n2', message: 'Open Instrument opens an instrument that is never closed. Wire its session on to Close Instrument.' },
    { rule: 'unused-control', severity: 'warning', program: 'programs/dmm-chart.lfp', frame: '', nodeId: 'ctl3', message: 'The control "Delay" is not used by the diagram.' },
    { rule: 'missing-description', severity: 'info', program: 'programs/dmm-chart.lfp', frame: '', message: 'This program has no description. Add one in the Inspector so others know what it does.' },
  ];
  return <div style={{ width: 420, height: '100vh', borderRight: '1px solid var(--border)' }}><AnalyzerPanel findings={findings} onSelect={() => undefined} onAnalyze={() => undefined} /></div>;
}

function TestsPage(): JSX.Element {
  const report: TestReport = { programs: [
    { path: 'tests/limits.test.lfp', durationMs: 18, status: 'pass', checks: [{ name: 'Supply within range', pass: true, detail: 'value 4.98, allowed 4.75 to 5.25' }] },
    { path: 'tests/ramp.test.lfp', durationMs: 142, status: 'fail', checks: [
      { name: 'Ramp end voltage', pass: false, detail: 'actual 4.62, expected 5, tolerance 0.05 (off by 0.38)', nodeId: 'n7', path: '' },
      { name: 'Start at zero', pass: true, detail: 'actual 0' }] },
    { path: 'tests/bench.test.lfp', durationMs: 3, status: 'error', checks: [], error: 'This test opens a real instrument (TCPIP0::192.168.1.5::5025::SOCKET). Tests run on simulated instruments only. Run again with --allow-real to use the bench.' },
  ] };
  return <div style={{ width: 420, height: '100vh', borderRight: '1px solid var(--border)' }}>
    <TestExplorer programs={report.programs.map((p) => p.path)} report={report} onRunAll={() => undefined} onRun={() => undefined} onSelect={() => undefined} />
  </div>;
}



function PacksPage({ openCard = false }: { openCard?: boolean }): JSX.Element {
  const api = useMemo<PackManagerApi>(() => {
    const m = (id: string, name: string, version: string, description: string, permissions: PackPermission[]) =>
      ({ id, name, version, engineApi: 1 as const, entry: 'entry.mjs', description, author: id === 'core' ? 'TestFlow Technologies Inc.' : 'Acme Test Co.', permissions });
    let packs: InstalledPack[] = [
      { id: 'core', scope: 'core', dir: null, enabled: true, trusted: true, kinds: Array.from({ length: 212 }, (_, i) => `k${i}`),
        manifest: m('core', 'LabFlow Core', '0.1.0', 'The built-in nodes: math, logic, text, lists, files, instruments, signals, reports and more.', ['files', 'network', 'instruments', 'native']) },
      { id: 'daq-labjack', scope: 'bundled', dir: null, enabled: true, trusted: true, kinds: ['open', 'aiRead', 'aoWrite', 'diRead', 'doWrite', 'scanStart', 'scanRead', 'scanStop', 'close'].map((k) => `daq-labjack/${k}`),
        manifest: { ...m('daq-labjack', 'LabJack DAQ', '1.0.0', 'Analog and digital I/O and hardware-timed scans on LabJack T4, T7 and T8 devices, through LabJack\'s LJM library.', ['instruments', 'native']), author: 'TestFlow Technologies Inc.' } },
      { id: 'daq-mcc', scope: 'bundled', dir: null, enabled: false, trusted: true, kinds: [],
        manifest: { ...m('daq-mcc', 'MCC DAQ', '1.0.0', 'Analog and digital I/O and hardware-timed scans on MCC USB and Ethernet devices, through MCC\'s uldaq library.', ['instruments', 'native']), author: 'TestFlow Technologies Inc.' } },
      { id: 'bench-fixtures', scope: 'project', dir: '/Users/sam/Bench/packs/bench-fixtures', enabled: false, trusted: false, kinds: [],
        manifest: m('bench-fixtures', 'Bench Fixtures', '0.3.0', 'Fixture relays and DUT power sequencing for this bench.', ['instruments']) },
      { id: 'acme', scope: 'user', dir: '/Users/sam/Library/Application Support/LabFlow/packs/acme', enabled: true, trusted: true, kinds: ['acme/double', 'acme/sum'],
        manifest: m('acme', 'Acme Example Pack', '1.0.0', 'An example pack with one node that scales a number and one panel control.', []) },
      { id: 'thermal', scope: 'user', dir: '/Users/sam/Library/Application Support/LabFlow/packs/thermal', enabled: false, trusted: true, kinds: [],
        manifest: m('thermal', 'Thermal Chamber', '2.1.0', 'Ramps and soaks for SCPI thermal chambers, with a profile chart control.', ['instruments', 'files']) },
      { id: 'old-tools', scope: 'user', dir: '/Users/sam/Library/Application Support/LabFlow/packs/old-tools', enabled: true, trusted: true, kinds: [],
        manifest: m('old-tools', 'Old Tools', '0.9.0', 'Helpers from an earlier LabFlow.', ['files']), error: 'Pack old-tools could not start: Cannot find module ./helpers.mjs' },
    ];
    const done = async () => packs;
    return {
      list: done,
      pickFolder: async () => ({ ok: true, folder: '/Users/sam/Downloads/scope-tools', files: 14, bytes: 48_213, replaces: null,
        manifest: m('scope-tools', 'Scope Tools', '1.2.0', 'Eye diagrams, mask tests and jitter numbers from oscilloscope waveforms.', ['instruments', 'files']),
        permissions: [{ id: 'instruments', text: 'Open and talk to instruments' }, { id: 'files', text: 'Read and write files on this Mac' }] }),
      install: done, uninstall: done,
      setEnabled: async (id, _scope, enabled) => { packs = packs.map((p) => (p.id === id ? { ...p, enabled, trusted: true } : p)); return packs; },
    };
  }, []);
  useEffect(() => {
    if (!openCard) return;
    const t = window.setTimeout(() => document.querySelector<HTMLButtonElement>('[data-testid="install-folder"]')?.click(), 100);
    return () => window.clearTimeout(t);
  }, [openCard]);
  return <div style={{ height: '100vh' }}><PackManager api={api} hasProject onClose={() => undefined} /></div>;
}

// ---- Class Editor and the project tree with classes and a packed library -------------------


function ExamplesPage(): JSX.Element {
  return <ExamplesBrowser examples={exampleIndex} onOpen={() => undefined} onClose={() => undefined} />;
}


const SENSOR: ClassDoc = { format: 'labflow.class', version: 1, name: 'Sensor', parent: null,
  fields: [{ name: 'offset', type: { k: 'f64' }, private: false }, { name: 'tag', type: { k: 'string' }, private: false }],
  methods: [{ name: 'read', path: 'sensor/read.lfp', dynamic: true, scope: 'public' }, { name: 'describe', path: 'sensor/describe.lfp', dynamic: true, scope: 'public' }] };

function ClassPage(): JSX.Element {
  const [doc, setDoc] = useState<ClassDoc>({ format: 'labflow.class', version: 1, name: 'Thermocouple', parent: 'Sensor.lfclass',
    fields: [{ name: 'gain', type: { k: 'f64' }, private: true }, { name: 'kind', type: { k: 'string' }, private: true }, { name: 'coldJunction', type: { k: 'bool' }, private: false }],
    methods: [{ name: 'read', path: 'tc/read.lfp', dynamic: true, scope: 'public' }, { name: 'calibrate', path: 'tc/calibrate.lfp', dynamic: false, scope: 'public' },
      { name: 'linearize', path: 'tc/linearize.lfp', dynamic: false, scope: 'private' }] });
  return (
    <div style={{ height: '100vh' }}>
      <ClassEditor doc={doc} path="/Users/sam/bench/classes/Thermocouple.lfclass" ancestors={[SENSOR]} onChange={setDoc}
        onOpenMethod={() => undefined} onChooseParent={() => undefined}
        onNewMethod={(name) => setDoc((d) => ({ ...d, methods: [...d.methods, { name, path: `tc/${name}.lfp`, dynamic: false, scope: 'public' }] }))}
        onOverride={(name) => setDoc((d) => ({ ...d, methods: [...d.methods, { name, path: `tc/${name}.lfp`, dynamic: true, scope: 'public' }] }))} />
    </div>
  );
}

// Settings of the timed loop, conditional disable, in-place element and polymorphic call.
function StructureSettingsPage(): JSX.Element {
  const [nodes, setNodes] = useState(() => {
    const timed = newExtraStructure('loop.timed', 'tl', 0, 0);
    const cond = newExtraStructure('disable.cond', 'dc', 0, 0);
    cond.frames = [...(cond.frames ?? []).slice(0, 1), { id: 'f2', config: { condition: 'DEBUG == true' }, diagram: { nodes: [], wires: [], notes: [] } }, ...(cond.frames ?? []).slice(1)];
    const inplace = newExtraStructure('inplace', 'ip', 0, 0);
    inplace.config = { ...inplace.config, pairs: [{ id: 'p0', kind: 'index' }, { id: 'p1', kind: 'field', name: 'volts' }] };
    const poly: DiagramNode = { id: 'pc', kind: 'poly', x: 0, y: 0, config: { path: 'lib/describe.lfpoly', instance: 'Integer' } };
    return [timed, cond, inplace, poly];
  });
  const onEdit = (op: EditOp) => setNodes((ns) => ns.map((n) => {
    if (op.op === 'setNodeConfig' && op.id === n.id) return { ...n, config: { ...n.config, ...op.config } };
    if (op.op === 'setFrameConfig' && op.node === n.id) return { ...n, frames: n.frames?.map((f) => (f.id === op.frameId ? { ...f, config: { ...f.config, ...op.config } } : f)) };
    return n;
  }));
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, padding: 16, background: 'var(--bg)', minHeight: '100vh', alignContent: 'start' }}>
      {nodes.map((n) => (
        <div key={n.id}>
          <h4 style={{ margin: '0 0 6px', fontFamily: 'var(--font)', color: 'var(--fg)' }}>{n.id === 'tl' ? 'Timed Loop' : n.id === 'dc' ? 'Conditional Disable' : n.id === 'ip' ? 'In Place Element' : 'Describe (polymorphic)'}</h4>
          <StructureSettings frame="" node={n} instances={['Number', 'Integer', 'Text']} onEdit={onEdit}
            errors={n.id === 'dc' ? ['Conditional Disable: the condition of frame 1 cannot be read: the condition ends too early.'] : undefined} />
        </div>
      ))}
    </div>
  );
}

function TreeClassesPage(): JSX.Element {
  const doc: ProjectDoc = { format: 'labflow.project', version: 1, name: 'Thermal bench', programs: ['main.lfp', 'soak.lfp', 'classes/Sensor.lfclass', 'classes/Thermocouple.lfclass'],
    instruments: [{ alias: 'psu', resource: 'SIM::PSU' }],
    libraries: [{ path: 'libs/units.lfpack-lib', version: '1.0.0' }, { path: 'libs/old-filters.lfpack-lib' }] };
  return (
    <div style={{ width: 260, height: '100vh', boxSizing: 'border-box', padding: '10px 8px', background: 'var(--panel)', borderRight: '1px solid var(--border)', overflow: 'auto' }}>
      <ProjectTree project={{ doc, path: '/Users/sam/thermal/thermal.lfproj' }} activePath="/Users/sam/thermal/main.lfp"
        classes={[{ rel: 'classes/Sensor.lfclass', name: 'Sensor', methods: [{ name: 'read', path: 'sensor/read.lfp', dynamic: true }] },
          { rel: 'classes/Thermocouple.lfclass', name: 'Thermocouple', parent: 'Sensor', methods: [{ name: 'read', path: 'tc/read.lfp', dynamic: true }, { name: 'calibrate', path: 'tc/calibrate.lfp', dynamic: false }] }]}
        libraries={[{ rel: 'libs/units.lfpack-lib', name: 'Units', version: '1.2.0', programs: [{ name: 'CtoF', path: 'c-to-f.lfp' }, { name: 'Scale', path: 'scale.lfp' }] },
          { rel: 'libs/old-filters.lfpack-lib', name: 'Filters', version: '3.0.0', programs: [], error: 'Filters needs LabFlow 0.4.0 or newer. This is LabFlow 0.1.0.' }]}
        onOpenProgram={() => undefined} onNewProgram={() => undefined} onRenameProgram={() => undefined} onRemoveProgram={() => undefined}
        onIdentify={() => undefined} onOpenDependency={() => undefined} onOpenInstruments={() => undefined}
        onOpenClass={() => undefined} onOpenMethod={() => undefined} onPlaceLibraryProgram={() => undefined} onAddLibrary={() => undefined} onRemoveLibrary={() => undefined} />
    </div>
  );
}




const pages: Record<string, () => JSX.Element> = { panel: PanelPage, run: RunPage, chart: SinePanel, quickadd: QuickAddPage, palettes: PalettesPage, composite: CompositePage, compare: ComparePage, git: GitPage, tree: TreePage, find: FindPage, instruments: InstrumentsPage, cleanup: CleanUpPage, analyzer: AnalyzerPage, tests: TestsPage, packs: () => <PacksPage />, 'packs-install': () => <PacksPage openCard />, help: HelpPage, context: ContextPage, examples: ExamplesPage, 'structure-settings': StructureSettingsPage, class: ClassPage, 'tree-classes': TreeClassesPage };
const Page = pages[location.hash.slice(1)] ?? PanelPage;
const root = document.getElementById('root');
if (!root) throw new Error('No root element.');
createRoot(root).render(<StrictMode><Page /></StrictMode>);
