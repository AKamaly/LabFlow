// UI state for the three help surfaces. The shell mounts the components and reads this store.
import { create } from 'zustand';
import type { ContextTarget } from '../../shared/help/context';

export interface HelpState {
  helpOpen: boolean; helpQuery: string; helpGuide: string | null;
  openHelp(opts?: { query?: string; guide?: string }): void; closeHelp(): void;
  examplesOpen: boolean; openExamples(): void; closeExamples(): void;
  contextOpen: boolean; toggleContext(): void; closeContext(): void;
  /** What the pointer is over right now. The diagram sets it on node and wire hover. */
  hover: ContextTarget | null; setHover(t: ContextTarget | null): void;
  /** Lock keeps showing one target while the pointer moves, so its text can be read or selected. */
  locked: ContextTarget | null; toggleLock(): void;
}

export const useHelp = create<HelpState>((set, get) => ({
  helpOpen: false, helpQuery: '', helpGuide: null,
  openHelp: (opts = {}) => set({ helpOpen: true, helpQuery: opts.query ?? '', helpGuide: opts.guide ?? null }),
  closeHelp: () => set({ helpOpen: false }),
  examplesOpen: false, openExamples: () => set({ examplesOpen: true }), closeExamples: () => set({ examplesOpen: false }),
  contextOpen: false,
  toggleContext: () => set((s) => ({ contextOpen: !s.contextOpen, locked: s.contextOpen ? null : s.locked })),
  closeContext: () => set({ contextOpen: false, locked: null }),
  hover: null, setHover: (t) => set({ hover: t }),
  locked: null, toggleLock: () => set({ locked: get().locked ? null : get().hover }),
}));

/** The target the panel shows: the locked one if there is one, else what is hovered. */
export function shownTarget(s: Pick<HelpState, 'hover' | 'locked'>): ContextTarget | null {
  return s.locked ?? s.hover;
}
