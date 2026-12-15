import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import { handleId, type TerminalData } from './to-flow';
import { useNodeDebugClass } from '../run/DebugGlyphs';
import { t } from '../i18n';
import { a11yNodeId, nodeName, portName } from './a11y';
import { useDiagram } from './context';

/** The diagram end of a panel item: a 64x28 pill with the item label and its type. */
export function TerminalView({ id, data, selected }: NodeProps<Node<TerminalData, 'lfTerminal'>>): JSX.Element {
  const control = data.role === 'control';
  const dbg = useNodeDebugClass(data.frame, data.nodeId);
  const { docId } = useDiagram();
  const port = t(control ? 'a11y.outputPort' : 'a11y.inputPort', { port: portName({ label: t('a11y.valuePort'), typeLabel: data.typeLabel }) });
  return (
    <div className={`lf-terminal wire-${data.wireClass} ${control ? 'is-control' : 'is-indicator'} ${selected ? 'selected' : ''} ${dbg}`}
      title={`${data.itemLabel}: ${data.typeLabel} (${control ? 'control' : 'indicator'})`}
      id={a11yNodeId(docId, id)} role="group" aria-roledescription={t('a11y.terminalRole')}
      aria-label={nodeName({ type: 'lfTerminal', itemLabel: data.itemLabel, typeLabel: data.typeLabel, role: data.role, errors: data.errors })}>
      <span className="lf-term-label">{data.itemLabel}</span>
      <span className="lf-term-type">{data.typeLabel}</span>
      {control
        ? <Handle type="source" position={Position.Right} id={handleId('o', 'value')} className={`lf-port wire-${data.wireClass}`} title={t('common.value', { typeLabel: data.typeLabel })} aria-label={port} />
        : <Handle type="target" position={Position.Left} id={handleId('i', 'value')} className={`lf-port wire-${data.wireClass}`} title={t('common.value', { typeLabel: data.typeLabel })} aria-label={port} />}
    </div>
  );
}
