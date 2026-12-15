// Routes menu commands to the shell, the diagram and main. Commands owned by later tasks say so in a toast.
import type { EditOp, FramePath } from '../../shared/model/types';
import type { CompileSummary, MenuCommand } from '../../shared/ipc';
import { diagramBus } from '../diagram/context';
import { abortRun, startRun, stepRun, togglePause, useRun } from '../run/run-store';
import { programOf, useDebug } from '../run/debug-store';
import { applyOps, useMirror } from '../store/mirror';
import { openDataLog, openGitPanel, gitDir } from './Overlays';
import { makeCurrentValuesDefaultOps } from '../panel/ops';
import { useClassic } from '../classic/store';
import { askPrompt, openSheet, useShellUi } from './shell-ui';
import { compileErrorsFor } from './compile';
import { focusedDocument, isEditableElement } from './realms';
import { refreshControls } from './controls-store';
import { useHelp } from '../help/store';
import { t } from '../i18n';

const NOT_YET: Partial<Record<MenuCommand, string>> = {};

/**
 * File > Print to PDF prints what the window shows of the active program (its diagram, panel or both;
 * print styles leave out the rest of the window) to a PDF the user names.
 */
async function printPdf(docId: string | null): Promise<void> {
  const s = useMirror.getState();
  if (!docId || !s.docs[docId]) {
    s.toast(t('appShell.openAProgramToPrint'));
    return;
  }
  const r = await report(window.lf.print.pdf(s.docs[docId].name));
  if (r) s.toast(t('appShell.savedPdf', { file: r.split('/').pop() ?? r }));
}

/** Tools > Build Application opens the dialog, or says why it cannot run here. */
async function openBuildApp(): Promise<void> {
  const s = useMirror.getState();
  const support = await window.lf.build.support();
  if (!support.ok) {
    await askPrompt({ title: t('menu.tools.buildApp'), detail: support.reason, buttons: [{ id: 'ok', label: t('common.ok'), primary: true }], cancelId: 'ok' });
    return;
  }
  if (!s.project) {
    s.toast(t('build.openProjectFirst'));
    return;
  }
  useShellUi.getState().set({ buildApp: true });
}

async function report<T>(p: Promise<{ ok: true; value: T } | { ok: false; error: string }>): Promise<T | undefined> {
  const r = await p;
  if (!r.ok) {
    useMirror.getState().toast(r.error, 'bad');
    return undefined;
  }
  return r.value;
}

/**
 * The ops that remove every broken wire of this doc's own diagram. Errors from subprograms in the same compile are
 * left out: wire ids are per program (w1, w2, ...), so they would name the caller's healthy wires (I3).
 */
export function brokenWireOps(summary: CompileSummary | undefined, docId: string, path: string | null, programId?: string): EditOp[] {
  const byFrame = new Map<FramePath, Set<string>>();
  for (const e of compileErrorsFor(summary, docId, path, programId).errors) {
    if (e.wireId) byFrame.set(e.frame, (byFrame.get(e.frame) ?? new Set()).add(e.wireId));
  }
  return [...byFrame].sort((a, b) => b[0].length - a[0].length).map(([frame, ids]) => ({ op: 'deleteItems', frame, ids: [...ids] }));
}

/** Removes every wire the last compile named as broken in the active doc. */
async function removeBrokenWires(docId: string): Promise<void> {
  const s = useMirror.getState();
  const ops = brokenWireOps(s.compile[docId], docId, s.paths[docId] ?? null, s.docs[docId]?.id);
  if (!ops.length) s.toast(t('commands.thereAreNoBrokenWires'));
  else await applyOps(docId, ops, 'Remove broken wires');
}

/** Edit > Create Subprogram from Selection (Cmd+Shift+M, I11): asks a name, then main makes it in one undo step. */
async function createSubprogram(docId: string): Promise<void> {
  const s = useMirror.getState();
  const sel = s.selection;
  const nodes = sel.kind === 'diagram' && sel.docId === docId ? sel.items.filter((i) => i.type === 'node') : [];
  if (!nodes.length) {
    s.toast(t('subprogram.selectNodes'));
    return;
  }
  const frame = nodes[0].frame;
  if (nodes.some((n) => n.frame !== frame)) {
    s.toast(t('subprogram.oneFrame'));
    return;
  }
  if (!s.paths[docId]) {
    s.toast(t('subprogram.saveFirst'));
    return;
  }
  const a = await askPrompt({
    title: t('subprogram.title'), detail: t('subprogram.savedBeside'),
    input: { label: t('subprogram.nameLabel'), value: t('subprogram.defaultName') },
    buttons: [{ id: 'cancel', label: t('common.cancel') }, { id: 'create', label: t('common.create'), primary: true }], cancelId: 'cancel',
  });
  if (a.button !== 'create') return;
  const r = await report(window.lf.subprogram.create(docId, frame, nodes.map((n) => n.id), a.text));
  if (r) s.toast(t('subprogram.made', { file: r.path.split('/').pop() ?? r.path }));
}

