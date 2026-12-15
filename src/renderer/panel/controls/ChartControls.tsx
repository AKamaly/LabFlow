import { ChartView } from '../../charts/ChartView';
import type { ChartKind } from '../../../shared/charts';
import type { ControlProps } from './types';

function Chartish(kind: ChartKind, { item, value, tick, runStartMs, runId, onProp }: ControlProps): JSX.Element {
  return (
    <ChartView
      kind={kind} value={value} tick={tick} runStartMs={runStartMs} runId={runId} props={item.props} name={item.label}
      width={item.w} height={item.h} onProp={onProp}
    />
  );
}

export const ChartControl = (p: ControlProps): JSX.Element => Chartish('chart', p);
export const GraphControl = (p: ControlProps): JSX.Element => Chartish('graph', p);
export const XyGraphControl = (p: ControlProps): JSX.Element => Chartish('xyGraph', p);
export const IntensityGraphControl = (p: ControlProps): JSX.Element => Chartish('intensityGraph', p);
export const IntensityChartControl = (p: ControlProps): JSX.Element => Chartish('intensityChart', p);
export const DigitalGraphControl = (p: ControlProps): JSX.Element => Chartish('digitalGraph', p);
