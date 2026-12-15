// The DebugController: breakpoints, Pause, Step Into / Over / Out, plus the highlight and probe settings
// the scheduler reads live. The scheduler awaits beforeNode() before every node and calls afterNode() when it is done.
//
// Stepping model:
// - A node is "inside" another when it runs in one of that structure's frames, or in a subprogram call that node made,
//   at any depth. Frame paths give the structure ('n12/f0' is inside n12); call paths give the subprogram
//   ('/s1' is the call node s1 made from the caller's call '').
// - Paused: every node that reaches beforeNode waits in a queue. The first one is announced with a 'paused' event.
// - Step Over releases the announced node. Nodes inside it run freely, and so do nodes outside it (the other queued
//   nodes are released too), so a stepped node that waits on a parallel branch (a queue, notifier or user event fed
//   by another loop) cannot deadlock (I9 of the final engine review). When the stepped node is done the controller
//   pauses again, at the next node to start.
// - Step Into does the same, but pauses at the first node that starts inside it (a subprogram's first node, or the
//   first node of a structure's frame). A node with nothing inside behaves as Step Over.
// - Step Out runs until the node that encloses the announced node is done, then pauses. At the top level it resumes.
//   Nodes outside the enclosing node run freely meanwhile, as for Step Over.
// - A breakpoint always stops, even inside a node being stepped over or in a parallel branch running meanwhile.
import type { DebugController, RunEvent } from '../contracts';

export interface DebugConfig {
  highlightMs: number;
  breakpoints: string[];
  probes: string[];
  /** Pause before the first node (Step Into or Step Over pressed while the program is not running). */
  startPaused?: boolean;
}

export type StepKind = 'over' | 'into' | 'out';

/** Breakpoint and probe ids: '<program>#<path>/<nodeId|wireId>'. */
export function debugId(program: string, path: string, id: string): string {
  return `${program}#${path}/${id}`;
}

interface Loc { program: string; path: string; nodeId: string; callPath: string }
interface Waiter { loc: Loc; release(): void }

const same = (a: Loc, b: Loc): boolean =>
  a.nodeId === b.nodeId && a.path === b.path && a.program === b.program && a.callPath === b.callPath;
const activeKey = (l: Loc): string => `${l.callPath}\0${l.program}\0${l.path}\0${l.nodeId}`;

export class DebugSession implements DebugController {
  highlightMs: number;
  breakpoints: Set<string>;
  probes: Set<string>;

  private mode: 'run' | 'paused' | 'target' = 'run';
  /** While stepping: the node being stepped over (or into, or out of). */
  private target: { loc: Loc; into: boolean } | null = null;
  private waiting: Waiter[] = [];
  /** The waiter announced with the last 'paused' event. */
  private shown: Waiter | null = null;
  /** A step asked for while paused with no node waiting yet; it applies to the next node to arrive. */
  private pendingStep: StepKind | null = null;
  /** Nodes between beforeNode and afterNode, so a subprogram's first node can find the call node that made it. */
  private active = new Map<string, { loc: Loc; n: number }>();

  constructor(cfg: DebugConfig, private emit: (e: RunEvent) => void) {
    this.highlightMs = cfg.highlightMs;
    this.breakpoints = new Set(cfg.breakpoints);
    this.probes = new Set(cfg.probes);
    if (cfg.startPaused) this.mode = 'paused';
  }

  /** True while the run is held at a node. */
  get isPaused(): boolean {
    return this.mode === 'paused';
  }

  beforeNode(program: string, path: string, nodeId: string, callPath = ''): Promise<void> {
    const loc: Loc = { program, path, nodeId, callPath };
    const hit = this.breakpoints.size > 0 && this.breakpoints.has(debugId(program, path, nodeId));
    if (this.mode === 'run') {
      if (!hit) return this.go(loc);
      return this.stopHere(loc);
    }
    if (this.mode === 'target') {
      const t = this.target!;
      if (this.isInside(loc, t.loc)) {
        if (t.into || hit) return this.stopHere(loc);
        return this.go(loc);
      }
      return hit ? this.stopHere(loc) : this.go(loc);   // outside the stepped node: runs freely (I9)
    }
    // Paused.
    const p = this.queue(loc);
    if (!this.shown) this.announce(this.waiting[this.waiting.length - 1]);
    if (this.pendingStep) {
      const k = this.pendingStep;
      this.pendingStep = null;
      this.step(k);
    }
    return p;
  }

