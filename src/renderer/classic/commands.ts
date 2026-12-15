// Menu commands the Classic layout takes before the shell's runCommand. Returns true when handled.
// Hook point: src/renderer/App.tsx calls classicCommand(cmd) first.
import type { MenuCommand } from '../../shared/ipc';
import { classicFrameName } from '../../shared/classic';
import { useMirror } from '../store/mirror';
import { useClassic } from './store';

export function classicCommand(cmd: MenuCommand): boolean {
  const c = useClassic.getState();
  if (c.layout !== 'classic') return false;
  const f = c.focused;
  const active = useMirror.getState().activeDoc;
  if (!f) {
    // The main window in Classic: it shows the program list, so these open the program's windows instead.
    if ((cmd === 'view.toggleSurface' || cmd === 'view.split') && active) {
      void window.lf.classic?.window(cmd === 'view.split' ? { t: 'tile', docId: active } : { t: 'show', docId: active, surface: 'diagram' });
      return true;
    }
    return false;
  }
  const win = classicFrameName(f.docId, f.surface);
  switch (cmd) {
    case 'edit.quickAdd':
      c.setQuickAdd(win);
      return true;
    case 'view.nodePalette':
    case 'view.controlPalette':
      if ((cmd === 'view.nodePalette') !== (f.surface === 'diagram')) return false;
      c.openPalette(win, { clientX: 24, clientY: 64, frame: '', x: 40, y: 40, pinned: true });
      return true;
    case 'view.split':
      void window.lf.classic?.window({ t: 'tile', docId: f.docId });
      return true;
    default:
      return false;
  }
}
