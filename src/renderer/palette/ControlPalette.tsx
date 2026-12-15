import { useState } from 'react';
import { CONTROL_ENTRIES, controlEntryId, PALETTE_GROUPS, projectControlEntries, type ControlEntry } from './catalog';
import { ENTRY_MIME } from './dnd';
import './palette.css';
import { categoryLabel, t } from '../i18n';

export interface ControlPaletteProps {
  /** Click: place at the next free spot. Dragging onto the Panel places at the drop point. */
  onPick(entry: ControlEntry): void;
  onClose?(): void;
  /** The .lfcontrol files in the project. They appear under "Project" and place a composite control. */
  projectControls?: { path: string; name: string }[];
}

export function ControlPalette({ onPick, onClose, projectControls = [] }: ControlPaletteProps): JSX.Element {
  const [open, setOpen] = useState<Record<string, boolean>>({});
  return (
    <aside className="lf-pal" aria-label={t('controlPalette.controlPalette')} data-testid="control-palette">
      <header className="lf-pal-head">
        <strong>{t('controlPalette.controls')}</strong>
        {onClose ? <button type="button" className="lf-pal-x" onClick={onClose} aria-label={t('controlPalette.closeControlPalette')}>{t('common.close')}</button> : null}
      </header>
      <div className="lf-pal-scroll">
        {(projectControls.length ? (['Project', ...PALETTE_GROUPS] as const) : PALETTE_GROUPS).map((g) => {
          const list = g === 'Project' ? projectControlEntries(projectControls) : CONTROL_ENTRIES.filter((e) => e.group === g);
          const isOpen = open[g] ?? true;
          return (
            <section key={g}>
              <button type="button" className="lf-pal-cat" aria-expanded={isOpen} onClick={() => setOpen((o) => ({ ...o, [g]: !isOpen }))}>
                <span className="lf-pal-chev" data-open={isOpen} />{categoryLabel(g)}<span className="lf-pal-count">{list.length}</span>
              </button>
              {isOpen ? (
                <ul className="lf-pal-items">
                  {list.map((e) => (
                    <li
                      key={controlEntryId(e)} draggable data-kind="control" data-role={e.role}
                      onDragStart={(ev) => { ev.dataTransfer.setData(ENTRY_MIME, controlEntryId(e)); ev.dataTransfer.effectAllowed = 'copy'; }}
                      onClick={() => onPick(e)}
                    >
                      {e.title}
                    </li>
                  ))}
                </ul>
              ) : null}
            </section>
          );
        })}
      </div>
    </aside>
  );
}
