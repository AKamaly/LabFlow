// Fix wave (I16): an exception while rendering one view shows a plain message and a Reload button in that view,
// instead of unmounting the whole shell (or a Classic window) to a blank window. One boundary per window and dock.
import { Component, type ErrorInfo, type ReactNode } from 'react';
import { t } from '../i18n';

interface Props { name: string; children?: ReactNode }
interface State { error: Error | null }

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  componentDidCatch(error: unknown, info: ErrorInfo): void {
    console.error(`LabFlow view "${this.props.name}" hit an error:`, error, info.componentStack);
  }

  /** Reload draws the view again from the stores; nothing in main is lost. */
  reload = (): void => this.setState({ error: null });

  render(): ReactNode {
    const { error } = this.state;
    if (!error) return this.props.children ?? null;
    return (
      <div className="lf-error-view" role="alert" data-testid="error-view" data-view={this.props.name}>
        <div className="lf-error-view-title">{t('errorView.thisViewHitAnError')}</div>
        <div className="lf-error-view-detail">{error.message}</div>
        <button type="button" onClick={this.reload}>{t('errorView.reload')}</button>
      </div>
    );
  }
}
