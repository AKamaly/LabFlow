// IPC channel names and the typed API the preload exposes as `window.lf`.
// Later tasks extend IPC and LfApi; keep edits append-only.
import type { Patch } from 'immer';
import type { CompileError, EngineEvent, EngineRequest } from '../engine/contracts';
import type { EditOp, FramePath, ProgramDoc, ProjectDoc } from './model/types';
import type { NodeMeta, PortsResult } from './catalog';

export const IPC = {
  appVersion: 'app:version',
  appOpenSignUp: 'app:openSignUp',
  appOpenSignIn: 'app:openSignIn',
  // The TestFlow Agent button: opens TestFlow in the browser.
  appOpenTestFlow: 'app:openTestFlow',
  // Documents, projects, menus, catalog.
  docOpen: 'doc:open',
  docCreate: 'doc:create',
  docSave: 'doc:save',
  docSaveAs: 'doc:saveAs',
  docClose: 'doc:close',
  docRevert: 'doc:revert',
  docApply: 'doc:apply',
  docUndo: 'doc:undo',
  docRedo: 'doc:redo',
  docList: 'doc:list',
  docCompile: 'doc:compile',
  docEvent: 'doc:event',
  projectOpen: 'project:open',
  projectCreate: 'project:create',
  projectAddProgram: 'project:addProgram',
  projectSetInstruments: 'project:setInstruments',
  menuCommand: 'menu:command',
  catalogGet: 'catalog:get',
  catalogPorts: 'catalog:ports',
  // Shell integration (I1-I12): runs, engine requests, dialogs, recovery, tools.
  runStart: 'run:start',
  engineSend: 'engine:send',
  dialogFile: 'dialog:file',
  dialogSaveBytes: 'dialog:saveBytes',
  /** A chart's Copy Image puts a PNG on the system clipboard. */
  captureCopyImage: 'capture:copyImage',
  recoveryList: 'recovery:list',
  recoveryRestore: 'recovery:restore',
  recoveryDiscard: 'recovery:discard',
  logOpen: 'log:open',
  compareOpen: 'compare:open',
  gitIsRepo: 'git:isRepo',
  gitStatus: 'git:status',
  gitLog: 'git:log',
  gitStage: 'git:stage',
  gitUnstage: 'git:unstage',
  gitCommit: 'git:commit',
  gitShowFile: 'git:showFile',
  gitSetUpMerge: 'git:setUpMerge',
  importLabview: 'import:labview',
  shellEvent: 'shell:event',
  // Shell integration 2 (I15): project tree, Instruments window.
  projectNewProgram: 'project:newProgram',
  projectRenameProgram: 'project:renameProgram',
  projectRemoveProgram: 'project:removeProgram',
  projectDependencies: 'project:dependencies',
  instrumentsFind: 'instruments:find',
  instrumentsIdentify: 'instruments:identify',
  instrumentsDaqDevices: 'instruments:daqDevices',
  // I16: analyzer and tests.
  toolsAnalyze: 'tools:analyze',
  toolsTestPrograms: 'tools:testPrograms',
  toolsRunTests: 'tools:runTests',
  toolsAbortTests: 'tools:abortTests',
  // I17: packs (the same strings as src/main/packs/ipc.ts PACK_IPC) and pack controls.
  packsList: 'packs:list',
  packsPickFolder: 'packs:pickFolder',
  packsInstall: 'packs:install',
  packsUninstall: 'packs:uninstall',
  packsSetEnabled: 'packs:setEnabled',
  catalogControls: 'catalog:controls',
  // I20: help content, the examples list, and open-a-copy of an example.
  helpContent: 'help:content',
  helpExamples: 'help:examples',
  helpOpenExample: 'help:openExample',
  // Save Image of a panel item, captured from the window.
  runCaptureImage: 'run:captureImage',
  // I22: typedef files.
  typedefNew: 'typedef:new',
  typedefRead: 'typedef:read',
  typedefApply: 'typedef:apply',
  // Shell integration 3: composite controls (I18), the LabVIEW bridge token (I13), classes and packed libraries,
  // and templates.
  controlList: 'control:list',
  controlRead: 'control:read',
  controlSave: 'control:save',
  controlNew: 'control:new',
  bridgeList: 'bridge:list',
  bridgeSetToken: 'bridge:setToken',
  bridgeClearToken: 'bridge:clearToken',
  // Settings > Python.
  pythonGet: 'python:get',
  pythonSet: 'python:set',
  pythonCheck: 'python:check',
  classNew: 'class:new',
  classRead: 'class:read',
  classSave: 'class:save',
  classNewMethod: 'class:newMethod',
  classTree: 'class:tree',
  packlibBuild: 'packlib:build',
  projectAddLibrary: 'project:addLibrary',
  projectRemoveLibrary: 'project:removeLibrary',
  templateList: 'template:list',
  templateDefaultDir: 'template:defaultDir',
  templateCreate: 'template:create',
  // Fix wave (renderer): dirty Class and Type editor sheets join the close and quit prompts; Create Subprogram.
  sheetDirty: 'sheet:dirty',
  sheetClosed: 'sheet:closed',
  docCreateSubprogram: 'doc:createSubprogram',
  // Projects from File, recent files on the start screen, Build Application, Print to PDF, shortcuts.
  projectClose: 'project:close',
  recentList: 'recent:list',
  buildSupport: 'build:support',
  buildSave: 'build:save',
  buildRun: 'build:run',
  printPdf: 'print:pdf',
  menuShortcuts: 'menu:shortcuts',
} as const;

