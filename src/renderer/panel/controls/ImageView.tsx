// Image indicator: shows an image value, fit to the panel item or at 1:1. Drag on it to draw a region of interest;
// the region is reported as { x, y, w, h } in image pixels so the panel can write it to a paired record control.
import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react';
import type { ImageValue } from '../../../shared/types/datatype';
import { toRgba } from '../../../engine/image/ops';
import { isDrawable, pointToImage, rectFromPoints, roiToPercent, type Pt, type Roi } from './imageViewMath';
import { t } from '../../i18n';

export interface ImageViewProps {
  value?: ImageValue | null;
  fit?: 'fit' | '1:1';
  /** The region to show, for example the paired record control's value. */
  roi?: Roi | null;
  /** Called when the user finishes drawing a region. Omit to make the view read-only. */
  onRoiChange?: (roi: Roi) => void;
  onFitChange?: (fit: 'fit' | '1:1') => void;
}

const frame: CSSProperties = { position: 'relative', width: '100%', height: '100%', display: 'flex', flexDirection: 'column', minHeight: 0, color: 'CanvasText' };
const empty: CSSProperties = { flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'GrayText', border: '1px dashed GrayText', borderRadius: 4 };
const overlay: CSSProperties = { position: 'absolute', border: '2px solid AccentColor', boxSizing: 'border-box', pointerEvents: 'none' };

export function ImageView({ value, fit: fitProp = 'fit', roi, onRoiChange, onFitChange }: ImageViewProps): JSX.Element {
  const [fit, setFit] = useState(fitProp);
  const [drag, setDrag] = useState<{ a: Pt; b: Pt } | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const im = isDrawable(value) ? value : null;

  useEffect(() => setFit(fitProp), [fitProp]);
  useEffect(() => {
    const c = canvas.current;
    if (!c || !im) return;
    c.width = im.w;
    c.height = im.h;
    c.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(toRgba(im)), im.w, im.h), 0, 0);
  }, [im]);

  const at = (e: PointerEvent): Pt => pointToImage(e.clientX, e.clientY, box.current!.getBoundingClientRect(), im!);
  const shown: Roi | null = drag && im ? rectFromPoints(drag.a, drag.b, im) : roi ?? null;
  const setMode = (f: 'fit' | '1:1') => {
    setFit(f);
    onFitChange?.(f);
  };

  return (
    <div style={frame} aria-label={t('ops.image')}>
      <div style={{ display: 'flex', gap: 4, justifyContent: 'flex-end', fontSize: 11 }}>
        {im && <span style={{ marginRight: 'auto', color: 'GrayText' }}>{t('imageView.by', { w: im.w, h: im.h, channels: im.channels === 1 ? t('imageView.grey') : im.channels === 3 ? t('imageView.colour') : t('imageView.colourWithAlpha') })}</span>}
        {(['fit', '1:1'] as const).map((f) => (
          <button key={f} type="button" aria-pressed={fit === f} onClick={() => setMode(f)}>{f === 'fit' ? t('imageView.fit') : '1:1'}</button>
        ))}
      </div>
      {!im ? (
        <div style={empty}>{t('imageView.noImage')}</div>
      ) : (
        <div style={{ flex: 1, minHeight: 0, overflow: fit === '1:1' ? 'auto' : 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <div
            ref={box}
            style={{ position: 'relative', lineHeight: 0, touchAction: 'none', cursor: onRoiChange ? 'crosshair' : 'default',
              ...(fit === '1:1' ? { width: im.w, height: im.h, flex: 'none' } : { maxWidth: '100%', maxHeight: '100%', aspectRatio: `${im.w} / ${im.h}`, height: '100%' }) }}
            onPointerDown={(e) => {
              if (!onRoiChange) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              const p = at(e);
              setDrag({ a: p, b: p });
            }}
            onPointerMove={(e) => drag && setDrag({ a: drag.a, b: at(e) })}
            onPointerUp={(e) => {
              if (!drag) return;
              const r = rectFromPoints(drag.a, at(e), im);
              setDrag(null);
              if (r) onRoiChange?.(r);
            }}
            onPointerCancel={() => setDrag(null)}
          >
            <canvas ref={canvas} style={{ width: '100%', height: '100%', display: 'block', imageRendering: fit === '1:1' ? 'pixelated' : 'auto' }} />
            {shown && <div style={{ ...overlay, ...roiToPercent(shown, im) }} data-testid="roi" />}
          </div>
        </div>
      )}
    </div>
  );
}
