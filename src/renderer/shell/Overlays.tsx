// Everything that floats over the shell (I1, I6, I8): Quick Add, the Node and Control palettes, run
// dialogs from the engine, the crash-recovery offer, the data log viewer, Compare and the Git panel.
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Surface } from '../../shared/classic';
import { useClassic } from '../classic/store';
import { dialogHost, realmOpen } from './realms';
import { ShellPromptView } from './ShellPrompt';
import type { RecoveryOffer, ShellEvent } from '../../shared/ipc';
import type { LogFile } from '../../shared/datalog/format';
import { logFromSnapshot } from '../../shared/datalog/snapshot';
import { parseProgram } from '../../shared/model/schema';
import type { ProgramDoc } from '../../shared/model/types';
import { parentDir } from '../../shared/model/paths';
import { controlEntryId, type ControlEntry } from '../palette/catalog';
import { ControlPalette } from '../palette/ControlPalette';
import { NodePalette } from '../palette/NodePalette';
import { QuickAdd } from '../palette/QuickAdd';
import { adoptRun, answerDialog, useRun, type RunDialog } from '../run/run-store';
import { useCatalog } from '../store/catalog';
import { useMirror } from '../store/mirror';
import { CompareWindow } from './CompareWindow';
import { GitPanel, type GitPanelApi } from './GitPanel';
import { LogViewer } from './LogViewer';
import { allEntries, pickComposite, pickEntry, pickHint } from './pick';
import { refreshControls, useControls } from './controls-store';
import { closeDirtySheets, openSheet } from './shell-ui';
import './overlays.css';
import { t } from '../i18n';
import { projectText } from '../i18n/project';

// ---- shell-level overlay state ----------------------------------------------------------------------------

type Overlay =
  | { t: 'log'; path: string; file: LogFile }
  | { t: 'compare'; a: ProgramDoc; b: ProgramDoc; labelA: string; labelB: string }
  | { t: 'git'; dir: string }
  | null;

let setOverlayExternal: ((o: Overlay) => void) | null = null;
let setRecoveryExternal: ((r: RecoveryOffer[]) => void) | null = null;

/** Opens File > Open Data Log in the viewer. */
export async function openDataLog(path?: string): Promise<void> {
  const r = await window.lf.log.open(path);
  if (!r.ok) {
    useMirror.getState().toast(r.error, 'bad');
    return;
  }
  if (r.value) setOverlayExternal?.({ t: 'log', path: r.value.path, file: logFromSnapshot(r.value.log) });
}

/** The folder git works in: the project's, else the active program's. */
export function gitDir(): string | null {
  const s = useMirror.getState();
  const p = s.project?.path ?? (s.activeDoc ? s.paths[s.activeDoc] : null);
  return p ? parentDir(p) : null;
}

export function openGitPanel(): void {
  const dir = gitDir();
  if (!dir) {
    useMirror.getState().toast(t('overlays.saveTheProgramOrOpen'));
    return;
  }
  setOverlayExternal?.({ t: 'git', dir });
}

export function onShellEvent(e: ShellEvent): void {
  switch (e.t) {
    case 'recovery':
      setRecoveryExternal?.(e.entries);
      return;
    case 'compare':
      setOverlayExternal?.({ t: 'compare', a: e.a, b: e.b, labelA: e.labelA, labelB: e.labelB });
      return;
    case 'catalog':
      void useCatalog.getState().load();
      return;
    case 'runStarted':
      adoptRun(e.docId, e.runId, e.root);
      return;
    case 'openClass':
      void openSheet({ classFile: e.path });
      return;
    case 'closeSheet':
      // Fix wave (C1): main is closing the window or quitting; answer the dirty sheets first.
      void closeDirtySheets().then((ok) => window.lf.sheets.closed(e.reqId, ok));
      return;
    case 'imported':
      useMirror.getState().toast(t('overlays.importedProgramIntoSeeImport', { count: e.programs, outDir: e.outDir }));
  }
}