// ----------- ---------------------------------------------------------------

/** Every menu command id. Menu clicks reach the renderer through `lf.menu.onCommand`. */
export const MENU_COMMANDS = [
  'app.settings',
  'file.newProgram', 'file.newProject', 'file.open', 'file.close', 'file.save', 'file.saveAs', 'file.saveAll',
  'file.revert', 'file.printPdf',
  'edit.undo', 'edit.redo', 'edit.duplicate', 'edit.quickAdd', 'edit.find', 'edit.cleanUp', 'edit.removeBrokenWires',
  'edit.createSubprogram', 'edit.makeDefault',
  'view.toggleSurface', 'view.split', 'view.nodePalette', 'view.controlPalette', 'view.project', 'view.inspector',
  'view.errors', 'view.probes', 'view.agent', 'view.zoomIn', 'view.zoomOut', 'view.zoomFit',
  'run.run', 'run.continuous', 'run.pause', 'run.abort', 'run.stepOver', 'run.stepInto', 'run.stepOut', 'run.highlight',
  'run.breakpoint',
  'tools.instruments', 'tools.nodeReference', 'tools.examples',
  'help.help', 'help.logFolder', 'help.copyDiagnostics', 'help.reportBug',
  // Shell integration (I6, I8).
  'file.openDataLog', 'file.importLabview', 'tools.compare', 'project.gitMerge', 'view.git',
  // Shell integration 2 (I16-I22).
  'tools.analyze', 'tools.runTests', 'tools.packs',
  'tools.examplesBrowser', 'help.contextHelp', 'file.newType',
  // Shell integration 3.
  'file.newControl', 'file.newClass', 'file.newFromTemplate', 'tools.buildPackedLibrary', 'project.addPackedLibrary',
  // Project, theme, Build Application and shortcuts.
  'file.openProject', 'file.closeProject', 'tools.buildApp', 'help.shortcuts',
] as const;
export type MenuCommand = (typeof MENU_COMMANDS)[number];

/** A result that crosses IPC: failures carry a plain-English message instead of a thrown error. */
export type LfResult<T> = { ok: true; value: T } | { ok: false; error: string };

export interface OpenDocInfo { docId: string; doc: ProgramDoc; path: string | null; dirty: boolean }

/** Events main sends about open documents. The renderer mirror applies them in order. */
export type DocEvent =
  | ({ t: 'opened'; replaces?: string } & OpenDocInfo)
  | { t: 'patches'; docId: string; patches: Patch[] }
  | { t: 'dirty'; docId: string; dirty: boolean }
  | { t: 'saved'; docId: string; path: string }
  | { t: 'closed'; docId: string }
  | { t: 'project'; project: ProjectDoc | null; path: string | null };

/**
 * What `doc:compile` returns. It is the engine's CompileResult without the ExecGraph (which never crosses
 * the process boundary): `graph` is always null here.
 */
