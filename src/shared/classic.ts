// Classic layout: names shared by main, the preload and the renderer. In Classic, each program has a
// separate panel window and diagram window, opened by the renderer with window.open so both share the
// renderer's stores, and placed, linked and closed by main.

export type Layout = 'labflow' | 'classic';
export const LAYOUTS: readonly Layout[] = ['labflow', 'classic'];
export const DEFAULT_LAYOUT: Layout = 'labflow';

export function isLayout(v: unknown): v is Layout {
  return v === 'labflow' || v === 'classic';
}

export type Surface = 'panel' | 'diagram';

export const CLASSIC_IPC = {
  getLayout: 'classic:getLayout',
  setLayout: 'classic:setLayout',
  window: 'classic:window',
  event: 'classic:event',
} as const;

/** What the renderer asks main to do with a program's Classic windows. */
export type ClassicWindowAction =
  | { t: 'show'; docId: string; surface: Surface }
  | { t: 'tile'; docId: string }
  /** The renderer no longer shows this program in Classic windows (closed, replaced, or the layout changed). */
  | { t: 'close'; docId: string };

/** Events main sends the renderer that owns the Classic windows. */
export type ClassicEvent =
  | { t: 'layout'; layout: Layout }
  /** The user closed a panel window: close the program (Save / Don't Save / Cancel). */
  | { t: 'closeProgram'; docId: string }
  /** A window of this program is needed but not open (for example Cmd+E after it was closed): open it. */
  | { t: 'open'; docId: string; surface: Surface };

export interface ClassicApi {
  getLayout(): Promise<Layout>;
  /** Saves the layout in settings and tells every window. Resolves the layout now in effect. */
  setLayout(layout: Layout): Promise<Layout>;
  /** Resolves false when the window does not exist (the renderer then opens it). */
  window(action: ClassicWindowAction): Promise<boolean>;
  onEvent(cb: (e: ClassicEvent) => void): () => void;
}

/** Every Classic window has a frame name `lf-classic:<surface>:<docId>`. Main allows window.open only for these. */
export const CLASSIC_FRAME_PREFIX = 'lf-classic:';

export function classicFrameName(docId: string, surface: Surface): string {
  return `${CLASSIC_FRAME_PREFIX}${surface}:${docId}`;
}

export function parseClassicFrame(name: string | null | undefined): { docId: string; surface: Surface } | null {
  if (!name || !name.startsWith(CLASSIC_FRAME_PREFIX)) return null;
  const rest = name.slice(CLASSIC_FRAME_PREFIX.length);
  const i = rest.indexOf(':');
  if (i < 0) return null;
  const surface = rest.slice(0, i);
  const docId = rest.slice(i + 1);
  if ((surface !== 'panel' && surface !== 'diagram') || !docId) return null;
  return { docId, surface };
}

declare module './ipc' {
  interface LfApi {
    /** Classic layout hook. Optional so pages without the preload (dev harnesses) still type-check. */
    classic?: ClassicApi;
  }
}
