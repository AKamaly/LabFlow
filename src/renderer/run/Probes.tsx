// The Probes dock: one row per probe with its number, wire, latest value and the time it arrived.
import './debug.css';
import { useMirror } from '../store/mirror';
import { docOfProgram, useDebug } from './debug-store';
import { formatTime, formatValue, frameWhere } from './highlight';
import { t } from '../i18n';

function programName(program: string): string {
  if (program.startsWith('untitled:')) return t('probes.untitled');
  const base = program.slice(program.lastIndexOf('/') + 1);
  return base.replace(/\.lfp$/, '');
}

export function Probes(): JSX.Element {
  const probes = useDebug((s) => s.probes);
  const wires = useDebug((s) => s.wires);
  const docs = useMirror((s) => s.docs);
  // The frame as people name it ("While Loop"), not its internal path.
  const where = (program: string, frame: string): string => {
    const id = docOfProgram(program);
    const doc = id ? docs[id] : undefined;
    return (doc && frameWhere(doc, frame)) || frame;
  };
  if (!probes.length) return <div className="lf-dock-empty">{t('probes.noProbesRightClickA')}</div>;
  return (
    <table className="lf-probes" aria-label={t('probes.probes')}>
      <thead>
        <tr><th>{t('common.probe')}</th><th>{t('common.wire')}</th><th>{t('common.value2')}</th><th>{t('probes.time')}</th><th /></tr>
      </thead>
      <tbody>
        {probes.map((p) => {
          const v = wires[p.id];
          return (
            <tr key={p.id}>
              <td><span className="lf-probe-badge">{p.n}</span></td>
              <td className="lf-probe-wire" title={p.frame ? t('probes.wireInFrame', { program: programName(p.program), frame: p.frame, wireId: p.wireId }) : t('probes.wire', { program: programName(p.program), wireId: p.wireId })}>
                {p.label}<span className="lf-probe-where">{programName(p.program)}{p.frame ? ` / ${where(p.program, p.frame)}` : ''}</span>
              </td>
              <td className="lf-probe-value" title={v ? formatValue(v.value, 2000) : undefined}>{v ? formatValue(v.value, 80) : t('probes.noValueYet')}</td>
              <td className="lf-probe-time">{v ? formatTime(v.at) : ''}</td>
              <td><button className="lf-probe-remove" title={t('probes.removeProbe', { n: p.n })} aria-label={t('probes.removeProbe', { n: p.n })}
                onClick={() => useDebug.getState().removeProbe(p.id)}>×</button></td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
