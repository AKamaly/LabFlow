// Program analyzer rules. Each rule has a fixed id and looks at one frame (or one whole program).
// Rules only read the documents and the node registry, they never run anything.
import type { Diagram, DiagramNode, FramePath, ProgramDoc, ProjectDoc } from '../../shared/model/types';
import { declaredPorts, parseConfig, type NodeRegistry } from '../registry';

export type Severity = 'error' | 'warning' | 'info';
export interface Finding { rule: string; severity: Severity; program: string; frame: FramePath; nodeId?: string; message: string }
/** What a rule reports. The runner adds the rule id, severity and program. */
export interface Hit { frame?: FramePath; nodeId?: string; message: string }

export interface ProgramCtx { doc: ProgramDoc; reg: NodeRegistry; project: ProjectDoc }
export interface FrameCtx extends ProgramCtx {
  path: FramePath;
  /** How many structures enclose this frame. The top diagram is 0. */
  depth: number;
  diagram: Diagram;
}
export interface Rule {
  id: string;
  severity: Severity;
  scope: 'program' | 'frame';
  check(ctx: ProgramCtx & Partial<FrameCtx>): Hit[];
}

const STRUCTURES = new Set(['loop.for', 'loop.while', 'case', 'sequence', 'event']);
export const isStructure = (n: DiagramNode): boolean => STRUCTURES.has(n.kind);
const nameOf = (n: DiagramNode, reg: NodeRegistry): string => n.label?.trim() || reg.get(n.kind)?.title || n.kind;

// ---- graph helpers ------------------------------------------------------------------

/** Ids of every node reachable by following wires forward from `id`. */
function downstream(d: Diagram, id: string): Set<string> {
  const seen = new Set<string>();
  const queue = [id];
  while (queue.length) {
    const cur = queue.pop()!;
    for (const w of d.wires) {
      if (w.from.node === cur && !seen.has(w.to.node)) {
        seen.add(w.to.node);
        queue.push(w.to.node);
      }
    }
  }
  return seen;
}

/** Ids of every node that feeds `id`, directly or through other nodes. */
function upstream(d: Diagram, id: string): Set<string> {
  const seen = new Set<string>();
  const queue = [id];
  while (queue.length) {
    const cur = queue.pop()!;
    for (const w of d.wires) {
      if (w.to.node === cur && !seen.has(w.from.node)) {
        seen.add(w.from.node);
        queue.push(w.from.node);
      }
    }
  }
  return seen;
}

function allNodes(d: Diagram): DiagramNode[] {
  return d.nodes.flatMap((n) => [n, ...(n.frames ?? []).flatMap((f) => allNodes(f.diagram))]);
}

function framesOf(d: Diagram): Diagram[] {
  return [d, ...d.nodes.flatMap((n) => (n.frames ?? []).flatMap((f) => framesOf(f.diagram)))];
}

const hasOut = (d: Diagram, id: string, port: string): boolean => d.wires.some((w) => w.from.node === id && w.from.port === port);
const nodeById = (d: Diagram, id: string): DiagramNode | undefined => d.nodes.find((n) => n.id === id);

function portsOf(reg: NodeRegistry, n: DiagramNode): { inputs: { id: string }[]; outputs: { id: string }[] } | undefined {
  const def = reg.get(n.kind);
  if (!def) return undefined;
  const cfg = parseConfig(def, n.config);
  return cfg.ok ? declaredPorts(def, cfg.config) : undefined;
}

// ---- rules ----------------------------------------------------------------------------

const errorOutUnwired: Rule = {
  id: 'error-out-unwired', severity: 'warning', scope: 'frame',
  check: ({ diagram, reg }) => diagram!.nodes.flatMap((n) => {
    const def = reg.get(n.kind);
    if (!def || (def.effects !== 'io' && def.effects !== 'instrument')) return [];
    if (!portsOf(reg, n)?.outputs.some((p) => p.id === 'errOut')) return [];
    if (hasOut(diagram!, n.id, 'errOut')) return [];
    return [{ nodeId: n.id, message: `${nameOf(n, reg)} has its error out unwired, so a failure here goes unnoticed. Wire it on, or to an error indicator.` }];
  }),
};