  afterNode(program: string, path: string, nodeId: string, callPath = ''): void {
    const loc: Loc = { program, path, nodeId, callPath };
    const key = activeKey(loc);
    const a = this.active.get(key);
    if (a && --a.n <= 0) this.active.delete(key);
    if (this.mode === 'target' && same(loc, this.target!.loc)) {
      this.mode = 'paused';
      this.target = null;
      this.shown = null;
      if (this.waiting.length) this.announce(this.waiting[0]);
    }
  }

  pause(): void {
    if (this.mode === 'paused') return;
    this.mode = 'paused';
    this.target = null;
    this.shown = null;
    if (this.waiting.length) this.announce(this.waiting[0]);
  }

  resume(): void {
    this.mode = 'run';
    this.target = null;
    this.shown = null;
    this.pendingStep = null;
    this.releaseWhere(() => true);
  }

  step(kind: StepKind): void {
    if (this.mode === 'run') {
      this.pause();   // stepping a free run first stops it at the next node
      return;
    }
    if (this.mode === 'target') return;   // a step is already in progress
    const head = this.shown ?? this.waiting[0];
    if (!head) {
      this.pendingStep = kind;
      return;
    }
    this.shown = null;
    if (kind === 'out') {
      const outer = this.parentOf(head.loc);
      if (!outer) {
        this.resume();
        return;
      }
      this.mode = 'target';
      this.target = { loc: outer, into: false };
      this.releaseWhere(() => true);
      return;
    }
    this.mode = 'target';
    this.target = { loc: head.loc, into: kind === 'into' };
    // The stepped node first, then every other queued node: they are outside it and run freely (I9).
    this.releaseWhere((w) => w === head);
    this.releaseWhere(() => true);
  }

  // ---- internals ------------------------------------------------------------------------

  private go(loc: Loc): Promise<void> {
    this.track(loc);
    return Promise.resolve();
  }

  private track(loc: Loc): void {
    const key = activeKey(loc);
    const a = this.active.get(key);
    if (a) a.n++;
    else this.active.set(key, { loc, n: 1 });
  }

  private queue(loc: Loc, front = false): Promise<void> {
    return new Promise<void>((resolve) => {
      const w: Waiter = { loc, release: () => {
        this.track(loc);
        resolve();
      } };
      if (front) this.waiting.unshift(w);
      else this.waiting.push(w);
    });
  }

  /** Pause at this node now: it goes to the front of the queue and is announced. */
  private stopHere(loc: Loc): Promise<void> {
    this.mode = 'paused';
    this.target = null;
    this.pendingStep = null;
    const p = this.queue(loc, true);
    this.announce(this.waiting[0]);
    return p;
  }

  private announce(w: Waiter): void {
    this.shown = w;
    this.emit({ t: 'paused', program: w.loc.program, path: w.loc.path, nodeId: w.loc.nodeId });
  }

  private releaseWhere(pred: (w: Waiter) => boolean): void {
    const go = this.waiting.filter(pred);
    this.waiting = this.waiting.filter((w) => !pred(w));
    for (const w of go) w.release();
  }

  /** The structure or subprogram call node that encloses `loc`, or null at the top of the root program. */
  private parentOf(loc: Loc): Loc | null {
    if (loc.path !== '') {
      const parts = loc.path.split('/');   // '<structure>/<frame>' pairs
      return { program: loc.program, path: parts.slice(0, -2).join('/'), nodeId: parts[parts.length - 2], callPath: loc.callPath };
    }
    if (loc.callPath === '') return null;
    const cut = loc.callPath.lastIndexOf('/');
    const callerPath = loc.callPath.slice(0, cut);
    const subId = loc.callPath.slice(cut + 1);
    for (const { loc: a } of this.active.values()) {
      if (a.callPath === callerPath && a.nodeId === subId) return a;
    }
    return null;
  }

  /** True when `loc` runs inside `outer` (strictly), at any depth. */
  private isInside(loc: Loc, outer: Loc): boolean {
    for (let p = this.parentOf(loc); p; p = this.parentOf(p)) if (same(p, outer)) return true;
    return false;
  }
}

/** The factory createEngineServer takes as `deps.createDebug`. */
export function createDebugController(cfg: DebugConfig, emit: (e: RunEvent) => void): DebugSession {
  return new DebugSession(cfg, emit);
}
