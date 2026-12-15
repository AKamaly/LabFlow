// LabFlow's own toolbar, tool and palette glyphs for the Classic layout. Every shape here is drawn by us
// on a 16 x 16 grid with currentColor and theme tokens; nothing is traced from another product.
import type { SVGProps } from 'react';

export type GlyphName =
  | 'run' | 'runBroken' | 'runContinuous' | 'abort' | 'pause' | 'highlight' | 'retain' | 'stepInto' | 'stepOver'
  | 'stepOut' | 'cleanUp' | 'help' | 'pin' | 'pinned' | 'search' | 'back' | 'close'
  | 'auto' | 'operate' | 'select' | 'wire' | 'text' | 'colour' | 'scroll' | 'breakpoint' | 'probe' | 'tools';

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

const SHAPES: Record<GlyphName, JSX.Element> = {
  // A wide arrow with a short tail: run once.
  run: <path d="M2.5 5.5h5V2.5l6 5.5-6 5.5v-3h-5z" fill="var(--glyph-run, currentColor)" stroke="currentColor" strokeWidth={1} strokeLinejoin="round" />,
  // The same arrow split by a crack: the program cannot run.
  runBroken: <g><path d="M2.5 5.5h4l-1 2.5 1 2.5h-4z" {...S} /><path d="M8 2.5l5.5 5.5L8 13.5l1.2-3-1-2.5 1-2.5z" {...S} /></g>,
  // Two half circles chasing each other.
  runContinuous: <g {...S}><path d="M3 8a5 5 0 0 1 8.6-3.4" /><path d="M13 8a5 5 0 0 1-8.6 3.4" /><path d="M11.8 2.2v2.6H9.2" /><path d="M4.2 13.8v-2.6h2.6" /></g>,
  // A square inside a ring.
  abort: <g><circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeWidth={1.4} /><rect x="5.5" y="5.5" width="5" height="5" rx="0.8" fill="currentColor" /></g>,
  pause: <g fill="currentColor"><rect x="4" y="3" width="2.6" height="10" rx="0.6" /><rect x="9.4" y="3" width="2.6" height="10" rx="0.6" /></g>,
  // A dot travelling on a wire, with rays: show data moving.
  highlight: <g {...S}><path d="M1.5 11.5h13" /><circle cx="8" cy="11.5" r="2" fill="currentColor" /><path d="M8 3v2.5M4 4.5l1.4 2M12 4.5l-1.4 2" /></g>,
  // A wire with a value tag held above it.
  retain: <g {...S}><path d="M1.5 12.5h13" /><rect x="4" y="3" width="8" height="5" rx="1.2" /><path d="M8 8v4.5" /></g>,
  stepInto: <g {...S}><path d="M8 2v7" /><path d="M5 6.5L8 9.5l3-3" /><path d="M3 12h10v2H3z" /></g>,
  stepOver: <g {...S}><path d="M3 9.5a5 5 0 0 1 9.5-2" /><path d="M13 4.5v3.5H9.5" /><path d="M3 12h10v2H3z" /></g>,
  stepOut: <g {...S}><path d="M8 10V3" /><path d="M5 5.5L8 2.5l3 3" /><path d="M3 12h10v2H3z" /></g>,
  // Three boxes stepping into a row.
  cleanUp: <g {...S}><rect x="1.5" y="9.5" width="3.5" height="3.5" rx="0.6" /><rect x="6.25" y="9.5" width="3.5" height="3.5" rx="0.6" /><rect x="11" y="9.5" width="3.5" height="3.5" rx="0.6" /><path d="M3 7.5c1-3 3-4 5-4s4 1 5 4" /></g>,
  help: <g {...S}><circle cx="8" cy="8" r="6.2" /><path d="M6.2 6.3a1.9 1.9 0 1 1 2.6 1.8c-.5.2-.8.6-.8 1.1v.4" /><circle cx="8" cy="11.6" r="0.5" fill="currentColor" /></g>,
  // A drawing pin seen from the side; pinned stands upright.
  pin: <g {...S} transform="rotate(45 8 8)"><path d="M6 2.5h4M6.6 2.5v4l-2 2h6.8l-2-2v-4M8 8.5V14" /></g>,
  pinned: <g {...S}><path d="M6 2.5h4M6.6 2.5v4l-2 2h6.8l-2-2v-4M8 8.5V14" /></g>,
  search: <g {...S}><circle cx="7" cy="7" r="4.2" /><path d="M10.2 10.2L14 14" /></g>,
  back: <g {...S}><path d="M10 3L5 8l5 5" /></g>,
  close: <g {...S}><path d="M4 4l8 8M12 4l-8 8" /></g>,
  // Tools.
  auto: <g {...S}><path d="M3 2.5l7 4.5-3 .8-1.4 2.9z" /><path d="M11 10.5l1-2 1 2 2 1-2 1-1 2-1-2-2-1z" /></g>,
  operate: <g {...S}><path d="M4 2.5l8 5-3.6 1L6.8 12z" /><circle cx="11.5" cy="12" r="2.2" /></g>,
  select: <g><path d="M4 2l8.5 5.4-3.8 1 2.2 4.2-1.6.8-2.2-4.2L4 12z" fill="currentColor" /></g>,
  wire: <g {...S}><rect x="1.5" y="2" width="4" height="4" rx="0.6" /><rect x="10.5" y="10" width="4" height="4" rx="0.6" /><path d="M5.5 4H8v8h2.5" /></g>,
  text: <g {...S}><path d="M2.5 13L6 3l3.5 10M3.8 9.5h4.4" /><path d="M12.5 3v10M11 3h3M11 13h3" /></g>,
  colour: <g {...S}><path d="M8 2.2c2.4 3 4 5.1 4 7a4 4 0 0 1-8 0c0-1.9 1.6-4 4-7z" /></g>,
  scroll: <g {...S}><path d="M8 1.8v12.4M1.8 8h12.4M6 3.8L8 1.8l2 2M6 12.2l2 2 2-2M3.8 6L1.8 8l2 2M12.2 6l2 2-2 2" /></g>,
  breakpoint: <g><circle cx="8" cy="8" r="5.6" fill="none" stroke="var(--bad)" strokeWidth={1.6} /><circle cx="8" cy="8" r="2.2" fill="var(--bad)" /></g>,
  probe: <g {...S}><path d="M1.5 13h13" /><path d="M8 13V9" /><circle cx="8" cy="5.5" r="3.5" /><path d="M7 4.2h1.4a1 1 0 0 1 0 2H7v1.6" /></g>,
  tools: <g {...S}><rect x="2" y="2" width="5" height="5" rx="1" /><rect x="9" y="2" width="5" height="5" rx="1" /><rect x="2" y="9" width="5" height="5" rx="1" /><rect x="9" y="9" width="5" height="5" rx="1" /></g>,
};