const unusedNode: Rule = {
  id: 'unused-node', severity: 'warning', scope: 'frame',
  check: ({ diagram, reg }) => diagram!.nodes.flatMap((n) => {
    const isConst = n.kind === 'const';
    const def = reg.get(n.kind);
    if (!isConst && (!def || def.effects !== 'pure' || n.kind === 'prog.stop')) return [];
    const outs = isConst ? [{ id: 'value' }] : portsOf(reg, n)?.outputs ?? [];
    if (outs.length === 0 || outs.some((p) => hasOut(diagram!, n.id, p.id))) return [];
    return [{ nodeId: n.id, message: `${isConst ? 'This constant' : nameOf(n, reg)} is not wired to anything.` }];
  }),
};

const unusedControl: Rule = {
  id: 'unused-control', severity: 'warning', scope: 'program',
  check: ({ doc }) => doc.panel.items.flatMap((item) => {
    if (item.role !== 'control' || item.kind === 'label' || item.kind === 'image') return [];
    if (doc.connector.inputs.includes(item.id)) return [];
    const holders = framesOf(doc.diagram);
    const terminals = holders.flatMap((d) => d.nodes.filter((n) => n.kind === 'terminal' && n.config.item === item.id).map((n) => ({ n, d })));
    if (terminals.some(({ n, d }) => hasOut(d, n.id, 'value'))) return [];
    return [{ nodeId: terminals[0]?.n.id, message: `The control "${item.label}" is not used by the diagram.` }];
  }),
};

function stopSource(d: Diagram): DiagramNode | undefined {
  const w = d.wires.find((x) => x.to.node === '@out' && x.to.port === 'stop');
  return w ? nodeById(d, w.from.node) : undefined;
}

const whileNeverStops: Rule = {
  id: 'while-never-stops', severity: 'error', scope: 'frame',
  check: ({ diagram }) => diagram!.nodes.flatMap((n) => {
    if (n.kind !== 'loop.while') return [];
    const stopWhen = n.config.stopWhen === 'false' ? false : true;
    for (const f of n.frames ?? []) {
      const src = stopSource(f.diagram);
      if (src?.kind !== 'const' || typeof src.config.value !== 'boolean') continue;
      if (src.config.value === stopWhen) continue;
      if (allNodes(f.diagram).some((x) => x.kind === 'prog.stop')) continue;
      return [{ nodeId: n.id, message: `This While Loop never stops: its stop input is a constant ${src.config.value}, and the loop stops on ${stopWhen}.` }];
    }
    return [];
  }),
};

/** True when the stop value is computed from the iteration count or a shift register, so the loop ends by itself. */
function stopFollowsCounter(d: Diagram): boolean {
  const w = d.wires.find((x) => x.to.node === '@out' && x.to.port === 'stop');
  if (!w) return false;
  const feeds = new Set([w.from.node, ...upstream(d, w.from.node)]);
  return d.wires.some((x) => x.from.node === '@in' && (x.from.port === 'i' || x.from.port.startsWith('sr:')) && (feeds.has(x.to.node) || (x.to.node === '@out' && x.to.port === 'stop')));
}

const PAUSES = /queue|event|notif|semaphore|rendezvous/i;
const busyLoop: Rule = {
  id: 'busy-loop', severity: 'warning', scope: 'frame',
  check: ({ diagram, reg }) => diagram!.nodes.flatMap((n) => {
    if (n.kind !== 'loop.while') return [];
    for (const f of n.frames ?? []) {
      const inside = allNodes(f.diagram);
      const waits = inside.some((x) => {
        if (x.kind === 'time.wait' || x.kind === 'sub' || x.kind === 'dlg.message' || PAUSES.test(x.kind)) return true;
        const e = reg.get(x.kind)?.effects;
        return e === 'io' || e === 'instrument' || e === 'ui';
      });
      if (waits) continue;
      // A loop that stops on its own count or shift register ends by itself, so it is a plain computation.
      if (stopFollowsCounter(f.diagram)) continue;
      return [{ nodeId: n.id, message: 'This While Loop never waits. It will use a whole CPU core. Add a Wait, or read an instrument or an event inside it.' }];
    }
    return [];
  }),
};