export type CompileSummary =
  | { ok: true; graph: null; coercions: { program: string; frame: FramePath; wireId: string }[] }
  | { ok: false; errors: CompileError[]; coercions: { program: string; frame: FramePath; wireId: string }[] };

export interface LfApi {
  app: {
    version(): Promise<string>;
    /** Open TestFlow sign-up, sign-in, or TestFlow itself (the TestFlow Agent button) in the browser. Main owns the URLs; the renderer passes none. */
    openSignUp(): Promise<void>;
    openSignIn(): Promise<void>;
    openTestFlow(): Promise<void>;
  };
  doc: {
    /** Opens `path`, or asks for a file when no path is given. Resolves null when the user cancels. */
    open(path?: string): Promise<LfResult<string | null>>;
    create(): Promise<LfResult<string>>;
    save(docId: string): Promise<LfResult<string | null>>;
    saveAs(docId: string): Promise<LfResult<string | null>>;
    /** Asks Save / Don't Save / Cancel when dirty. Resolves false when the user cancels. */
    close(docId: string): Promise<LfResult<boolean>>;
    revert(docId: string): Promise<LfResult<string>>;
    apply(docId: string, ops: EditOp[], label: string): Promise<LfResult<void>>;
    undo(docId: string): Promise<LfResult<boolean>>;
    redo(docId: string): Promise<LfResult<boolean>>;
    /** Every open document, for a renderer that reloads. */
    list(): Promise<OpenDocInfo[]>;
    compile(docId: string): Promise<CompileSummary>;
    onEvent(cb: (e: DocEvent) => void): () => void;
  };
  project: {
    open(path?: string): Promise<LfResult<ProjectDoc | null>>;
    create(): Promise<LfResult<ProjectDoc | null>>;
    addProgram(programPath: string): Promise<LfResult<ProjectDoc>>;
    setInstruments(instruments: ProjectDoc['instruments']): Promise<LfResult<ProjectDoc>>;
  };
  menu: { onCommand(cb: (cmd: MenuCommand) => void): () => void };
  catalog: {
    get(): Promise<NodeMeta[]>;
    /** Ports for a node whose ports depend on its config (NodeMeta.inputs or outputs is 'dynamic'). */
    ports(kind: string, config: Record<string, unknown>): Promise<PortsResult>;
  };
}

// ---- Shell integration (I1-I12) -------------------------------------

/** Engine requests the renderer may send. `run` goes through `run.start`, which locks the doc in main. */
// No raw `io` or `discover` from the page. Raw SCPI would skip the run lock;
// Find and Identify go through main (project-ipc.ts instrumentService).
export const RENDERER_ENGINE_REQUESTS = ['abort', 'pause', 'resume', 'step', 'setControl', 'setDebug', 'dialogResult',
  'cameraResult', 'uiEvent', 'panelActionResult', 'uiProp'] as const;
export type RendererEngineRequest = Extract<EngineRequest, { t: (typeof RENDERER_ENGINE_REQUESTS)[number] }>;

export interface RunStarted { runId: string; root: string }
export interface RunStartOptions { runId?: string; debug?: { highlightMs: number; breakpoints: string[]; probes: string[]; startPaused?: boolean };
  /** A fixed seed repeats the run's random numbers. */
  seed?: number }
export interface RecoveryOffer { docId: string; path: string | null; savedAt: number; name: string }
export type LogFileData = { path: string; log: import('./datalog/snapshot').LogSnapshot };

/** Events main sends for things the shell shows outside a doc. */
export type ShellEvent =
  | { t: 'recovery'; entries: RecoveryOffer[] }
  | { t: 'compare'; a: ProgramDoc; b: ProgramDoc; labelA: string; labelB: string }
  | { t: 'imported'; programs: number; outDir: string; report: string }
  // Shell integration 2: the node catalog changed (packs reloaded); the renderer loads it again.
  | { t: 'catalog' }
  // I19: a run main started that the renderer did not; the run bar and panel follow it.
  | { t: 'runStarted'; docId: string; runId: string; root: string }
  // Shell integration 3: File > Open picked a class file; the shell opens it in the Class Editor.
  | { t: 'openClass'; path: string }
  // Fix wave (renderer): main is closing the window or quitting; the renderer answers a dirty Class or Type editor
  // sheet (Save / Don't Save / Cancel) and replies on `sheet:closed` with the same reqId.
  | { t: 'closeSheet'; reqId: string };

