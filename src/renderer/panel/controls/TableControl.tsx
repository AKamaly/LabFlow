import type { ControlProps } from './types';
import { t } from '../../i18n';

export function TableControl({ item, value, interactive, onChange }: ControlProps): JSX.Element {
  const rows: unknown[][] = Array.isArray(value) ? (value as unknown[]).map((r) => (Array.isArray(r) ? r : [r])) : [];
  const cols = Math.max(3, ...rows.map((r) => r.length));
  const editable = interactive && item.role === 'control';
  const grid = rows.length ? rows : [[]];
  const setCell = (r: number, c: number, text: string) => {
    const next = grid.map((row) => row.slice());
    while (next.length <= r) next.push([]);
    while (next[r].length <= c) next[r].push('');
    next[r][c] = text;
    onChange(next);
  };
  return (
    <div className="lf-ctl lf-table" aria-label={item.label}>
      <table>
        <tbody>
          {Array.from({ length: Math.max(grid.length, 4) }, (_, r) => (
            <tr key={r}>
              {Array.from({ length: cols }, (_, c) => (
                <td key={c}>
                  <input className="lf-cell" readOnly={!editable} value={String(grid[r]?.[c] ?? '')}
                    aria-label={t('tableControl.rowColumn', { label: item.label, value: r + 1, value2: c + 1 })} onChange={(e) => setCell(r, c, e.target.value)} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