/** Undo and Redo act on the text field with focus in the focused window (a Classic window's own document, I13). */
function undoTarget(): Document | null {
  const d = focusedDocument();
  return d && isEditableElement(d.activeElement) ? d : null;
}

export async function runCommand(cmd: MenuCommand): Promise<void> {
  const s = useMirror.getState();
  const doc = s.activeDoc;
  const lf = window.lf;
  switch (cmd) {
    case 'file.newProgram':
      await report(lf.doc.create());
      return;
    case 'file.newProject':
      await report(lf.project.create());
      return;
    case 'file.open':
      await report(lf.doc.open());
      return;
    // Projects, Build Application, Print to PDF, Keyboard Shortcuts.
    case 'file.openProject':
      await report(lf.project.open());
      return;
    case 'file.closeProject':
      if (!s.project) s.toast(t('appShell.noProjectIsOpen'));
      else await report(lf.projects.close());
      return;
    case 'tools.buildApp':
      await openBuildApp();
      return;
    case 'file.printPdf':
      await printPdf(doc);
      return;
    case 'help.shortcuts':
      useShellUi.getState().set({ shortcuts: true });
      return;
    case 'file.close':
      if (doc) await report(lf.doc.close(doc));
      return;
    case 'file.save':
      if (doc) await report(lf.doc.save(doc));
      return;
    case 'file.saveAs':
      if (doc) await report(lf.doc.saveAs(doc));
      return;
    case 'file.saveAll':
      for (const id of s.tabs) if (s.dirty[id]) await report(lf.doc.save(id));
      return;
    case 'file.revert':
      if (doc) await report(lf.doc.revert(doc));
      return;
    case 'edit.undo':
    case 'edit.redo': {
      const field = undoTarget();
      if (field) {
        field.execCommand(cmd === 'edit.undo' ? 'undo' : 'redo');
        return;
      }
      if (doc) {
        const done = await report(cmd === 'edit.undo' ? lf.doc.undo(doc) : lf.doc.redo(doc));
        if (done === false) s.toast(cmd === 'edit.undo' ? t('commands.nothingToUndo') : t('commands.nothingToRedo'));
      }
      return;
    }
    case 'edit.createSubprogram':
      if (doc) await createSubprogram(doc);
      return;
    case 'edit.duplicate':
      diagramBus.emit('duplicate');
      return;
    case 'edit.quickAdd':
      s.ui.openQuickAdd();
      return;
    // I15: Find, Clean Up, Instruments.
    case 'edit.find':
      useShellUi.getState().set({ find: !useShellUi.getState().find });
      return;
    case 'edit.cleanUp':
      if (!doc) return;
      if (s.viewMode[doc] === 'panel') s.setViewMode(doc, 'diagram');
      diagramBus.emit('cleanUp');
      return;
    case 'tools.instruments':
      useShellUi.getState().set({ instruments: true });
      return;
    // I20: help, context help and the examples browser.
    case 'help.help':
      useHelp.getState().openHelp();
      return;
    case 'help.contextHelp':
      useHelp.getState().toggleContext();
      return;
    case 'tools.examplesBrowser':
      useHelp.getState().openExamples();
      return;
    case 'file.newType': {
      const r = await report(lf.typedef.create());
      if (r) await openSheet({ typedef: { path: r.path } });
      return;
    }
    // Shell integration 3.
    case 'app.settings':
      useShellUi.getState().set({ settings: true });
      return;
    case 'file.newControl': {
      const r = await report(lf.controls.create());
      if (!r) return;
      await refreshControls();
      s.toast(t('commands.createdFindItUnderProject', { value: r.path.split('/').pop() }));
      return;
    }
    case 'file.newClass': {
      const r = await report(lf.classes.create());
      if (!r) return;
      useShellUi.getState().set({ treeVersion: useShellUi.getState().treeVersion + 1 });
      await openSheet({ classFile: r.path });
      return;
    }
    case 'file.newFromTemplate':
      useShellUi.getState().set({ templates: true });
      return;
    case 'tools.buildPackedLibrary':
      if (!s.project) {
        s.toast(t('commands.openAProjectFirstA'));
        return;
      }
      useShellUi.getState().set({ buildLibrary: true });
      return;
    case 'project.addPackedLibrary': {
      if (!s.project) {
        s.toast(t('commands.openAProjectFirst'));
        return;
      }
      const r = await report(lf.classes.addLibrary());
      if (r) useShellUi.getState().set({ treeVersion: useShellUi.getState().treeVersion + 1 });
      return;
    }
    case 'tools.packs':
      useShellUi.getState().set({ packs: true });
      return;
    // I16: analyzer and tests need a project.
    case 'tools.analyze':
    case 'tools.runTests':
      if (!s.project) {
        s.toast(t('commands.openAProjectFirstAnalyze'));
        return;
      }
      useShellUi.getState().set({ panel: cmd === 'tools.analyze' ? 'analyzer' : 'tests' });
      return;
    case 'edit.removeBrokenWires':
      if (doc) await removeBrokenWires(doc);
      return;
    case 'view.toggleSurface':
      if (doc) s.toggleSurface(doc);
      return;
    case 'view.split':
      if (doc) s.setViewMode(doc, s.viewMode[doc] === 'split' ? 'diagram' : 'split');
      return;
    case 'view.nodePalette':
      s.ui.togglePalette('node');
      return;
    case 'view.controlPalette':
      s.ui.togglePalette('control');
      return;
    case 'view.project':
      s.toggleDock('left');
      return;
    case 'view.inspector':
      s.toggleDock('inspector');
      return;
    case 'view.errors':
      if (s.docks.bottom && s.docks.bottomTab === 'errors') s.toggleDock('bottom', false);
      else s.showBottom('errors');
      return;
    case 'view.probes':
      s.showBottom('probes');
      return;
    case 'view.agent':
      // The TestFlow Agent is TestFlow's hosted product: this opens it in the browser, as the top bar button does.
      void window.lf.app.openTestFlow();
      return;
    case 'view.zoomIn':
      diagramBus.emit('zoomIn');
      return;
    case 'view.zoomOut':
      diagramBus.emit('zoomOut');
      return;
    case 'view.zoomFit':
      diagramBus.emit('zoomFit');
      return;
    // Run controls.
    case 'run.run':
    case 'run.continuous':
      if (doc) await startRun(doc, cmd === 'run.continuous');
      else s.toast(t('commands.openAProgramToRun'));
      return;
    case 'run.pause':
      if (doc) togglePause(doc);
      return;
    case 'run.abort':
      if (doc) abortRun(doc);
      return;
    // I21: debugging.
    case 'run.highlight':
      useDebug.getState().toggleHighlight();
      return;
    case 'run.stepOver':
    case 'run.stepInto':
    case 'run.stepOut':
      if (doc) await stepRun(doc, cmd === 'run.stepOver' ? 'over' : cmd === 'run.stepInto' ? 'into' : 'out');
      else s.toast(t('commands.openAProgramToStep'));
      return;
    case 'run.breakpoint': {
      const sel = s.selection;
      const nodes = sel.kind === 'diagram' && sel.docId === doc ? sel.items.filter((i) => i.type === 'node') : [];
      if (!doc || !nodes.length) {
        s.toast(t('commands.selectANodeOnThe'));
        return;
      }
      for (const n of nodes) useDebug.getState().toggleBreakpoint(programOf(doc), n.frame, n.id);
      return;
    }
    case 'edit.makeDefault': {
      // I9: the values come from the run store (the one place control values live), not from a mounted editor.
      // Minor 2: in Classic every program has its panel window, so the view mode does not matter there.
      const classic = useClassic.getState().layout === 'classic';
      if (doc && s.docs[doc] && (classic || s.viewMode[doc] !== 'diagram')) {
        await applyOps(doc, makeCurrentValuesDefaultOps(s.docs[doc], useRun.getState().controls[doc] ?? {}), 'Make current values default');
      } else s.toast(t('commands.showThePanelCmdE'));
      return;
    }
    // I6, I8: data logs, compare, git, import.
    case 'file.openDataLog':
      await openDataLog();
      return;
    case 'file.importLabview':
      await report(lf.importLabview.run());
      return;
    case 'tools.compare':
      await report(lf.compare.open(doc ?? undefined));
      return;
    case 'view.git':
      openGitPanel();
      return;
    case 'project.gitMerge': {
      const dir = gitDir();
      if (!dir) {
        s.toast(t('overlays.saveTheProgramOrOpen'));
        return;
      }
      const r = await lf.git.setUpMerge(dir);
      s.toast(r.ok ? t('overlays.gitNowMergesLabflowPrograms') : r.error, r.ok ? 'info' : 'bad');
      return;
    }
    default: {
      const msg = NOT_YET[cmd];
      if (msg) s.toast(msg);
    }
  }
}
