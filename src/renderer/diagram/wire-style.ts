// How a wire is drawn: colour token and width. LabFlow's default is here; the Classic layout provides
// its own through WireStyleContext, so WireEdge stays one component.
import { createContext } from 'react';
import { wireWidth, type WireData } from './to-flow';

export interface WireLook {
  /** A CSS colour, always a var(--token). */
  stroke: string;
  width: number;
}

export type WireStyle = (data: Pick<WireData, 'wireClass' | 'depth' | 'numeric'>) => WireLook;

export const defaultWireStyle: WireStyle = (d) => ({ stroke: `var(--wire-${d.wireClass})`, width: wireWidth(d) });

export const WireStyleContext = createContext<WireStyle>(defaultWireStyle);