const GLOBAL_WRITE = /^global\.(write|set|store)/;
const parallelWrite: Rule = {
  id: 'parallel-write', severity: 'error', scope: 'frame',
  check: ({ doc, diagram }) => {
    const groups = new Map<string, { n: DiagramNode; what: string }[]>();
    for (const n of diagram!.nodes) {
      let key: string | undefined, what = '';
      if (n.kind === 'terminal') {
        const item = doc.panel.items.find((i) => i.id === n.config.item);
        if (item?.role === 'indicator') { key = `panel:${item.id}`; what = `the indicator "${item.label}"`; }
      } else if (GLOBAL_WRITE.test(n.kind)) {
        const g = String(n.config.name ?? n.config.global ?? '');
        key = `global:${g}`; what = `the global "${g}"`;
      }
      if (key) (groups.get(key) ?? groups.set(key, []).get(key)!).push({ n, what });
    }
    const hits: Hit[] = [];
    for (const list of groups.values()) {
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const a = list[i].n, b = list[j].n;
          if (downstream(diagram!, a.id).has(b.id) || downstream(diagram!, b.id).has(a.id)) continue;
          hits.push({ nodeId: b.id, message: `Two branches write ${list[j].what} with nothing fixing their order. Wire one after the other, for example through error wires.` });
        }
      }
    }
    return hits;
  },
};

/** A node that takes the handle with it: a structure or a subprogram may close it, so we cannot tell. */
const handsOver = (d: Diagram, ids: Set<string>): boolean => [...ids].some((id) => {
  const n = nodeById(d, id);
  return n !== undefined && (isStructure(n) || n.kind === 'sub');
});

function pairedClose(open: string, close: string, what: string, advice: string): Rule['check'] {
  return ({ diagram, reg }) => diagram!.nodes.flatMap((n) => {
    if (n.kind !== open) return [];
    const reach = downstream(diagram!, n.id);
    if ([...reach].some((id) => nodeById(diagram!, id)?.kind === close) || handsOver(diagram!, reach)) return [];
    return [{ nodeId: n.id, message: `${nameOf(n, reg)} ${what}. ${advice}` }];
  });
}

const instrumentNotClosed: Rule = {
  id: 'instrument-not-closed', severity: 'warning', scope: 'frame',
  check: pairedClose('instr.open', 'instr.close', 'opens an instrument that is never closed', 'Wire its session on to Close Instrument.'),
};

const reportNotSaved: Rule = {
  id: 'report-not-saved', severity: 'warning', scope: 'frame',
  check: pairedClose('rpt.new', 'rpt.save', 'starts a report that is never saved', 'Wire its report on to Save Report.'),
};

const hardcodedResource: Rule = {
  id: 'hardcoded-resource', severity: 'info', scope: 'frame',
  check: ({ diagram, project }) => diagram!.nodes.flatMap((n) => {
    if (n.kind !== 'const' || typeof n.config.value !== 'string') return [];
    const value = n.config.value.trim().toLowerCase();
    if (!value) return [];
    const alias = project.instruments.find((i) => i.resource.trim().toLowerCase() === value);
    return alias ? [{ nodeId: n.id, message: `This constant repeats the resource of the alias "${alias.alias}". Use the alias, so one edit in the project covers every program.` }] : [];
  }),
};

