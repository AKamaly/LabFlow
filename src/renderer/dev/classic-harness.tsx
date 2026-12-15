// Dev-only page for the Classic layout: the Classic panel and diagram windows (with the palette at the cursor, the control
// palette and the Tools palette open) next to the default LabFlow panel and diagram, same program.
// Not part of the app build. Screenshot: node e2e/classic-shot.mjs
import { createRoot } from 'react-dom/client';
import '../theme/tokens.css';
import './harness-tokens.css';
import '../shell/shell.css';
import '../classic/classic-tokens.css';
import '../classic/classic.css';
import exampleText from '../../../examples/add-two-numbers.lfp?raw';
import { fakeRegistry } from '../../engine/test-fixtures';
import { describe } from '../../shared/catalog';
import { classicFrameName } from '../../shared/classic';
import type { ProgramDoc } from '../../shared/model/types';
import { ClassicWindow } from '../classic/ClassicWindow';
import { useClassic } from '../classic/store';
import { DiagramEditor } from '../diagram/DiagramEditor';
import { PanelSurface } from '../shell/PanelSlot';
import { Catalog, useCatalog } from '../store/catalog';
import { useMirror } from '../store/mirror';

const PATH = '/Users/demo/LabFlow/add-two-numbers.lfp';
const metas = describe(fakeRegistry());
const doc = JSON.parse(exampleText) as ProgramDoc;
// The harness catalog's Add names its output 'result' (the app's names it 'value').
for (const w of doc.diagram.wires) if (w.from.node === 'add') w.from.port = 'result';
// An integer constant into a Multiply, so the two number shades show side by side.
doc.diagram.nodes.push(
  { id: 'k', kind: 'const', x: 240, y: 200, config: { type: { k: 'i32' }, value: 10 } },
  { id: 'mul', kind: 'num.mul', x: 360, y: 180, config: {} },
);
doc.diagram.wires.push(
  { id: 'wk', from: { node: 'k', port: 'value' }, to: { node: 'mul', port: 'b' } },
  { id: 'wm', from: { node: 'add', port: 'result' }, to: { node: 'mul', port: 'a' } },
);

(window as unknown as { lf: unknown }).lf = {
  doc: { apply: async () => ({ ok: true, value: undefined }), open: async () => ({ ok: true, value: null }), list: async () => [] },
  catalog: { get: async () => metas, ports: async () => ({ error: 'No dynamic ports in the harness.' }) },
  onMenuCommand: () => () => undefined,
};
useCatalog.setState({ catalog: new Catalog(metas), version: 1 });
useMirror.setState({ docs: { d1: doc }, paths: { d1: PATH }, tabs: ['d1'], activeDoc: 'd1', viewMode: { d1: 'diagram' } });
useClassic.setState({
  layout: 'classic',
  palettes: {
    [classicFrameName('d1', 'diagram')]: { clientX: 24, clientY: 250, frame: '', x: 24, y: 250, pinned: false },
    [classicFrameName('d1', 'panel')]: { clientX: 260, clientY: 70, frame: '', x: 260, y: 40, pinned: true },
  },
  tools: { [classicFrameName('d1', 'diagram')]: { x: 600, y: 60 } },
});

const cell = (title: string, child: JSX.Element, classic: boolean) => (
  <section className={classic ? 'lf-classic' : undefined} style={{ display: 'flex', flexDirection: 'column', minHeight: 0, border: '1px solid var(--border)' }}>
    <h2 style={{ margin: 0, padding: '4px 8px', font: '600 12px var(--font)', background: 'var(--panel)', color: 'var(--fg)' }}>{title}</h2>
    <div style={{ position: 'relative', flex: 1, minHeight: 0 }}>{child}</div>
  </section>
);

function Page(): JSX.Element {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gridTemplateRows: '1fr 1fr', gap: 8, height: '100vh', padding: 8, boxSizing: 'border-box', background: 'var(--bg)' }}>
      {cell('Classic: panel window', <ClassicWindow docId="d1" surface="panel" win={window} />, true)}
      {cell('Classic: diagram window', <ClassicWindow docId="d1" surface="diagram" win={window} />, true)}
      {cell('LabFlow layout: panel', <PanelSurface docId="d1" />, false)}
      {cell('LabFlow layout: diagram', <DiagramEditor docId="d1" />, false)}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Page />);