export interface ShellApi {
  run: {
    /**
     * Compiles, locks the doc and starts the engine. `controls` are current control values by item id. The
     * renderer may pick the run id, so it can match engine events that arrive before this call resolves.
     */
    start(docId: string, controls: Record<string, unknown>, opts?: RunStartOptions): Promise<LfResult<RunStarted>>;
  };
  engine: {
    send(req: RendererEngineRequest): Promise<LfResult<void>>;
    /** Engine events, straight from the engine process over a MessagePort, plus crash results from main. */
    onEvent(cb: (e: EngineEvent) => void): () => void;
  };
  dialog: {
    /** A native open, save or folder dialog. Resolves null when the user cancels. */
    file(mode: 'open' | 'save' | 'folder', title?: string, filters?: { name: string; extensions: string[] }[]): Promise<string | null>;
    /** Asks for a path and writes the bytes there. Resolves the path, or null when cancelled. */
    saveBytes(defaultName: string, bytes: Uint8Array): Promise<LfResult<string | null>>;
  };
  recovery: {
    list(): Promise<RecoveryOffer[]>;
    restore(docId: string): Promise<LfResult<string>>;
    discard(docId: string): Promise<LfResult<void>>;
  };
  shell: { onEvent(cb: (e: ShellEvent) => void): () => void };
  log: { open(path?: string): Promise<LfResult<LogFileData | null>> };
  compare: {
    /** Asks for two programs and opens them in Compare. `a` defaults to the given open doc. */
    open(docId?: string): Promise<LfResult<boolean>>;
  };
  /** Git for the folder of the active program (or the open project). Same shape as GitPanel's GitPanelApi. */
  git: {
    isRepo(dir: string): Promise<boolean>;
    status(dir: string): Promise<import('./git-types').FileStatus[]>;
    stage(dir: string, paths: string[]): Promise<void>;
    unstage(dir: string, paths: string[]): Promise<void>;
    commit(dir: string, message: string): Promise<void>;
    log(dir: string, path?: string): Promise<import('./git-types').CommitInfo[]>;
    /** A file's text at a commit, or null when it did not exist there. */
    showFile(dir: string, rev: string, path: string): Promise<string | null>;
    setUpMerge(dir: string): Promise<LfResult<void>>;
  };
  importLabview: { run(path?: string): Promise<LfResult<{ programs: number; outDir: string } | null>> };
}

// ---- Shell integration 2 (I13-I22) -------------------------------------------------------------------------------

