// Renderer state of the Classic layout. One store for every Classic window: they are opened with
// window.open and run in this renderer, so they share it (and the mirror, run and debug stores).
import { create } from 'zustand';
import { DEFAULT_LAYOUT, type Layout, type Surface } from '../../shared/classic';
import type { FramePath } from '../../shared/model/types';
import type { ToolId } from './tools';

/** A palette opened at the cursor in one Classic window. */
export interface PaletteState {
  /** Where it opened, in that window's client pixels. */
  clientX: number;
  clientY: number;
  /** Where a pick lands: the frame and point (diagram) or panel point. */
  frame: FramePath;
  x: number;
  y: number;
  pinned: boolean;
}

export interface ClassicState {
  layout: Layout;
  /** The Classic window the user is in, or null for the main window. */
  focused: { docId: string; surface: Surface } | null;
  /** Open palettes, by window frame name. */
  palettes: Record<string, PaletteState>;
  /** Open Tools palettes, by window frame name, at a client position. */
  tools: Record<string, { x: number; y: number }>;
  autoTool: boolean;
  tool: ToolId;
  /** The window frame name with Quick Add open. */
  quickAdd: string | null;
  /** Retain Wire Values: keep the last value on probed wires after the run. */
  retain: boolean;

  setLayoutLocal(layout: Layout): void;
  setFocused(f: ClassicState['focused']): void;
  openPalette(win: string, p: PaletteState): void;
  closePalette(win: string): void;
  togglePin(win: string): void;
  openTools(win: string, at: { x: number; y: number }): void;
  closeTools(win: string): void;
  setTool(tool: ToolId | 'auto'): void;
  setQuickAdd(win: string | null): void;
  toggleRetain(): void;
}

function omit<T>(rec: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _gone, ...rest } = rec;
  return rest;
}

export const useClassic = create<ClassicState>()((set) => ({
  layout: DEFAULT_LAYOUT,
  focused: null,
  palettes: {},
  tools: {},
  autoTool: true,
  tool: 'select',
  quickAdd: null,
  retain: false,

  setLayoutLocal: (layout) => set({ layout }),
  setFocused: (focused) => set({ focused }),
  openPalette: (win, p) => set((s) => ({ palettes: { ...s.palettes, [win]: p } })),
  closePalette: (win) => set((s) => ({ palettes: omit(s.palettes, win) })),
  togglePin: (win) => set((s) => (s.palettes[win] ? { palettes: { ...s.palettes, [win]: { ...s.palettes[win], pinned: !s.palettes[win].pinned } } } : {})),
  openTools: (win, at) => set((s) => ({ tools: { ...s.tools, [win]: at } })),
  closeTools: (win) => set((s) => ({ tools: omit(s.tools, win) })),
  setTool: (tool) => set(tool === 'auto' ? (s) => ({ autoTool: !s.autoTool }) : { tool, autoTool: false }),
  setQuickAdd: (quickAdd) => set({ quickAdd }),
  toggleRetain: () => set((s) => ({ retain: !s.retain })),
}));

/** Changes the layout through main (which saves it) and here. */
export async function chooseLayout(layout: Layout): Promise<void> {
  const api = window.lf.classic;
  const now = api ? await api.setLayout(layout) : layout;
  useClassic.getState().setLayoutLocal(now);
}
