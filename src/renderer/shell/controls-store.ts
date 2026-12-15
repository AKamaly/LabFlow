// Shell integration 3 (I18): the project's composite control files for the Panel and the Control Palette.
// Panel items keep the control's path relative to the project folder; files load once over IPC and are cached by
// absolute path until the list is refreshed (project change, File > New Control, palette open).
import { create } from 'zustand';
import type { ControlDoc } from '../panel/composite/control-file';
import { addCompositeItemOp } from '../panel/ops';
import { GRID } from '../panel/defaults';
import type { ProgramDoc } from '../../shared/model/types';
import { isAbsPath } from '../../shared/model/paths';
import { joinPath } from './shell-ui';

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

export interface ControlsIo {
  list(): Promise<Result<{ path: string; name: string }[]>>;
  read(path: string): Promise<Result<ControlDoc>>;
}

export interface ControlsState {
  list: { path: string; name: string }[];
  /** By absolute path: the doc, or null when it could not be read. Missing means not asked yet. */
  docs: Record<string, ControlDoc | null>;
  /** Bumps whenever a doc arrives, so panels draw it. */
  version: number;
  set(patch: Partial<Omit<ControlsState, 'set'>>): void;
}

export const useControls = create<ControlsState>()((set) => ({
  list: [], docs: {}, version: 0,
  set: (patch) => set(patch),
}));

const pending = new Map<string, Promise<ControlDoc | null>>();
let io: ControlsIo | null = null;
const lf = (): ControlsIo | null => io ?? (typeof window !== 'undefined' && window.lf?.controls ? window.lf.controls : null);

/** Tests swap the IPC. */
export function setControlsIo(x: ControlsIo | null): void {
  io = x;
}

/** A control path from a panel item: absolute, or relative to the project folder (or the program's folder). */
export function controlAbs(path: string, baseDir: string | null): string {
  return isAbsPath(path) || !baseDir ? path : joinPath(baseDir, path);
}

/** Reads (once) and caches a control file. */
export function fetchControl(abs: string): Promise<ControlDoc | null> {
  const cached = useControls.getState().docs[abs];
  if (cached !== undefined) return Promise.resolve(cached);
  const api = lf();
  if (!api) return Promise.resolve(null);
  let p = pending.get(abs);
  if (!p) {
    p = api.read(abs).then((r) => {
      pending.delete(abs);
      const s = useControls.getState();
      s.set({ docs: { ...s.docs, [abs]: r.ok ? r.value : null }, version: s.version + 1 });
      return r.ok ? r.value : null;
    });
    pending.set(abs, p);
  }
  return p;
}

/** The Panel's loadControl: synchronous, so it gives the cached doc and starts a read when there is none. */
export function makeLoadControl(baseDir: string | null): (path: string) => ControlDoc | undefined {
  return (path) => {
    const abs = controlAbs(path, baseDir);
    const d = useControls.getState().docs[abs];
    if (d === undefined) void fetchControl(abs);
    return d ?? undefined;
  };
}

/** Lists the project's control files again and drops the cache, so edited files load fresh. */
export async function refreshControls(): Promise<void> {
  const api = lf();
  if (!api) return;
  const r = await api.list();
  const s = useControls.getState();
  s.set({ list: r.ok ? r.value : [], docs: {}, version: s.version + 1 });
}

/** The op that places a composite control on a program's panel, below the lowest item. */
export async function compositeOp(doc: ProgramDoc, path: string, role: 'control' | 'indicator', baseDir: string | null) {
  const ctl = await fetchControl(controlAbs(path, baseDir));
  if (!ctl) throw new Error(`LabFlow could not read the control ${path}.`);
  const y = doc.panel.items.reduce((m, i) => Math.max(m, i.y + i.h + GRID * 2), GRID * 2);
  return { op: addCompositeItemOp(doc, ctl, path, role, { x: GRID * 4, y }), label: `Add ${ctl.name}` };
}
