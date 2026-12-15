// The floating Tools palette. The top button turns automatic tool selection on and off; the eight tools
// below fix one tool until automatic selection is turned back on.
import { useRef, useState } from 'react';
import { Glyph } from '../glyphs/classic';
import { TOOLS, type ToolId } from './tools';
import { useClassic } from './store';
import { t as tr } from '../i18n';

export function ToolsPalette({ win, at, current }: { win: string; at: { x: number; y: number }; current: ToolId }): JSX.Element {
  const auto = useClassic((s) => s.autoTool);
  const fixed = useClassic((s) => s.tool);
  const [pos, setPos] = useState(at);
  const drag = useRef<{ dx: number; dy: number } | null>(null);
  const c = useClassic.getState();
  return (
    <div className="lf-tools" role="dialog" aria-label={tr('toolsPalette.tools')} data-testid="classic-tools" style={{ left: pos.x, top: pos.y }}>
      <header
        className="lf-tools-head"
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest('button')) return;
          drag.current = { dx: e.clientX - pos.x, dy: e.clientY - pos.y };
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={(e) => drag.current && setPos({ x: e.clientX - drag.current.dx, y: e.clientY - drag.current.dy })}
        onPointerUp={() => {
          drag.current = null;
        }}
      >
        <span>{tr('toolsPalette.tools')}</span>
        <button type="button" className="lf-cpal-icon" onClick={() => c.closeTools(win)} aria-label={tr('toolsPalette.closeTools')}><Glyph name="close" size={12} /></button>
      </header>
      <button type="button" className={`lf-tool-btn auto ${auto ? 'on' : ''}`} aria-pressed={auto} onClick={() => c.setTool('auto')}
        title={auto ? tr('toolsPalette.automaticToolSelectionIsOn') : tr('toolsPalette.turnOnAutomaticToolSelection')}>
        <Glyph name="auto" /><span className={`lf-auto-bar ${auto ? 'on' : ''}`} />
      </button>
      <div className="lf-tools-grid">
        {TOOLS.map((t) => (
          <button key={t.id} type="button" className={`lf-tool-btn ${!auto && fixed === t.id ? 'on' : ''} ${auto && current === t.id ? 'hover' : ''}`}
            aria-pressed={!auto && fixed === t.id} title={t.title} aria-label={t.title} onClick={() => c.setTool(t.id)}>
            <Glyph name={t.id} />
          </button>
        ))}
      </div>
    </div>
  );
}
