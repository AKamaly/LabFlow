import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import type { EngineEvent } from '../engine/contracts';
import { IPC, type DocEvent, type LfApi, type MenuCommand, type ShellEvent } from '../shared/ipc';
import { classicApi } from './classic';
import { i18nApi } from './i18n';
import { updateApi } from './update';

function listen<T>(channel: string, cb: (v: T) => void): () => void {
  const fn = (_e: IpcRendererEvent, v: T) => cb(v);
  ipcRenderer.on(channel, fn);
  return () => ipcRenderer.removeListener(channel, fn);
}

const invoke = <T>(channel: string, ...args: unknown[]) => ipcRenderer.invoke(channel, ...args) as Promise<T>;

// Engine events: main hands this page a MessagePort on 'lf:engine-port' (engine-host.ts
// ENGINE_PORT_CHANNEL), so events skip main. Events main makes up itself (a crash ending a run) arrive on
// 'lf:engine-event'. The port stays here; the page gets plain cloned events through the bridge.
const engineListeners = new Set<(e: EngineEvent) => void>();
const fanEngine = (e: EngineEvent) => {
  for (const l of engineListeners) l(e);
};
/** The DOM MessagePort as the preload uses it (the node tsconfig has no DOM types). */
interface PortLike { onmessage: ((m: { data: unknown }) => void) | null; start(): void; close(): void }
let enginePort: PortLike | null = null;
ipcRenderer.on('lf:engine-port', (e) => {
  enginePort?.close();
  enginePort = (e.ports[0] as unknown as PortLike | undefined) ?? null;
  if (!enginePort) return;
  enginePort.onmessage = (m) => fanEngine(m.data as EngineEvent);
  enginePort.start();
});
ipcRenderer.on('lf:engine-event', (_e, ev: EngineEvent) => fanEngine(ev));

