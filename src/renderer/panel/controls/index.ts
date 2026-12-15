import type { ComponentType } from 'react';
import type { ControlKind } from '../../../shared/model/types';
import { ArrayControl } from './ArrayControl';
import { ButtonControl } from './ButtonControl';
import { CompositeControl } from './CompositeControl';
import { ChartControl, DigitalGraphControl, GraphControl, IntensityChartControl, IntensityGraphControl, XyGraphControl } from './ChartControls';
import { EnumControl } from './EnumControl';
import { ErrorBoxControl } from './ErrorBoxControl';
import { GaugeControl } from './GaugeControl';
import { ImageControl } from './ImageControl';
import { LabelControl } from './LabelControl';
import { LedControl } from './LedControl';
import { ListboxControl, MulticolumnListboxControl, RingControl, TabControl, TreeControl } from './ListControls';
import { NumericControl } from './NumericControl';
import { PathControl } from './PathControl';
import { RecordControl } from './RecordControl';
import { ResourceControl } from './ResourceControl';
import { SliderControl } from './SliderControl';
import { TableControl } from './TableControl';
import { TextAreaControl, TextControl } from './TextControl';
import { ToggleControl } from './ToggleControl';
import { UnknownControl } from './UnknownControl';
import type { ControlProps } from './types';

export type { ControlProps } from './types';

/** The renderer for a kind, or the placeholder. */
export function rendererFor(kind: string): ComponentType<ControlProps> {
  return (CONTROL_RENDERERS as Record<string, ComponentType<ControlProps> | undefined>)[kind] ?? UnknownControl;
}

/** One renderer per control kind. Add a kind: add its file and one line here. */
export const CONTROL_RENDERERS: Record<ControlKind, ComponentType<ControlProps>> = {
  numeric: NumericControl, slider: SliderControl, gauge: GaugeControl, toggle: ToggleControl, button: ButtonControl,
  led: LedControl, text: TextControl, textArea: TextAreaControl, enum: EnumControl, path: PathControl,
  resource: ResourceControl, table: TableControl, array: ArrayControl, record: RecordControl, chart: ChartControl,
  graph: GraphControl, xyGraph: XyGraphControl, errorBox: ErrorBoxControl, label: LabelControl, image: ImageControl,
  composite: CompositeControl, tab: TabControl, ring: RingControl, listbox: ListboxControl,
  multicolumnListbox: MulticolumnListboxControl, tree: TreeControl,
  intensityGraph: IntensityGraphControl, intensityChart: IntensityChartControl, digitalGraph: DigitalGraphControl,
};
