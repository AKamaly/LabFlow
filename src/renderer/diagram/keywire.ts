// Wiring from the keyboard, as a pure state machine. With a node selected, W lists its ports; arrows pick
// one and Enter takes it. Then arrows move to the node at the other end and Enter lists that node's ports on the
// other side; arrows and Enter pick the port, and the editor makes the wire through the same path the mouse uses
// (type checks and refusal messages included). Escape steps back; Escape on the first step leaves wire mode.
import type { Dir } from './keynav';
import { arrowDir } from './keynav';
import { t } from '../i18n';

/** A port as the keyboard lists it. `handle` is the xyflow handle id (`o:value`, `i:a`, `ii:...`). */
export interface KPort { handle: string; dir: 'in' | 'out'; name: string }

export interface WireFrom { node: string; port: KPort }

export type WireMode =
  | { step: 'from'; node: string; ports: KPort[]; index: number }
  | { step: 'target'; from: WireFrom; node: string }
  | { step: 'to'; from: WireFrom; node: string; ports: KPort[]; index: number };

/** What the state machine needs from the editor. */
export interface WireEnv {
  /** The ports of a node (flow id), in drawing order. */
  portsOf(node: string): KPort[];
  /** The nearest other node in a direction, never `exclude`; with no direction, the nearest in any direction. */
  nearest(node: string, dir: Dir | null, exclude: string): string | null;
  /** A short spoken name for a node (its label or title). */
  nameOf(node: string): string;
}

/** A wire the editor should make: xyflow's connection shape, output end first. */
export interface WireConnect { source: string; sourceHandle: string; target: string; targetHandle: string }

export interface WireStep {
  /** The next mode; null leaves wire mode. */
  mode: WireMode | null;
  /** Make this wire (the editor leaves wire mode when it is made, and stays on this step when it is refused). */
  connect?: WireConnect;
  /** The node the keyboard is on now (the editor shows it as the selection). */
  focus?: string;
  /** Text for the live region. */
  say?: string;
  /** True when the key was used (the editor then prevents its default). */
  handled: boolean;
}

const portText = (p: KPort) => p.name;

/** W on a selected node: lists its ports. Null mode (with a message) when the node has none. */
export function startWire(node: string, env: WireEnv): WireStep {
  const ports = env.portsOf(node);
  if (!ports.length) return { mode: null, say: t('keywire.noPorts', { node: env.nameOf(node) }), handled: true };
  return {
    mode: { step: 'from', node, ports, index: 0 },
    say: t('keywire.pickFromPort', { node: env.nameOf(node), port: portText(ports[0]), count: ports.length }),
    handled: true,
  };
}

const cycle = (i: number, by: number, n: number) => (i + by + n) % n;

/** One key in wire mode. */
export function wireKey(mode: WireMode, key: string, env: WireEnv): WireStep {
  const dir = arrowDir(key);
  if (mode.step === 'from' || mode.step === 'to') {
    if (dir) {
      const index = cycle(mode.index, dir === 'down' || dir === 'right' ? 1 : -1, mode.ports.length);
      return { mode: { ...mode, index }, say: portText(mode.ports[index]), handled: true };
    }
    if (key === 'Escape') {
      if (mode.step === 'from') return { mode: null, say: t('keywire.cancelled'), handled: true };
      return { mode: { step: 'target', from: mode.from, node: mode.node }, focus: mode.node,
        say: t('keywire.pickTarget', { node: env.nameOf(mode.node) }), handled: true };
    }
    if (key === 'Enter' || key === ' ') {
      const port = mode.ports[mode.index];
      if (mode.step === 'to') {
        const out = mode.from.port.dir === 'out' ? { node: mode.from.node, port: mode.from.port } : { node: mode.node, port };
        const inp = mode.from.port.dir === 'out' ? { node: mode.node, port } : { node: mode.from.node, port: mode.from.port };
        return {
          mode,
          connect: { source: out.node, sourceHandle: out.port.handle, target: inp.node, targetHandle: inp.port.handle },
          handled: true,
        };
      }
      const from = { node: mode.node, port };
      const target = env.nearest(mode.node, port.dir === 'out' ? 'right' : 'left', mode.node) ?? env.nearest(mode.node, null, mode.node);
      if (!target) return { mode: null, say: t('keywire.noOtherNode'), handled: true };
      return { mode: { step: 'target', from, node: target }, focus: target,
        say: t('keywire.pickTarget', { node: env.nameOf(target) }), handled: true };
    }
    return { mode, handled: false };
  }
  // step 'target': arrows move between nodes, Enter lists the ports on the other side.
  if (dir) {
    const next = env.nearest(mode.node, dir, mode.from.node);
    if (!next) return { mode, handled: true, say: t('keywire.nothingThatWay') };
    return { mode: { ...mode, node: next }, focus: next, say: env.nameOf(next), handled: true };
  }
  if (key === 'Escape') {
    const ports = env.portsOf(mode.from.node);
    const index = Math.max(0, ports.findIndex((p) => p.handle === mode.from.port.handle));
    return { mode: ports.length ? { step: 'from', node: mode.from.node, ports, index } : null, focus: mode.from.node,
      say: ports.length ? t('keywire.pickFromPort', { node: env.nameOf(mode.from.node), port: portText(ports[index]), count: ports.length })
        : t('keywire.cancelled'),
      handled: true };
  }
  if (key === 'Enter' || key === ' ') {
    const want = mode.from.port.dir === 'out' ? 'in' : 'out';
    const ports = env.portsOf(mode.node).filter((p) => p.dir === want);
    if (!ports.length) {
      return { mode, say: t(want === 'in' ? 'keywire.noInputs' : 'keywire.noOutputs', { node: env.nameOf(mode.node) }), handled: true };
    }
    return { mode: { step: 'to', from: mode.from, node: mode.node, ports, index: 0 },
      say: t('keywire.pickToPort', { node: env.nameOf(mode.node), port: portText(ports[0]), count: ports.length }), handled: true };
  }
  return { mode, handled: false };
}

/** The line the wire-mode bar shows for the current step. */
export function wireHint(mode: WireMode, env: Pick<WireEnv, 'nameOf'>): string {
  if (mode.step === 'from') return t('keywire.hintFrom', { node: env.nameOf(mode.node), port: portText(mode.ports[mode.index]) });
  const from = t('keywire.endName', { node: env.nameOf(mode.from.node), port: portText(mode.from.port) });
  if (mode.step === 'target') return t('keywire.hintTarget', { from, node: env.nameOf(mode.node) });
  return t('keywire.hintTo', { from, node: env.nameOf(mode.node), port: portText(mode.ports[mode.index]) });
}