export interface ShellApi2 {
  projectTree: {
    /** Creates `<name>.lfp` in the project folder, adds it and opens it. */
    newProgram(name: string): Promise<LfResult<ProjectDoc>>;
    /** Renames the file; closed programs that call it are rewritten on disk. Open ones: see renameProgramRefs. */
    renameProgram(relPath: string, name: string): Promise<LfResult<{ doc: ProjectDoc; oldPath: string; newPath: string }>>;
    /** Removes the program from the project. The file stays. */
    removeProgram(relPath: string): Promise<LfResult<ProjectDoc>>;
    dependencies(): Promise<LfResult<{ path: string; missing: boolean }[]>>;
  };
  instruments: {
    find(): Promise<LfResult<import('../engine/contracts').DiscoveredResource[]>>;
    identify(resource: string): Promise<LfResult<string>>;
    daqDevices(): Promise<LfResult<import('../io/daq/usb-daq').UsbDaqDevice[]>>;
  };
  /** I16: the open project's analyzer findings and unit tests, run in main. */
  projectTools: {
    analyze(): Promise<LfResult<import('../engine/analyzer/rules').Finding[]>>;
    testPrograms(): Promise<string[]>;
    /** `only` runs the test programs whose listed path contains it. */
    runTests(only?: string): Promise<LfResult<import('../engine/testing/runner').TestReport>>;
    /** Stops the tests that are running. */
    abortTests(): Promise<void>;
  };
  /** I17: Tools > Packs. Failures reject with a plain message (the Pack Manager shows it). */
  packs: import('./packs').PackManagerApi;
  /** I17: pack control kinds (the Control Palette lists them; their components load from lfpack://). */
  packControls: { list(): Promise<import('./catalog').ControlMeta[]> };
  /** Captures a rectangle of the window (CSS pixels) to a PNG file. */
  capture: { image(rect: { x: number; y: number; width: number; height: number }, path: string): Promise<LfResult<void>>;
    /** Puts PNG bytes (a chart's Copy Image) on the system clipboard. */
    copyImage(png: Uint8Array): Promise<LfResult<void>> };
  /** I22: typedef files (.lftype). */
  typedef: {
    /** Asks where to save, writes a new number type and resolves its path and doc (null when cancelled). */
    create(): Promise<LfResult<{ path: string; doc: import('./model/typedef').TypeDefDoc } | null>>;
    read(path: string): Promise<LfResult<import('./model/typedef').TypeDefDoc>>;
    /** Saves the edit and updates every open program that uses the type (one undo step each). */
    apply(path: string, before: import('./model/typedef').TypeDefDoc, after: import('./model/typedef').TypeDefDoc):
      Promise<LfResult<import('./model/typedef').PropagateResult>>;
  };
  /** I20: Help window, Context Help and the Examples browser. */
  help: {
    content(): Promise<LfResult<{ guides: import('./help/content').Guide[]; nodes: import('./help/content').RefNode[]; referenceText: string }>>;
    examples(): Promise<LfResult<import('./help/examples').ExampleEntry[]>>;
    /** Copies the example to ~/Documents/LabFlow/Examples (never over an existing copy) and opens it. */
    openExample(path: string): Promise<LfResult<string>>;
  };
}

// ---- Shell integration 3 -----------------------------------------------------------------------------------------

/** The Python 3 that Call Python uses, as Settings > Python shows it. */
export interface PythonCheck { version: string; executable: string; automatic: boolean }

/** A saved LabVIEW bridge token, as the Settings window shows it: never the token itself. */
export interface BridgeTokenInfo { host: string; port: number; hint: string }

/** A class file opened in the Class Editor, with its parent chain (nearest first) for Override and inherited fields. */
export interface ClassFile { path: string; doc: import('./model/classdoc').ClassDoc; ancestors: import('./model/classdoc').ClassDoc[] }

export interface PackLibBuildRequest {
  name: string;
  libraryVersion: string;
  /** Project-relative paths of the programs callers may use. */
  programs: string[];
  includeSource: boolean;
}

/** The project tree's class rows (the same shape as ProjectTree's ClassTreeInfo). */
export interface ClassTreeEntry { rel: string; name: string; parent?: string; methods: { name: string; path: string; dynamic: boolean }[]; error?: string }
/** The project tree's packed library rows (ProjectTree's LibraryTreeInfo). */
export interface LibraryTreeEntry { rel: string; name: string; version: string; programs: { name: string; path: string }[]; error?: string }

export interface TemplateSummary { id: string; name: string; description: string; params: { key: string; label: string; default: string }[] }

