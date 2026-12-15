import type { PanelItem } from '../../../shared/model/types';
import type { ControlDoc } from '../composite/control-file';

export interface ControlProps {
  item: PanelItem;
  /** Current value: the control's own value, or the engine value for an indicator. */
  value: unknown;
  /** True when the user can change it now (a control, outside edit mode or during a run). */
  interactive: boolean;
  onChange(value: unknown): void;
  /** Resource control: aliases plus discovered instruments. */
  resources?: string[];
  /** Path control: ask the shell for a path. Resolves to undefined when cancelled. */
  onBrowse?(mode: 'open' | 'save' | 'folder'): Promise<string | undefined>;
  /** Chart: bumps on each engine write. */
  tick?: number;
  runStartMs?: number;
  runId?: string | number;
  /** Charts and graphs: a property the user changed in the view (cursors); forwarded to a running program. */
  onProp?(name: string, value: unknown): void;
  /** Composite: finds the .lfcontrol at a project path. Undefined when it is missing or unreadable. */
  loadControl?(path: string): ControlDoc | undefined;
  /** Composite: the paths of the composites this one sits inside, to stop a control from containing itself. */
  chain?: string[];
  /** Tab control while editing: show another page without changing the value (an indicator, or a locked panel). */
  onView?(page: number): void;
}

export const num = (v: unknown, fallback = 0): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
export const str = (v: unknown): string => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v));
export const prop = <T,>(item: PanelItem, key: string, fallback: T): T => {
  const v = item.props[key];
  return (v === undefined ? fallback : v) as T;
};
