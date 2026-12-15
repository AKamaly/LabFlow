// What the main window's canvas shows in the Classic layout: the open programs, each with buttons that
// bring its panel or diagram window forward or tile the two.
import type { Surface } from '../../shared/classic';
import { useMirror } from '../store/mirror';
import { chooseLayout } from './store';
import { t } from '../i18n';

const show = (docId: string, surface: Surface) => void window.lf.classic?.window({ t: 'show', docId, surface });

export function ClassicHome(): JSX.Element {
  const tabs = useMirror((s) => s.tabs);
  const docs = useMirror((s) => s.docs);
  const dirty = useMirror((s) => s.dirty);
  return (
    <div className="lf-chome" data-testid="classic-home">
      <h2>{t('classicHome.classicLayout')}</h2>
      <p>{t('classicHome.eachProgramHasItsOwn')}</p>
      <ul>
        {tabs.map((id) => (
          <li key={id}>
            <span className="lf-chome-name">{docs[id]?.name ?? id}{dirty[id] ? ' *' : ''}</span>
            <button type="button" onClick={() => show(id, 'panel')}>{t('common.panel')}</button>
            <button type="button" onClick={() => show(id, 'diagram')}>{t('common.diagram')}</button>
            <button type="button" onClick={() => void window.lf.classic?.window({ t: 'tile', docId: id })}>{t('classicHome.tile')}</button>
          </li>
        ))}
      </ul>
      <button type="button" className="lf-chome-back" onClick={() => void chooseLayout('labflow')}>{t('classicHome.backToTheLabflowLayout')}</button>
    </div>
  );
}
