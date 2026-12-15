import { prop, type ControlProps } from './types';

/**
 * Decoration only. props.shape: 'text' (the default) shows the label as text; 'rect', 'roundRect' and 'ellipse' are
 * filled shapes; 'line' runs along the longer side of the box; 'frame' is a group box with the label as its caption.
 */
export function LabelControl({ item }: ControlProps): JSX.Element {
  const shape = prop<string>(item, 'shape', 'text');
  if (shape === 'line') {
    const across = item.w >= item.h;
    return (
      <svg className="lf-ctl lf-deco-line" width={item.w} height={item.h} aria-hidden="true">
        {across
          ? <line x1={0} y1={item.h / 2} x2={item.w} y2={item.h / 2} />
          : <line x1={item.w / 2} y1={0} x2={item.w / 2} y2={item.h} />}
      </svg>
    );
  }
  if (shape === 'frame') {
    return (
      <div className="lf-ctl lf-deco lf-deco-frame" data-shape="frame">
        {item.showLabel && item.label ? <span className="lf-deco-caption">{item.label}</span> : null}
      </div>
    );
  }
  if (shape === 'rect' || shape === 'roundRect' || shape === 'ellipse') {
    return <div className="lf-ctl lf-deco" data-shape={shape} aria-hidden="true" />;
  }
  return <span className="lf-ctl lf-label-deco">{item.label}</span>;
}
