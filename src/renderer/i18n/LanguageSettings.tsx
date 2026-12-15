// Settings > Language. System follows the OS language; English and Arabic override it. Main saves the
// choice, rebuilds the menu and reloads the windows, so this section does not re-render anything itself.
// Each language is named in its own script (from its catalog's $meta.name), as language pickers usually are.
import { useState } from 'react';
import { CATALOGS, LOCALES, type LanguageSetting } from '../../shared/i18n';
import { t } from './index';

export interface LanguageSettingsApi {
  setting: LanguageSetting;
  setLanguage(setting: LanguageSetting): Promise<unknown>;
}

export function LanguageSettings({ api = window.lf.i18n }: { api?: LanguageSettingsApi }): JSX.Element {
  const [setting, setSetting] = useState<LanguageSetting>(api.setting);
  const [error, setError] = useState('');
  const choices: { id: LanguageSetting; label: string }[] = [
    { id: 'system', label: t('languageSettings.system') },
    ...LOCALES.map((l) => ({ id: l as LanguageSetting, label: CATALOGS[l].$meta.name })),
  ];
  const choose = async (id: LanguageSetting) => {
    if (id === setting) return;
    setSetting(id);
    try {
      await api.setLanguage(id);
    } catch (e) {
      setError(t('languageSettings.couldNotChange', { error: e instanceof Error ? e.message : String(e) }));
    }
  };
  return (
    <section className="lf-set-section" aria-label={t('languageSettings.language')} data-testid="language-settings">
      <h3 id="lf-lang-label">{t('languageSettings.language')}</h3>
      <div className="lf-cs-seg" role="radiogroup" aria-labelledby="lf-lang-label">
        {choices.map((c) => (
          <button key={c.id} type="button" role="radio" aria-checked={setting === c.id} className={setting === c.id ? 'on' : ''}
            data-lang={c.id} onClick={() => void choose(c.id)}>{c.label}</button>
        ))}
      </div>
      <p className="lf-set-help">{t('languageSettings.help')}</p>
      {error ? <div className="lf-set-message bad" role="alert">{error}</div> : null}
    </section>
  );
}
