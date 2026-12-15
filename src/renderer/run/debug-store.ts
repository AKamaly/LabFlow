// The renderer's debug store. It folds engine events into the debug view, holds breakpoints and probes,
// and sends pause, resume, step and setDebug to the engine through a sink the shell installs (App.tsx).
import { create } from 'zustand';
import type { EngineEvent, EngineRequest } from '../../engine/contracts';
import type { DebugConfig, StepKind } from '../../engine/debug/controller';
import type { FramePath } from '../../shared/model/types';
import { frameKey, useMirror } from '../store/mirror';
import {
  debugId, debugSettings, initialDebug, markResumed, reduceDebug, removeProbe, runDebugField, toggleBreakpoint, toggleProbe,
  type DebugView,
} from './highlight';

type Sink = (req: EngineRequest) => void;
let sink: Sink | null = null;

/** The engine program key for a doc: its file path, or 'untitled:<docId>' before the first save. */
export function programOf(docId: string): string {
  return useMirror.getState().paths[docId] ?? `untitled:${docId}`;
}

/** The open doc for an engine program key, if any. */
export function docOfProgram(program: string): string | undefined {
  const { paths, tabs } = useMirror.getState();
  if (program.startsWith('untitled:')) return program.slice('untitled:'.length);
  return tabs.find((d) => paths[d] === program);
}

export interface DebugStore extends DebugView {
  /** The shell installs the engine request sink once the engine port is up. */
  setSink(s: Sink | null): void;
  onEngineEvent(e: EngineEvent, opts?: { keepWires?: boolean }): void;
  toggleHighlight(): void;
  toggleBreakpoint(program: string, frame: FramePath, nodeId: string): void;
  toggleProbe(program: string, frame: FramePath, wireId: string, label: string): void;
  removeProbe(id: string): void;
  /** I8: `runId` is the doc's own run; without it, the run the view follows. */
  pause(runId?: string): void;
  resume(runId?: string): void;
  /** Returns false when that run (or, without one, any followed run) is not active; the shell then starts one with `runField(true)`. */
  step(kind: StepKind, runId?: string): boolean;
  /** The `debug` field for the next run request. */
  runField(startPaused?: boolean): DebugConfig | undefined;
}

export const useDebug = create<DebugStore>()((set, get) => {
  const send = (req: EngineRequest) => sink?.(req);
  const live = () => {
    const s = get();
    return s.runId && s.engine !== 'idle' ? s.runId : null;
  };
  /** Mid-run changes go to the engine at once. */
  const sync = () => {
    const runId = live();
    if (runId) send({ t: 'setDebug', runId, ...debugSettings(get()) });
  };
  return {
    ...initialDebug(),
    setSink: (s) => {
      sink = s;
    },
    onEngineEvent: (e, opts) => {
      const before = get().paused;
      set((s) => reduceDebug(s, e, Date.now(), opts));
      const p = get().paused;
      if (p && p !== before) revealPaused(p.program, p.path);
    },
    toggleHighlight: () => {
      set((s) => ({ highlight: !s.highlight }));
      sync();
    },
    toggleBreakpoint: (program, frame, nodeId) => {
      set((s) => toggleBreakpoint(s, debugId(program, frame, nodeId)));
      sync();
    },
    toggleProbe: (program, frame, wireId, label) => {
      set((s) => toggleProbe(s, program, frame, wireId, label));
      sync();
    },
    removeProbe: (id) => {
      set((s) => removeProbe(s, id));
      sync();
    },
    pause: (given) => {
      const runId = given ?? live();
      if (runId) send({ t: 'pause', runId });
    },
    resume: (given) => {
      const runId = given ?? live();
      if (!runId) return;
      set((s) => markResumed(s, runId));
      send({ t: 'resume', runId });
    },
    step: (kind, given) => {
      const runId = given ?? live();
      if (!runId) return false;
      set((s) => markResumed(s, runId));
      send({ t: 'step', runId, kind });
      return true;
    },
    runField: (startPaused = false) => runDebugField(get(), startPaused),
  };
});

/**
 * Shows where the run paused: the program's tab (opening the file if needed, which is how Step Into a subprogram
 * lands in the child), the diagram surface, and the Case or Sequence frames on the way to the node.
 */
export function revealPaused(program: string, path: FramePath, openIfClosed = true): void {
  const m = useMirror.getState();
  const docId = docOfProgram(program);
  if (!docId) {
    if (openIfClosed && !program.startsWith('untitled:') && typeof window !== 'undefined' && window.lf?.doc) {
      void window.lf.doc.open(program).then(() => revealPaused(program, path, false));
    }
    return;
  }
  if (m.activeDoc !== docId) m.setActive(docId);
  if (m.viewMode[docId] === 'panel') m.setViewMode(docId, 'diagram');
  const parts = path ? path.split('/') : [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    m.setVisibleFrame(frameKey(docId, parts.slice(0, i).join('/'), parts[i]), parts[i + 1]);
  }
}
