// A composite control: a .lfcontrol drawn on the Panel. Its face is the file's panel; its handlers run in
// the panel host (composite/host.ts), so it works while the panel is being edited.
import { useEffect, useReducer, useRef } from 'react';
import { CompositeHost } from '../composite/host';
import { rendererFor } from './index';
import type { ControlProps } from './types';
import { t } from '../../i18n';
import { ProjectText } from '../../i18n/ProjectText';

const MAX_DEPTH = 4;

export function CompositeControl(props: ControlProps): JSX.Element {
  const { item, loadControl, chain = [] } = props;
  const path = typeof item.props['path'] === 'string' ? item.props['path'] : '';
  if (!path) return <div className="lf-ctl lf-comp-note">{t('compositeControl.chooseAControlFile')}</div>;
  if (chain.includes(path) || chain.length >= MAX_DEPTH) {
    return <div className="lf-ctl lf-comp-note" data-bad="true">{t('compositeControl.containsItself', { path })}</div>;
  }
  const doc = loadControl?.(path);
  if (!doc) return <div className="lf-ctl lf-comp-note" data-bad="true">{t('compositeControl.missingControl', { path })}</div>;
  return <CompositeBody key={doc.id} {...props} doc={doc} chain={[...chain, path]} />;
}

function CompositeBody({ item, value, interactive, onChange, doc, chain, ...rest }: ControlProps & { doc: NonNullable<ReturnType<NonNullable<ControlProps['loadControl']>>>; chain: string[] }): JSX.Element {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const hostRef = useRef<CompositeHost | null>(null);
  if (!hostRef.current) {
    hostRef.current = new CompositeHost(doc, { size: { w: item.w, h: item.h }, value: value ?? undefined });
  }
  const host = hostRef.current;
  const report = useRef(onChange);
  report.current = onChange;
  host.onReport = (v) => report.current(v);

  // Mount: init, then spread the value we were given over the face.
  useEffect(() => {
    host.init();
    if (value !== undefined && value !== null) host.setValue(value);
    bump();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The box changed (resize handle, or a bigger panel).
  useEffect(() => {
    if (host.state.size.w !== item.w || host.state.size.h !== item.h) {
      host.resize(item.w, item.h);
      bump();
    }
  }, [host, item.w, item.h]);

  // The value changed from outside.
  useEffect(() => {
    if (value !== undefined && value !== null && JSON.stringify(value) !== JSON.stringify(host.state.value)) {
      host.setValue(value);
      bump();
    }
  }, [host, value]);

  const { state } = host;
  const Child = (p: (typeof doc.panel.items)[number]) => {
    const Render = rendererFor(p.kind);
    const r = state.rects[p.id] ?? p;
    const editable = interactive && p.role === 'control';
    return (
      <div key={p.id} className="lf-comp-child" data-id={p.id} style={{ left: r.x, top: r.y, width: r.w, height: r.h }}>
        {p.showLabel && p.kind !== 'label' ? <div className="lf-comp-label"><ProjectText text={p.label} /></div> : null}
        <Render
          {...rest} chain={chain} item={{ ...p, ...r }} value={state.children[p.id]} interactive={editable}
          onChange={(v) => { host.setChild(p.id, v); bump(); }}
        />
      </div>
    );
  };
  return (
    <div className="lf-ctl lf-composite" aria-label={item.label} data-bad={state.errors.length > 0} title={state.errors.join('\n') || undefined}>
      {doc.panel.items.map(Child)}
      {state.errors.length ? <div className="lf-comp-error">{state.errors[0]}</div> : null}
    </div>
  );
}
