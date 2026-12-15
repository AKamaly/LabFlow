// Shell integration 2: windows mounted over the shell (Find, Instruments, and the later I16-I22 windows).
import { useEffect, useMemo, useState } from 'react';
import type { Finding } from '../../engine/analyzer/rules';
import type { TestReport } from '../../engine/testing/runner';
import type { FramePath } from '../../shared/model/types';
import { AnalyzerPanel } from '../run/AnalyzerPanel';
import { TestExplorer } from '../run/TestExplorer';
import type { ProgramDoc } from '../../shared/model/types';
import { isAbsPath, parentDir } from '../../shared/model/paths';
import { useCatalog } from '../store/catalog';
import { useMirror } from '../store/mirror';
import { FindPanel } from './FindPanel';
import { jumpTo } from './find-jump';
import { InstrumentsWindow, type InstrumentsApi } from './InstrumentsWindow';
import { PackManager } from './PackManager';
import { TypedefSheet } from './TypedefSheet';
import { joinPath, useShellUi } from './shell-ui';
import { BuildLibraryDialog } from './BuildLibraryDialog';
import { ClassSheet } from './ClassSheet';
import { SettingsSheet } from './SettingsSheet';
import { TemplateDialog } from './TemplateDialog';
import { AppShellWindows } from './AppShellWindows';
import { t as tr } from '../i18n';

async function value<T>(p: Promise<{ ok: true; value: T } | { ok: false; error: string }>): Promise<T> {
  const r = await p;
  if (!r.ok) throw new Error(r.error);
  return r.value;
}

const instrumentsApi: InstrumentsApi = {
  find: () => value(window.lf.instruments.find()),
  identify: (resource) => value(window.lf.instruments.identify(resource)),
  daqDevices: () => value(window.lf.instruments.daqDevices()),
};

