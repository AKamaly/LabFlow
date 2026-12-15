// Tip strips. Hovering a port shows its name and type in a small strip by the pointer. The port's native
// title is moved aside while the strip shows, so only one tip appears.
import { useEffect, useState } from 'react';

interface Tip { text: string; x: number; y: number }

export function TipStrip({ doc }: { doc: Document }): JSX.Element | null {
  const [tip, setTip] = useState<Tip | null>(null);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let held: HTMLElement | null = null;
    const restore = () => {
      if (held?.dataset['lfTip'] !== undefined) {
        held.setAttribute('title', held.dataset['lfTip'] ?? '');
        delete held.dataset['lfTip'];
      }
      held = null;
    };
    const over = (e: MouseEvent) => {
      const port = (e.target as Element | null)?.closest?.('.react-flow__handle') as HTMLElement | null;
      if (port === held) return;
      clearTimeout(timer);
      restore();
      setTip(null);
      if (!port) return;
      const text = port.getAttribute('title') ?? '';
      if (!text) return;
      held = port;
      port.dataset['lfTip'] = text;
      port.removeAttribute('title');
      const r = port.getBoundingClientRect();
      timer = setTimeout(() => setTip({ text, x: r.right + 6, y: r.top - 22 }), 250);
    };
    doc.addEventListener('mouseover', over);
    return () => {
      clearTimeout(timer);
      restore();
      doc.removeEventListener('mouseover', over);
    };
  }, [doc]);
  if (!tip) return null;
  return <div className="lf-tipstrip" role="tooltip" data-testid="classic-tip" style={{ left: tip.x, top: Math.max(2, tip.y) }}>{tip.text}</div>;
}