const deepNesting: Rule = {
  id: 'deep-nesting', severity: 'warning', scope: 'frame',
  check: ({ diagram, depth }) => depth !== 4 ? [] : diagram!.nodes.filter(isStructure).map((n) => ({
    nodeId: n.id, message: 'This structure is 5 levels deep. Move the inner part into a subprogram so each diagram stays readable.',
  })),
};

const largeDiagram: Rule = {
  id: 'large-diagram', severity: 'warning', scope: 'frame',
  check: ({ diagram }) => diagram!.nodes.length > 200
    ? [{ message: `This diagram has ${diagram!.nodes.length} nodes. Split it with Create Subprogram from Selection.` }] : [],
};

const missingDescription: Rule = {
  id: 'missing-description', severity: 'info', scope: 'program',
  check: ({ doc }) => doc.description.trim() === '' ? [{ message: 'This program has no description. Add one in the Inspector so others know what it does.' }] : [],
};

const defaultIcon: Rule = {
  id: 'default-icon', severity: 'info', scope: 'program',
  check: ({ doc }) => {
    const used = doc.connector.inputs.length + doc.connector.outputs.length > 0;
    const plain = doc.icon.glyph === 'none' && (doc.icon.text.trim() === '' || doc.icon.text === doc.name.slice(0, 8));
    return used && plain ? [{ message: 'This program has a connector but still has the default icon. Pick a glyph so it is easy to spot as a subprogram.' }] : [];
  },
};

const INT_ENTRY = /^(-?\d+)?(\.\.(-?\d+)?)?$/;
const isIntegerCase = (n: DiagramNode): boolean => {
  const entries = (n.frames ?? []).filter((f) => !f.isDefault).flatMap((f) => f.match ?? []).flatMap((m) => m.split(',')).map((s) => s.trim());
  return entries.length > 0 && entries.every((e) => e !== '' && INT_ENTRY.test(e));
};

const caseMissingDefaultRisk: Rule = {
  id: 'case-missing-default-risk', severity: 'warning', scope: 'frame',
  check: ({ diagram }) => diagram!.nodes.flatMap((n) => {
    if (n.kind !== 'case' || !isIntegerCase(n)) return [];
    const def = (n.frames ?? []).find((f) => f.isDefault);
    if (!def || def.diagram.nodes.length > 0) return [];
    return [{ nodeId: n.id, message: 'The default frame of this Case is empty, so an unexpected number is silently ignored. Handle it, or raise an error.' }];
  }),
};

const unreachableFrame: Rule = {
  id: 'unreachable-frame', severity: 'warning', scope: 'frame',
  check: ({ diagram }) => diagram!.nodes.flatMap((n) => {
    if (n.kind !== 'case') return [];
    const hits: Hit[] = [];
    const seen = new Set<string>();
    const frames = n.frames ?? [];
    frames.forEach((f, i) => {
      if (f.isDefault) return;
      const entries = (f.match ?? []).flatMap((m) => m.split(',')).map((s) => s.trim()).filter((s) => s !== '');
      if (entries.length === 0) hits.push({ nodeId: n.id, message: `Frame ${i + 1} of this Case has no values to match, so it can never run.` });
      else if (entries.every((e) => seen.has(e))) hits.push({ nodeId: n.id, message: `Frame ${i + 1} of this Case only matches values that an earlier frame already takes, so it can never run.` });
      entries.forEach((e) => seen.add(e));
    });
    const def = frames.findIndex((f) => f.isDefault);
    if (def >= 0 && seen.has('true') && seen.has('false')) {
      hits.push({ nodeId: n.id, message: `The default frame (${def + 1}) of this Case can never run, because true and false are both handled.` });
    }
    return hits;
  }),
};

export const RULES: Rule[] = [
  errorOutUnwired, unusedNode, unusedControl, whileNeverStops, busyLoop, parallelWrite, instrumentNotClosed, reportNotSaved,
  hardcodedResource, deepNesting, largeDiagram, missingDescription, defaultIcon, caseMissingDefaultRisk, unreachableFrame,
];
