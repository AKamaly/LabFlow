import { contextForTarget, type ContextPort, type ContextTarget, type ContextView } from '../../shared/help/context';
import type { NodeMeta } from '../../shared/catalog';
import './help.css';
import { categoryLabel, t } from '../i18n';

export interface ContextHelpProps {
  /** What the pointer is over, or the locked target. Null shows the idle hint. */
  target: ContextTarget | null;
  catalog: { get(kind: string): NodeMeta | undefined };
  locked: boolean;
  onToggleLock(): void;
  onClose(): void;
  /** "More help": open the Help window on this node's reference entry. */
  onMore?(nodeKind: string): void;
}

function Ports({ title, list }: { title: string; list: ContextPort[] }): JSX.Element | null {
  if (!list.length) return null;
  return (
    <section>
      <h4>{title}</h4>
      <ul className="lf-ch-ports">
        {list.map((p, i) => (
          <li key={`${p.label}${i}`}>
            <span className="lf-ch-port">{p.label}</span>
            <span className="lf-ch-type">{p.type}{p.optional ? t('contextHelp.optional') : ''}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Body({ view, onMore }: { view: ContextView; onMore?(k: string): void }): JSX.Element {
  switch (view.kind) {
    case 'node':
      return (
        <>
          <h3>{view.title}</h3>
          <div className="lf-ch-sub"><span>{categoryLabel(view.category)}</span><span className="lf-ch-pack" data-testid="ch-pack">{view.pack === 'core' ? t('contextHelp.corePack') : t('contextHelp.pack', { pack: view.pack })}</span></div>
          <p>{view.doc}</p>
          <Ports title={t('common.inputs')} list={view.inputs} />
          <Ports title={t('common.outputs')} list={view.outputs} />
          {view.dynamic ? <p className="lf-ch-note">{t('contextHelp.portsShownAreForThe')}</p> : null}
          {onMore ? <button className="lf-ch-more" onClick={() => onMore(view.nodeKind)}>{t('contextHelp.moreHelp')}</button> : null}
        </>
      );
    case 'builtin':
      return (<><h3>{view.title}</h3><div className="lf-ch-sub"><span>{t('contextHelp.builtIn')}</span></div><p>{view.doc}</p></>);
    case 'wire':
      return (
        <>
          <h3>{t('common.wire')}</h3>
          <div className="lf-ch-sub"><span className="lf-ch-chip" data-class={view.wireClass}>{view.typeText}</span></div>
          <p>{view.note}</p>
          {view.from || view.to ? <p className="lf-ch-note">{view.from ? t('contextHelp.from', { from: view.from }) : ''}{view.to ? t('contextHelp.to', { to: view.to }) : ''}</p> : null}
        </>
      );
    case 'unknown':
      return (<><h3>{t('contextHelp.unknownNode')}</h3><p>{t('contextHelp.labflowDoesNotKnowThe')}{' '}<code>{view.nodeKind}</code>{t('contextHelp.itMayComeFromA')}</p></>);
  }
}

export function ContextHelp({ target, catalog, locked, onToggleLock, onClose, onMore }: ContextHelpProps): JSX.Element {
  const view = contextForTarget(target, catalog);
  return (
    <aside className="lf-ch" role="complementary" aria-label={t('contextHelp.contextHelp')} data-testid="context-help" data-locked={locked}>
      <div className="lf-ch-head">
        <span className="lf-ch-title">{t('contextHelp.contextHelp')}</span>
        <button className="lf-ch-btn" aria-pressed={locked} onClick={onToggleLock} title={t('contextHelp.keepShowingThisItemWhile')}>{locked ? t('contextHelp.unlock') : t('contextHelp.lock')}</button>
        <button className="lf-ch-btn" onClick={onClose} aria-label={t('contextHelp.closeContextHelp')}>{t('common.close')}</button>
      </div>
      <div className="lf-ch-body">
        {view ? <Body view={view} onMore={onMore} /> : <p className="lf-ch-idle">{t('contextHelp.hoverANodeOrA')}</p>}
      </div>
    </aside>
  );
}