// ---- components ---------------------------------------------------------------------------------------------

/**
 * The lowest edge the floating palettes may start at: just under the panel's layout toolbar. The toolbar wraps to
 * a second row when the centre column is narrow (a narrow window, the resize-mode picker), so a fixed top would
 * cover its buttons. Measured while the palettes are open; undefined when no toolbar shows (the CSS top applies).
 */
const centre = (): ParentNode | null => document.querySelector('.lf-center');

export function usePaletteFloor(open: boolean, root: () => ParentNode | null = centre): number | undefined {
  const [floor, setFloor] = useState<number | undefined>(undefined);
  useEffect(() => {
    if (!open) {
      setFloor(undefined);
      return;
    }
    let watched: Element | null = null;
    let frame = 0;
    const ro = new ResizeObserver(() => schedule());
    const measure = () => {
      frame = 0;
      // The docked panel only: a classic panel window carries its own toolbar and the palettes do not sit under it.
      const bar = Array.from(root()?.querySelectorAll('.lf-panel-toolbar') ?? []).find((el) => !el.closest('.lf-cw-panel')) ?? null;
      if (bar !== watched) {
        if (watched) ro.unobserve(watched);
        if (bar) ro.observe(bar);
        watched = bar;
      }
      const r = bar?.getBoundingClientRect();
      const next = r && r.height > 0 ? Math.ceil(r.bottom) + 8 : undefined;
      setFloor((prev) => (prev === next ? prev : next));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    // The toolbar comes and goes with the view (Panel, Diagram, Split) and with run mode.
    const host = root();
    const mo = host ? new MutationObserver(schedule) : null;
    if (host && mo) mo.observe(host as Node, { childList: true, subtree: true });
    window.addEventListener('resize', schedule);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      ro.disconnect();
      mo?.disconnect();
      window.removeEventListener('resize', schedule);
    };
  }, [open, root]);
  return floor;
}

function Palettes(): JSX.Element | null {
  const quickAdd = useMirror((s) => s.ui.quickAddOpen);
  const palettes = useMirror((s) => s.ui.palettes);
  const active = useMirror((s) => s.activeDoc);
  const project = useMirror((s) => s.project);
  const catalogVersion = useCatalog((s) => s.version);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const entries = useMemo(() => allEntries(active), [active, project, catalogVersion]);
  const nodeEntries = useMemo(() => entries.filter((e) => e.kind !== 'control'), [entries]);
  const hint = quickAdd ? pickHint(active) : undefined;
  // I18: the project's composite controls, listed again when the palette opens or the project changes.
  const projectControls = useControls((s) => s.list);
  useEffect(() => {
    if (palettes.control) void refreshControls();
  }, [palettes.control, project]);
  const ui = useMirror.getState().ui;
  const floor = usePaletteFloor(palettes.node || palettes.control);
  const floorStyle = floor === undefined ? undefined : ({ '--lf-palette-floor': `${floor}px` } as React.CSSProperties);
  return (
    <>
      {palettes.node || palettes.control ? (
        <div className="lf-palettes" style={floorStyle}>
          {palettes.node ? <NodePalette entries={nodeEntries} onPick={(e) => void pickEntry(e)} onClose={() => ui.togglePalette('node')} /> : null}
          {palettes.control ? (
            <ControlPalette
              projectControls={projectControls}
              onPick={(c: ControlEntry) => void (c.kind === 'composite' && c.path ? pickComposite(c.path, c.role)
                : pickEntry({ id: controlEntryId(c), title: c.title, aliases: c.aliases, category: c.group, kind: 'control' }))}
              onClose={() => ui.togglePalette('control')}
            />
          ) : null}
        </div>
      ) : null}
      {quickAdd ? (
        <QuickAdd
          entries={entries}
          hint={hint}
          onClose={() => useMirror.getState().ui.closeQuickAdd()}
          onPick={(e) => {
            useMirror.getState().ui.closeQuickAdd();
            void pickEntry(e);
          }}
        />
      ) : null}
    </>
  );
}