/** Find (Cmd+F, I15): floats in the top right of the canvas, over every open program. */
export function FindSlot(): JSX.Element | null {
  const open = useShellUi((s) => s.find);
  const docs = useMirror((s) => s.docs);
  const tabs = useMirror((s) => s.tabs);
  const catalogVersion = useCatalog((s) => s.version);
  const open_ = useMemo(() => Object.fromEntries(tabs.filter((id) => docs[id]).map((id) => [id, docs[id]])) as Record<string, ProgramDoc>, [docs, tabs]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const titleOf = useMemo(() => (kind: string) => useCatalog.getState().catalog.get(kind)?.title, [catalogVersion]);
  if (!open) return null;
  const close = () => useShellUi.getState().set({ find: false });
  return <FindPanel docs={open_} titleOf={titleOf} onJump={(r) => { jumpTo(r); close(); }} onClose={close} />;
}

/** Opens a program (absolute path, or relative to the project folder) and selects a node in it. */
export async function revealNode(program: string, frame: FramePath, nodeId?: string): Promise<void> {
  const m = useMirror.getState();
  const dir = m.project ? parentDir(m.project.path) : '';
  const abs = isAbsPath(program) || program.startsWith('untitled:') ? program : joinPath(dir, program);
  let docId = m.tabs.find((id) => m.paths[id] === abs) ?? (abs.startsWith('untitled:') ? abs.slice('untitled:'.length) : undefined);
  if (!docId) {
    const r = await window.lf.doc.open(abs);
    if (!r.ok || !r.value) {
      if (!r.ok) m.toast(r.error, 'bad');
      return;
    }
    docId = r.value;
  }
  jumpTo({ docId, docName: '', target: nodeId ? 'node' : 'note', frame, id: nodeId ?? '', field: 'label', text: '', detail: '' });
}

/** Tools > Analyze Project and Tools > Run Tests (I16), in a sheet over the canvas. */
function ToolsSheet({ which }: { which: 'analyzer' | 'tests' }): JSX.Element {
  const [findings, setFindings] = useState<Finding[] | null>(null);
  const [programs, setPrograms] = useState<string[]>([]);
  const [report, setReport] = useState<TestReport | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const toast = (t: string) => useMirror.getState().toast(t, 'bad');
  const analyzeNow = async () => {
    setBusy('analyze');
    const r = await window.lf.projectTools.analyze();
    setBusy(null);
    if (r.ok) setFindings(r.value);
    else toast(r.error);
  };
  const runNow = async (only?: string) => {
    setBusy(only ?? 'all');
    const r = await window.lf.projectTools.runTests(only);
    setBusy(null);
    if (!r.ok) {
      toast(r.error);
      return;
    }
    setReport((prev) => {
      if (!only || !prev) return r.value;
      const fresh = new Map(r.value.programs.map((p) => [p.path, p]));
      return { programs: [...prev.programs.map((p) => fresh.get(p.path) ?? p), ...r.value.programs.filter((p) => !prev.programs.some((q) => q.path === p.path))] };
    });
  };
  useEffect(() => {
    if (which === 'analyzer') void analyzeNow();
    else void window.lf.projectTools.testPrograms().then(setPrograms);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [which]);
  const close = () => useShellUi.getState().set({ panel: null });
  return (
    <div className="lf-sheet-backdrop">
      <div className="lf-sheet tools" role="dialog" aria-label={which === 'analyzer' ? tr('common.analyzer') : tr('common.testExplorer')} data-testid={`sheet-${which}`}>
        <div className="lf-sheet-head"><span>{which === 'analyzer' ? tr('common.analyzeProject') : tr('common.tests')}</span><span className="lf-grow" />
          {which === 'tests' && busy ? <button data-testid="tests-stop" onClick={() => void window.lf.projectTools.abortTests()}>{tr('common.stop')}</button> : null}
          <button onClick={close}>{tr('common.close')}</button></div>
        {which === 'analyzer' ? (
          <AnalyzerPanel findings={findings} busy={busy === 'analyze'} onAnalyze={() => void analyzeNow()}
            onSelect={(f) => { close(); void revealNode(f.program, f.frame, f.nodeId); }} />
        ) : (
          <TestExplorer programs={programs} report={report} running={busy} onRunAll={() => void runNow()} onRun={(p) => void runNow(p)}
            onSelect={(prog, check) => { close(); void revealNode(check.program ?? prog, check.path ?? '', check.nodeId); }} />
        )}
      </div>
    </div>
  );
}

export function ShellWindows(): JSX.Element {
  const panel = useShellUi((s) => s.panel);
  const packs = useShellUi((s) => s.packs);
  const typedef = useShellUi((s) => s.typedef);
  const instruments = useShellUi((s) => s.instruments);
  const classFile = useShellUi((s) => s.classFile);
  const settings = useShellUi((s) => s.settings);
  const templates = useShellUi((s) => s.templates);
  const buildLibrary = useShellUi((s) => s.buildLibrary);
  const project = useMirror((s) => s.project);
  return (
    <>
      {instruments ? (
        <InstrumentsWindow
          api={instrumentsApi}
          aliases={project?.doc.instruments ?? null}
          onAddAlias={async (alias, resource) => {
            const cur = useMirror.getState().project?.doc.instruments ?? [];
            await value(window.lf.project.setInstruments([...cur.filter((i) => i.alias !== alias), { alias, resource }]));
          }}
          onClose={() => useShellUi.getState().set({ instruments: false })}
        />
      ) : null}
      {panel ? <ToolsSheet key={panel} which={panel} /> : null}
      {typedef?.path ? <TypedefSheet key={typedef.path} path={typedef.path} /> : null}
      {/* Shell integration 3. */}
      {classFile ? <ClassSheet key={classFile} path={classFile} /> : null}
      {settings ? <SettingsSheet /> : null}
      {templates ? <TemplateDialog /> : null}
      {buildLibrary ? <BuildLibraryDialog /> : null}
      <AppShellWindows />{/* Build Application, Keyboard Shortcuts */}
      {packs ? (
        <div className="lf-sheet-backdrop">
          <div className="lf-sheet packs">
            <PackManager api={window.lf.packs} hasProject={!!project} onClose={() => useShellUi.getState().set({ packs: false })}
              onChanged={() => void useCatalog.getState().load()} />
          </div>
        </div>
      ) : null}
    </>
  );
}
