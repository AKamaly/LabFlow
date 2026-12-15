// Fix wave: an in-app question (Save / Don't Save / Cancel for a sheet, a name for Create Subprogram). It shows in
// the window that had focus when it was asked: a Classic window renders its own, the main window takes the rest.
import { useState } from 'react';
import { realmOpen } from './realms';
import { useShellUi, type ShellPrompt } from './shell-ui';

function PromptCard({ p }: { p: ShellPrompt }): JSX.Element {
  const [text, setText] = useState(p.input?.value ?? '');
  const primary = p.buttons.find((b) => b.primary);
  const answer = (button: string) => p.resolve({ button, text });
  return (
    <div className="lf-modal-backdrop lf-modal-top" data-testid="shell-prompt"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          answer(p.cancelId);
        } else if (e.key === 'Enter' && primary && (e.target as HTMLElement).tagName !== 'BUTTON') {
          e.preventDefault();
          answer(primary.id);
        }
      }}>
      <div className="lf-modal" role="dialog" aria-modal="true" aria-label={p.title}>
        <div className="lf-modal-text">{p.title}{p.detail ? `\n${p.detail}` : ''}</div>
        {p.input ? (
          <input className="lf-modal-input" autoFocus aria-label={p.input.label} value={text} onChange={(e) => setText(e.target.value)} />
        ) : null}
        <div className="lf-modal-buttons">
          {p.buttons.map((b) => (
            <button key={b.id} className={b.primary ? 'primary' : ''} autoFocus={!p.input && b.primary} onClick={() => answer(b.id)}>{b.label}</button>
          ))}
        </div>
      </div>
    </div>
  );
}

/** `where`: this window's Classic frame name, or null in the main window (which also takes prompts whose window closed). */
export function ShellPromptView({ where }: { where: string | null }): JSX.Element | null {
  const p = useShellUi((s) => s.prompt);
  if (!p) return null;
  const mine = where === null ? p.where === null || !realmOpen(p.where) : p.where === where;
  return mine ? <PromptCard key={p.id} p={p} /> : null;
}
