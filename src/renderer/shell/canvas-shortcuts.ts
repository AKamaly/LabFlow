// Keys the diagram and panel canvases handle themselves (not menu accelerators), for Help > Keyboard
// Shortcuts. The sheet lists them after the menu's own rows.
import type { ShortcutRow } from '../../shared/ipc';
import { t } from '../i18n';

export function canvasShortcutRows(): ShortcutRow[] {
  const diagram = t('canvasKeys.diagram');
  const panel = t('canvasKeys.panel');
  return [
    { menu: diagram, label: t('canvasKeys.focusCanvas'), accelerator: t('canvasKeys.tab') },
    { menu: diagram, label: t('canvasKeys.selectNearest'), accelerator: t('canvasKeys.arrows') },
    { menu: diagram, label: t('canvasKeys.moveSelection'), accelerator: t('canvasKeys.shiftArrows') },
    { menu: diagram, label: t('canvasKeys.wire'), accelerator: 'W' },
    { menu: diagram, label: t('canvasKeys.wireSteps'), accelerator: t('canvasKeys.arrowsEnter') },
    { menu: diagram, label: t('canvasKeys.openOrEdit'), accelerator: t('canvasKeys.enter') },
    { menu: diagram, label: t('canvasKeys.rename'), accelerator: 'F2' },
    { menu: diagram, label: t('canvasKeys.clearSelection'), accelerator: t('canvasKeys.escape') },
    { menu: diagram, label: t('canvasKeys.delete'), accelerator: t('canvasKeys.deleteKey') },
    { menu: panel, label: t('canvasKeys.panelNext'), accelerator: t('canvasKeys.tab') },
    { menu: panel, label: t('canvasKeys.panelMove'), accelerator: t('canvasKeys.arrows') },
    { menu: panel, label: t('canvasKeys.rename'), accelerator: 'F2' },
    { menu: panel, label: t('canvasKeys.clearSelection'), accelerator: t('canvasKeys.escape') },
    { menu: panel, label: t('canvasKeys.delete'), accelerator: t('canvasKeys.deleteKey') },
  ];
}