export function Glyph({ name, size = 16, ...rest }: { name: GlyphName; size?: number } & SVGProps<SVGSVGElement>): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false" className="lf-glyph-svg" {...rest}>
      {SHAPES[name]}
    </svg>
  );
}

/** Palette category glyphs, drawn on a 24 x 24 grid. Unknown categories get a plain tile. */
const C = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const CATEGORY: Record<string, JSX.Element> = {
  Structures: <g {...C}><rect x="3" y="4" width="18" height="16" rx="1.5" /><rect x="7" y="8" width="10" height="8" rx="1" /></g>,
  Lists: <g {...C}><path d="M7 4H4v16h3M17 4h3v16h-3" /><path d="M9 9h6M9 12h6M9 15h6" /></g>,
  Records: <g {...C}><rect x="4" y="3.5" width="16" height="5" rx="1" /><rect x="4" y="9.5" width="16" height="5" rx="1" /><rect x="4" y="15.5" width="16" height="5" rx="1" /></g>,
  Math: <g {...C}><path d="M5 7h6M8 4v6M13 17h6M5 15l4 4M9 15l-4 4M16 4.5l2 2M18 4.5l-2 2" /></g>,
  Logic: <g {...C}><path d="M5 5h6a7 7 0 0 1 0 14H5z" /><path d="M18 12h3M2 9h3M2 15h3" /></g>,
  Text: <g {...C}><path d="M4 19l4.5-14L13 19M5.6 14h5.8" /><path d="M15 12.5a2.5 2.5 0 1 1 0 5h-.5V9" /></g>,
  Compare: <g {...C}><path d="M5 6l7 6-7 6" /><path d="M14 17h6M14 13h6" /></g>,
  Signals: <g {...C}><path d="M2.5 12c2-6 4-6 6 0s4 6 6 0 4-6 6 0" /></g>,
  Files: <g {...C}><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4M9 12h6M9 15h6M9 18h4" /></g>,
  Timing: <g {...C}><circle cx="12" cy="13" r="7.5" /><path d="M12 9v4l3 2M10 3h4" /></g>,
  Dialogs: <g {...C}><path d="M4 5h16v10H10l-4 4v-4H4z" /><path d="M8 9h8M8 12h5" /></g>,
  Errors: <g {...C}><path d="M12 3.5l9 16H3z" /><path d="M12 9.5v4.5" /><circle cx="12" cy="17" r="0.6" fill="currentColor" /></g>,
  Program: <g {...C}><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M9 9h6v6H9z" /></g>,
  Reports: <g {...C}><path d="M6 3h12v18H6z" /><path d="M9 17v-3M12 17v-6M15 17v-4" /></g>,
  Instruments: <g {...C}><rect x="3" y="6" width="18" height="12" rx="1.5" /><rect x="5.5" y="8.5" width="8" height="5" rx="0.5" /><circle cx="17" cy="11" r="1.6" /><path d="M6 16h2M10 16h2" /></g>,
  Subprograms: <g {...C}><rect x="6" y="6" width="12" height="12" rx="1" /><path d="M2 10h4M2 14h4M18 12h4" /></g>,
  // Control groups.
  Numbers: <g {...C}><rect x="3" y="7" width="18" height="10" rx="1" /><path d="M6 10.5l1.5-1v5M10.5 10a1.5 1.5 0 0 1 3 .3c0 1.2-3 2.5-3 4.2h3" /><path d="M17 10.5l1.5 1.5-1.5 1.5" /></g>,
  'Switches and Lights': <g {...C}><rect x="3" y="8" width="11" height="8" rx="4" /><circle cx="10" cy="12" r="2.6" fill="currentColor" /><circle cx="18.5" cy="12" r="2.5" /></g>,
  'Text and Paths': <g {...C}><rect x="3" y="7" width="18" height="10" rx="1" /><path d="M6 14.5l2-5 2 5M6.8 13h2.4M13 9.5v5" /></g>,
  'Lists and Records': <g {...C}><rect x="3" y="5" width="18" height="14" rx="1" /><path d="M8 5v14M3 10h18M3 14.5h18" /></g>,
  Tables: <g {...C}><rect x="3" y="5" width="18" height="14" rx="1" /><path d="M9 5v14M15 5v14M3 10h18M3 14.5h18" /></g>,
  'Charts and Graphs': <g {...C}><path d="M4 4v16h16" /><path d="M7 15l3.5-5 3 3 5-7" /></g>,
  Menus: <g {...C}><rect x="3" y="7" width="18" height="10" rx="1" /><path d="M15.5 11l2 2 2-2" /><path d="M6 12h6" /></g>,
  Decorations: <g {...C}><rect x="3.5" y="4.5" width="17" height="15" rx="3" strokeDasharray="3 2" /></g>,
  More: <g {...C}><circle cx="7" cy="12" r="1" fill="currentColor" /><circle cx="12" cy="12" r="1" fill="currentColor" /><circle cx="17" cy="12" r="1" fill="currentColor" /></g>,
};