function DialogCard({ d }: { d: RunDialog }): JSX.Element {
  const [text, setText] = useState(String(d.options['default'] ?? ''));
  // I15: a dialog the run waits on brings its window forward.
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.ownerDocument.defaultView?.focus(), []);
  // The dialog text and button names may be `@key` entries in the project's string table.
  const yes = d.options['yes'] !== undefined ? projectText(String(d.options['yes'])) : t('overlays.yes');
  const no = d.options['no'] !== undefined ? projectText(String(d.options['no'])) : t('overlays.no');
  return (
    <div className="lf-modal-backdrop lf-modal-top" data-testid="run-dialog" ref={ref}>
      <div className="lf-modal" role="dialog" aria-label={t('overlays.programDialog')}>
        <div className="lf-modal-text">{projectText(d.text)}</div>
        {d.kind === 'prompt' ? (
          <input
            className="lf-modal-input" value={text} autoFocus aria-label={t('overlays.answer')} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') answerDialog(d.reqId, text);
              if (e.key === 'Escape') answerDialog(d.reqId, null);
            }}
          />
        ) : null}
        <div className="lf-modal-buttons">
          {d.kind === 'message' ? <button className="primary" autoFocus onClick={() => answerDialog(d.reqId, true)}>{t('common.ok')}</button> : null}
          {d.kind === 'confirm' ? (
            <>
              <button onClick={() => answerDialog(d.reqId, false)}>{no}</button>
              <button className="primary" autoFocus onClick={() => answerDialog(d.reqId, true)}>{yes}</button>
            </>
          ) : null}
          {d.kind === 'prompt' ? (
            <>
              <button onClick={() => answerDialog(d.reqId, null)}>{t('common.cancel')}</button>
              <button className="primary" onClick={() => answerDialog(d.reqId, text)}>{t('common.ok')}</button>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** Run dialogs: in the main window (no props) or in one Classic window (its program and surface). */
export function RunDialogs({ docId, surface }: { docId?: string; surface?: Surface } = {}): JSX.Element | null {
  const dialogs = useRun((s) => s.dialogs);
  const runToDoc = useRun((s) => s.runToDoc);
  const focused = useClassic((s) => (s.layout === 'classic' ? s.focused : null));
  const mine = dialogs.find((d) => {
    const host = dialogHost(runToDoc[d.runId], focused, realmOpen);
    return docId ? host?.docId === docId && host.surface === surface : !host;
  });
  return mine ? <DialogCard key={mine.reqId} d={mine} /> : null;
}

function Recovery({ entries, onDone }: { entries: RecoveryOffer[]; onDone(update: (cur: RecoveryOffer[]) => RecoveryOffer[]): void }): JSX.Element {
  const act = async (e: RecoveryOffer, restore: boolean) => {
    const r = restore ? await window.lf.recovery.restore(e.docId) : await window.lf.recovery.discard(e.docId);
    if (!r.ok) useMirror.getState().toast(r.error, 'bad');
    onDone((cur) => cur.filter((x) => x.docId !== e.docId));   // Minor 5: the current list, not this render's
  };
  return (
    <div className="lf-modal-backdrop" data-testid="recovery">
      <div className="lf-modal wide" role="dialog" aria-label={t('overlays.recoverUnsavedPrograms')}>
        <div className="lf-modal-title">{t('overlays.labflowStoppedBeforeTheseChanges')}</div>
        <ul className="lf-recovery-list">
          {entries.map((e) => (
            <li key={e.docId}>
              <span className="lf-recovery-name">{e.name}</span>
              <span className="lf-recovery-meta">{e.path ?? t('overlays.neverSaved')} · {new Date(e.savedAt).toLocaleString()}</span>
              <span className="lf-grow" />
              <button onClick={() => void act(e, false)}>{t('common.discard')}</button>
              <button className="primary" onClick={() => void act(e, true)}>{t('overlays.restore')}</button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

function ShellOverlay({ o, close }: { o: NonNullable<Overlay>; close(): void }): JSX.Element {
  const api: GitPanelApi | null = o.t === 'git' ? {
    isRepo: () => window.lf.git.isRepo(o.dir),
    status: () => window.lf.git.status(o.dir),
    stage: (p) => window.lf.git.stage(o.dir, p),
    unstage: (p) => window.lf.git.unstage(o.dir, p),
    commit: (m) => window.lf.git.commit(o.dir, m),
    log: (p) => window.lf.git.log(o.dir, p),
  } : null;
  const [compare, setCompare] = useState<{ a: ProgramDoc; b: ProgramDoc; labelA: string; labelB: string } | null>(null);
  return (
    <div className="lf-sheet-backdrop">
      <div className={`lf-sheet ${o.t}`} role="dialog" aria-label={o.t === 'log' ? t('common.dataLog') : o.t === 'compare' ? t('common.compare') : t('overlays.sourceControl')}>
        {o.t === 'log' ? (
          <>
            <div className="lf-sheet-head"><span>{o.path}</span><span className="lf-grow" /><button onClick={close}>{t('common.close')}</button></div>
            <LogViewer
              file={o.file} title={o.path.slice(o.path.lastIndexOf('/') + 1)}
              onExportCsv={(name, csv) => void window.lf.dialog.saveBytes(name, new TextEncoder().encode(csv)).then((r) => {
                if (!r.ok) useMirror.getState().toast(r.error, 'bad');
              })}
            />
          </>
        ) : null}
        {o.t === 'compare' ? <CompareWindow a={o.a} b={o.b} labelA={o.labelA} labelB={o.labelB} onClose={close} /> : null}
        {o.t === 'git' && api ? (
          compare ? <CompareWindow {...compare} onClose={() => setCompare(null)} /> : (
            <>
              <div className="lf-sheet-head"><span>{t('overlays.sourceControl2', { dir: o.dir })}</span><span className="lf-grow" /><button onClick={close}>{t('common.close')}</button></div>
              <GitPanel
                api={api}
                onSetUpMerge={() => void window.lf.git.setUpMerge(o.dir).then((r) =>
                  useMirror.getState().toast(r.ok ? t('overlays.gitNowMergesLabflowPrograms') : r.error, r.ok ? 'info' : 'bad'))}
                onCompare={(path, rev) => void (async () => {
                  const [old, cur] = await Promise.all([window.lf.git.showFile(o.dir, rev, path), window.lf.git.showFile(o.dir, ':', path)]);
                  const a = old ? parseProgram(old) : null;
                  const b = cur ? parseProgram(cur) : null;
                  if (!a?.ok || !b?.ok) {
                    useMirror.getState().toast(t('overlays.thatVersionIsNotA'), 'bad');
                    return;
                  }
                  setCompare({ a: a.doc, b: b.doc, labelA: `${path} at ${rev.slice(0, 7)}`, labelB: t('overlays.stagedOrCurrent', { path }) });
                })()}
              />
            </>
          )
        ) : null}
      </div>
    </div>
  );
}

export function Overlays(): JSX.Element {
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [recovery, setRecovery] = useState<RecoveryOffer[]>([]);
  useEffect(() => {
    setOverlayExternal = setOverlay;
    setRecoveryExternal = setRecovery;
    // A reloaded renderer asks again, in case the offer went to the page before it.
    void window.lf.recovery.list().then((r) => r.length && setRecovery(r));
    return () => {
      setOverlayExternal = null;
      setRecoveryExternal = null;
    };
  }, []);
  return (
    <>
      <Palettes />
      {overlay ? <ShellOverlay o={overlay} close={() => setOverlay(null)} /> : null}
      {recovery.length ? <Recovery entries={recovery} onDone={setRecovery} /> : null}
      <RunDialogs />
      <ShellPromptView where={null} />
    </>
  );
}
