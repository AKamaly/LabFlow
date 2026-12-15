// Settings > Layout. LabFlow keeps one window with tabs and docks; Classic gives each program a separate
// panel window and diagram window with floating palettes and tools.
// e2efix: this is a section of the one Settings sheet (src/renderer/shell/SettingsSheet.tsx), next to the LabVIEW
// bridge. It used to be its own dialog that took app.settings first, so the bridge section never opened.
import type { Layout } from '../../shared/classic';
import { chooseLayout, useClassic } from './store';
import { t } from '../i18n';

const CHOICES: { id: Layout; title: string; text: string }[] = [
  { id: 'labflow', title: 'LabFlow', text: t('classicSettings.oneWindowPanelAndDiagram') },
  { id: 'classic', title: t('classicSettings.classic'), text: t('classicSettings.twoWindowsPerProgramPanel') },
];

export function LayoutSettings(): JSX.Element {
  const layout = useClassic((s) => s.layout);
  return (
    <section className="lf-set-section" aria-label={t('classicSettings.layout')}>
      <h3 id="lf-cs-layout">{t('classicSettings.layout')}</h3>
      <div className="lf-cs-seg" role="radiogroup" aria-labelledby="lf-cs-layout">
        {CHOICES.map((c) => (
          <button key={c.id} type="button" role="radio" aria-checked={layout === c.id} className={layout === c.id ? 'on' : ''}
            onClick={() => void chooseLayout(c.id)}>{c.title}</button>
        ))}
      </div>
      <p className="lf-set-help lf-cs-layout-help">{CHOICES.find((c) => c.id === layout)?.text}</p>
    </section>
  );
}