export function CategoryGlyph({ name, size = 24 }: { name: string; size?: number }): JSX.Element {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false" className="lf-glyph-svg">
      {CATEGORY[name] ?? <rect x="4" y="4" width="16" height="16" rx="2" {...C} />}
    </svg>
  );
}

/** The program's own icon at the right of a Classic toolbar; on the panel window with its connector grid. */
export function ProgramMark({ connector }: { connector: boolean }): JSX.Element {
  return (
    <svg width={connector ? 56 : 26} height={26} viewBox={connector ? '0 0 56 26' : '0 0 26 26'} aria-hidden="true" className="lf-program-mark">
      {connector ? (
        <g fill="none" stroke="var(--fg)" strokeWidth={1}>
          <rect x="0.5" y="0.5" width="25" height="25" fill="var(--panel)" />
          {[0, 1, 2, 3].map((c) => [0, 1].map((r) => <rect key={`${c}${r}`} x={0.5 + c * 6.25} y={0.5 + r * 12.5} width={6.25} height={12.5} />))}
        </g>
      ) : null}
      <g transform={connector ? 'translate(30 0)' : undefined}>
        <rect x="0.5" y="0.5" width="25" height="25" rx="2" fill="var(--accent-soft)" stroke="var(--accent)" />
        <path d="M5 9h5v8h6M16 9h5" fill="none" stroke="var(--accent)" strokeWidth={1.6} strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="10" cy="9" r="1.8" fill="var(--accent)" />
        <circle cx="16" cy="17" r="1.8" fill="var(--accent)" />
      </g>
    </svg>
  );
}