export interface ShellApi3 {
  /** I18: the project's .lfcontrol files (paths relative to the project folder), read and written by absolute path. */
  controls: {
    list(): Promise<LfResult<{ path: string; name: string }[]>>;
    read(path: string): Promise<LfResult<import('../renderer/panel/composite/control-file').ControlDoc>>;
    save(path: string, doc: import('../renderer/panel/composite/control-file').ControlDoc): Promise<LfResult<void>>;
    /** Asks where to save and writes a starter control. Null when cancelled. */
    create(): Promise<LfResult<{ path: string; doc: import('../renderer/panel/composite/control-file').ControlDoc } | null>>;
  };
  /** I13: LabVIEW bridge tokens in the Keychain. The renderer can set and clear a token, never read one. */
  bridge: {
    list(): Promise<LfResult<BridgeTokenInfo[]>>;
    /** `address` is LVBRIDGE::host::port or host:port. */
    setToken(address: string, token: string): Promise<LfResult<BridgeTokenInfo>>;
    clearToken(address: string): Promise<LfResult<void>>;
  };
  /** Settings > Python. An empty path means LabFlow finds Python 3 itself. */
  python: {
    get(): Promise<LfResult<string>>;
    set(path: string): Promise<LfResult<string>>;
    /** Finds Python 3 at `path` (default: the saved setting) and gives its version. */
    check(path?: string): Promise<LfResult<PythonCheck>>;
  };
  /** Class files and packed libraries. */
  classes: {
    create(): Promise<LfResult<ClassFile | null>>;
    read(path: string): Promise<LfResult<ClassFile>>;
    save(path: string, doc: import('./model/classdoc').ClassDoc): Promise<LfResult<void>>;
    /**
     * Writes a new method program beside the class, adds the method to `doc` and saves the class. `override` copies
     * the parent method's connector and makes the method dynamic. Resolves the saved class and the program's path.
     */
    newMethod(path: string, doc: import('./model/classdoc').ClassDoc, name: string, override: boolean):
      Promise<LfResult<{ doc: import('./model/classdoc').ClassDoc; methodPath: string }>>;
    /** The project tree's Classes and Libraries sections. */
    tree(): Promise<LfResult<{ classes: ClassTreeEntry[]; libraries: LibraryTreeEntry[] }>>;
    /** Asks where to save and writes the .lfpack-lib. Resolves its path, or null when cancelled. */
    buildLibrary(req: PackLibBuildRequest): Promise<LfResult<string | null>>;
    addLibrary(): Promise<LfResult<ProjectDoc | null>>;
    removeLibrary(rel: string): Promise<LfResult<ProjectDoc>>;
  };
  /** File > New from Template. */
  templates: {
    list(): Promise<LfResult<TemplateSummary[]>>;
    /** Where new projects go by default (a folder; the dialog adds the project name). */
    defaultDir(): Promise<string>;
    /** Copies the template into `folder` (new or empty), opens the project and its first program. */
    create(id: string, folder: string, params: Record<string, string>): Promise<LfResult<{ projectPath: string; docId: string | null }>>;
  };
}

/** Fix wave (renderer). */
export interface ShellApi4 {
  sheets: {
    /** Tells main whether a Class or Type editor sheet has unsaved edits, so close and quit ask about it. */
    setDirty(dirty: boolean): void;
    /** The answer to a `closeSheet` shell event: true when the sheet is saved or discarded, false on Cancel. */
    closed(reqId: string, ok: boolean): void;
  };
  subprogram: {
    /**
     * Edit > Create Subprogram from Selection: moves nodes of one frame into a new program saved beside this one
     * (opened unsaved) and puts one sub node in their place, as one undo step.
     */
    create(docId: string, frame: FramePath, ids: string[], name: string): Promise<LfResult<{ childId: string; path: string }>>;
  };
}

/** One row of Help > Keyboard Shortcuts, read from the menu template main built. */
export interface ShortcutRow { menu: string; label: string; accelerator: string }

/** Whether Build Application can run here, and why not. */
export type BuildSupport = { ok: true } | { ok: false; reason: string };

/** Project, theme, Build Application, Print to PDF and Keyboard Shortcuts. */
export interface ShellApi5 {
  projects: {
    /** File > Close Project: closes the project's open programs (asking about unsaved ones), then the project. */
    close(): Promise<LfResult<boolean>>;
  };
  recent: {
    /** Recent programs and projects, newest first (the start screen). */
    list(): Promise<string[]>;
  };
  build: {
    support(): Promise<BuildSupport>;
    /** Saves the edited builds into the open project. */
    save(builds: NonNullable<ProjectDoc['builds']>): Promise<LfResult<ProjectDoc>>;
    /** Builds one entry of the open project into `<project folder>/builds` and resolves the app's path. */
    run(build: NonNullable<ProjectDoc['builds']>[number]): Promise<LfResult<string>>;
  };
  print: {
    /** File > Print to PDF: asks where to save and prints the window's current view (print styles hide the chrome). */
    pdf(defaultName: string): Promise<LfResult<string | null>>;
  };
  shortcuts: { list(): Promise<ShortcutRow[]> };
}

export interface LfApi extends ShellApi, ShellApi2, ShellApi3, ShellApi4, ShellApi5 {}

declare global {
  interface Window {
    lf: LfApi;
  }
}
