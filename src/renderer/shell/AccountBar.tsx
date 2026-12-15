import { TestFlowMark } from './TestFlowMark';
import { t } from '../i18n';

/**
 * Right end of the title bar: the TestFlow Agent button, Sign in and Sign up. Each opens TestFlow in the browser;
 * main owns the URLs.
 */
export function AccountBar(): JSX.Element {
  return (
    <div className="lf-account" data-testid="account-bar">
      <button type="button" className="lf-account-agent" title={t('accountBar.testflowAgentTooltip')}
        aria-label={t('accountBar.testflowAgent')} data-testid="topbar-agent" onClick={() => void window.lf.app.openTestFlow()}>
        <TestFlowMark size={18} />
      </button>
      <button type="button" className="lf-account-btn" data-testid="topbar-sign-in" onClick={() => void window.lf.app.openSignIn()}>
        {t('accountBar.signIn')}
      </button>
      <button type="button" className="lf-account-btn primary" data-testid="topbar-sign-up" onClick={() => void window.lf.app.openSignUp()}>
        {t('accountBar.signUp')}
      </button>
    </div>
  );
}
