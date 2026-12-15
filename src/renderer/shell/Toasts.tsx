import { useMirror } from '../store/mirror';

export function Toasts(): JSX.Element {
  const toasts = useMirror((s) => s.toasts);
  return (
    <div className="lf-toasts" role="status" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={`lf-toast ${t.tone}`} onClick={() => useMirror.getState().dismissToast(t.id)}>{t.text}</div>
      ))}
    </div>
  );
}