const api: LfApi = {
  app: {
    version: () => ipcRenderer.invoke(IPC.appVersion) as Promise<string>,
    openSignUp: () => ipcRenderer.invoke(IPC.appOpenSignUp) as Promise<void>,
    openSignIn: () => ipcRenderer.invoke(IPC.appOpenSignIn) as Promise<void>,
    openTestFlow: () => ipcRenderer.invoke(IPC.appOpenTestFlow) as Promise<void>,
  },
  // Documents, projects, menus and the node catalog.
  doc: {
    open: (path) => invoke(IPC.docOpen, path),
    create: () => invoke(IPC.docCreate),
    save: (docId) => invoke(IPC.docSave, docId),
    saveAs: (docId) => invoke(IPC.docSaveAs, docId),
    close: (docId) => invoke(IPC.docClose, docId),
    revert: (docId) => invoke(IPC.docRevert, docId),
    apply: (docId, ops, label) => invoke(IPC.docApply, docId, ops, label),
    undo: (docId) => invoke(IPC.docUndo, docId),
    redo: (docId) => invoke(IPC.docRedo, docId),
    list: () => invoke(IPC.docList),
    compile: (docId) => invoke(IPC.docCompile, docId),
    onEvent: (cb) => listen<DocEvent>(IPC.docEvent, cb),
  },
  project: {
    open: (path) => invoke(IPC.projectOpen, path),
    create: () => invoke(IPC.projectCreate),
    addProgram: (programPath) => invoke(IPC.projectAddProgram, programPath),
    setInstruments: (instruments) => invoke(IPC.projectSetInstruments, instruments),
  },
  menu: {
    onCommand: (cb) => listen<MenuCommand>(IPC.menuCommand, cb),
  },
  catalog: {
    get: () => invoke(IPC.catalogGet),
    ports: (kind, config) => invoke(IPC.catalogPorts, kind, config),
  },
  // Shell integration (I1-I12).
  run: {
    start: (docId, controls, opts) => invoke(IPC.runStart, docId, controls, opts),
  },
  engine: {
    send: (req) => invoke(IPC.engineSend, req),
    onEvent: (cb) => {
      engineListeners.add(cb);
      return () => engineListeners.delete(cb);
    },
  },
  dialog: {
    file: (mode, title, filters) => invoke(IPC.dialogFile, mode, title, filters),
    saveBytes: (defaultName, bytes) => invoke(IPC.dialogSaveBytes, defaultName, bytes),
  },
  recovery: {
    list: () => invoke(IPC.recoveryList),
    restore: (docId) => invoke(IPC.recoveryRestore, docId),
    discard: (docId) => invoke(IPC.recoveryDiscard, docId),
  },
  shell: { onEvent: (cb) => listen<ShellEvent>(IPC.shellEvent, cb) },
  log: { open: (path) => invoke(IPC.logOpen, path) },
  compare: { open: (docId) => invoke(IPC.compareOpen, docId) },
  git: {
    isRepo: (dir) => invoke(IPC.gitIsRepo, dir),
    status: (dir) => invoke(IPC.gitStatus, dir),
    stage: (dir, paths) => invoke(IPC.gitStage, dir, paths),
    unstage: (dir, paths) => invoke(IPC.gitUnstage, dir, paths),
    commit: (dir, message) => invoke(IPC.gitCommit, dir, message),
    log: (dir, path) => invoke(IPC.gitLog, dir, path),
    showFile: (dir, rev, path) => invoke(IPC.gitShowFile, dir, rev, path),
    setUpMerge: (dir) => invoke(IPC.gitSetUpMerge, dir),
  },
  importLabview: { run: (path) => invoke(IPC.importLabview, path) },
  // Shell integration 2 (I15).
  projectTree: {
    newProgram: (name) => invoke(IPC.projectNewProgram, name),
    renameProgram: (rel, name) => invoke(IPC.projectRenameProgram, rel, name),
    removeProgram: (rel) => invoke(IPC.projectRemoveProgram, rel),
    dependencies: () => invoke(IPC.projectDependencies),
  },
  instruments: {
    find: () => invoke(IPC.instrumentsFind),
    identify: (resource) => invoke(IPC.instrumentsIdentify, resource),
    daqDevices: () => invoke(IPC.instrumentsDaqDevices),
  },
  packs: {
    list: () => invoke(IPC.packsList),
    pickFolder: () => invoke(IPC.packsPickFolder),
    install: (folder, scope, replace) => invoke(IPC.packsInstall, folder, scope, replace),
    uninstall: (id, scope) => invoke(IPC.packsUninstall, id, scope),
    setEnabled: (id, scope, enabled) => invoke(IPC.packsSetEnabled, id, scope, enabled),
  },
  packControls: { list: () => invoke(IPC.catalogControls) },
  typedef: {
    create: () => invoke(IPC.typedefNew),
    read: (p) => invoke(IPC.typedefRead, String(p)),
    apply: (p, before, after) => invoke(IPC.typedefApply, String(p), before, after),
  },
  capture: {
    image: (rect, p) => invoke(IPC.runCaptureImage, { x: Number(rect.x), y: Number(rect.y), width: Number(rect.width), height: Number(rect.height) }, String(p)),
    copyImage: (png) => invoke(IPC.captureCopyImage, png),
  },
  help: {
    content: () => invoke(IPC.helpContent),
    examples: () => invoke(IPC.helpExamples),
    openExample: (p) => invoke(IPC.helpOpenExample, String(p)),
  },
  projectTools: {
    analyze: () => invoke(IPC.toolsAnalyze),
    testPrograms: () => invoke(IPC.toolsTestPrograms),
    runTests: (only) => invoke(IPC.toolsRunTests, only),
    abortTests: () => invoke(IPC.toolsAbortTests),
  },
  classic: classicApi(ipcRenderer),
  i18n: i18nApi(ipcRenderer),
  update: updateApi(ipcRenderer),
  // Shell integration 3.
  controls: {
    list: () => invoke(IPC.controlList),
    read: (p) => invoke(IPC.controlRead, String(p)),
    save: (p, doc) => invoke(IPC.controlSave, String(p), doc),
    create: () => invoke(IPC.controlNew),
  },
  bridge: {
    list: () => invoke(IPC.bridgeList),
    setToken: (address, token) => invoke(IPC.bridgeSetToken, String(address), String(token)),
    clearToken: (address) => invoke(IPC.bridgeClearToken, String(address)),
  },
  python: {
    get: () => invoke(IPC.pythonGet),
    set: (path) => invoke(IPC.pythonSet, String(path)),
    check: (path) => invoke(IPC.pythonCheck, ...(path === undefined ? [] : [String(path)])),
  },
  classes: {
    create: () => invoke(IPC.classNew),
    read: (p) => invoke(IPC.classRead, String(p)),
    save: (p, doc) => invoke(IPC.classSave, String(p), doc),
    newMethod: (p, doc, name, override) => invoke(IPC.classNewMethod, String(p), doc, String(name), !!override),
    tree: () => invoke(IPC.classTree),
    buildLibrary: (req) => invoke(IPC.packlibBuild, req),
    addLibrary: () => invoke(IPC.projectAddLibrary),
    removeLibrary: (rel) => invoke(IPC.projectRemoveLibrary, String(rel)),
  },
  templates: {
    list: () => invoke(IPC.templateList),
    defaultDir: () => invoke(IPC.templateDefaultDir),
    create: (id, folder, params) => invoke(IPC.templateCreate, String(id), String(folder), { ...params }),
  },
  // Fix wave (renderer): dirty sheets in the close and quit prompts; Create Subprogram from Selection.
  sheets: {
    setDirty: (dirty) => ipcRenderer.send(IPC.sheetDirty, !!dirty),
    closed: (reqId, ok) => ipcRenderer.send(IPC.sheetClosed, String(reqId), !!ok),
  },
  subprogram: {
    create: (docId, frame, ids, name) => invoke(IPC.docCreateSubprogram, String(docId), String(frame), [...ids].map(String), String(name)),
  },
  // Close Project, recent files, Build Application, Print to PDF, Keyboard Shortcuts.
  projects: { close: () => invoke(IPC.projectClose) },
  recent: { list: () => invoke(IPC.recentList) },
  build: {
    support: () => invoke(IPC.buildSupport),
    save: (builds) => invoke(IPC.buildSave, builds),
    run: (build) => invoke(IPC.buildRun, build),
  },
  print: { pdf: (defaultName) => invoke(IPC.printPdf, String(defaultName)) },
  shortcuts: { list: () => invoke(IPC.menuShortcuts) },
};

contextBridge.exposeInMainWorld('lf', api);
