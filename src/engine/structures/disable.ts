// Conditional disable (`disable.cond`) and always-disabled (`disable.always`) structures. Only the active frame
// is compiled and run; the others are never compiled, so broken code in them never breaks the program.
//
// - disable.cond: each frame has `config.condition`, an expression on project symbols (conditions.ts). The first
//   frame whose condition holds is active; a frame with isDefault is active when none holds.
// - disable.always: the frame with `config.enabled === true` is active (at most one); every other frame is
//   disabled for good. With no enabled frame nothing runs.
// Tunnels work as on a Case: in tunnels need an outside wire, out tunnels need a wire in the active frame
// (or Use Default If Unwired).
import { z } from 'zod';
import type { DiagramNode, Frame } from '../../shared/model/types';
import { defaultValue, type DataType } from '../../shared/types/datatype';
import type { Call, ExecFrame, ExecNode, ExecStruct, InTunnel, OutTunnel, Runtime } from '../exec';
import type { ResolvedPort } from '../registry';
import type { Built, FrameResult, StructCompileApi, StructureKindDef, WireTypes } from './api';
import { evalCondition } from './conditions';
import type { Wire } from '../../shared/model/types';

const VOID: DataType = { k: 'void' };

const tunnelsSchema = z.object({
  tunnels: z.array(z.object({
    id: z.string().min(1),
    dir: z.enum(['in', 'out']),
    mode: z.enum(['value', 'index', 'last']).default('value'),
    useDefault: z.boolean().optional(),
  })).default([]),
});

const frameName = (f: Frame, i: number): string => (f.config?.['label'] ? String(f.config['label']) : `${i}`);

/** Index of the active frame, -1 for none, or null after reporting an error. */
type Pick = (api: StructCompileApi, dn: DiagramNode, title: string) => number | null;

const pickCond: Pick = (api, dn, title) => {
  const frames = dn.frames ?? [];
  let fallback = -1;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (f.isDefault) {
      if (fallback >= 0) {
        api.err('bad-config', `${title}: only one frame can be the default.`, { nodeId: dn.id });
        return null;
      }
      fallback = i;
    }
  }
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i];
    if (f.isDefault) continue;
    const cond = typeof f.config?.['condition'] === 'string' ? (f.config['condition'] as string) : '';
    if (!cond.trim()) {
      api.err('bad-config', `${title}: frame ${frameName(f, i)} has no condition. Type one, such as TARGET == "mac".`, { nodeId: dn.id });
      return null;
    }
    try {
      if (evalCondition(cond, api.symbols)) return i;
    } catch (e) {
      api.err('bad-config', `${title}: the condition of frame ${frameName(f, i)} cannot be read: ${(e as Error).message}.`, { nodeId: dn.id });
      return null;
    }
  }
  return fallback;
};

const pickAlways: Pick = (api, dn, title) => {
  const on = (dn.frames ?? []).flatMap((f, i) => (f.config?.['enabled'] === true ? [i] : []));
  if (on.length > 1) {
    api.err('bad-config', `${title}: only one frame can be enabled.`, { nodeId: dn.id });
    return null;
  }
  return on[0] ?? -1;
};

function compileDisable(pick: Pick) {
  return (api: StructCompileApi, dn: DiagramNode, inc: Map<string, Wire>, wt: WireTypes): Built => {
    const en = api.shell(dn, 'ext');
    const title = en.title;
    const parsed = tunnelsSchema.safeParse(dn.config ?? {});
    if (!parsed.success) {
      api.err('bad-config', `${title}: bad settings: ${parsed.error.issues[0].message}`, { nodeId: dn.id });
      return { node: en, ok: false };
    }
    const frames = dn.frames ?? [];
    if (!frames.length) {
      api.err('bad-config', `${title}: it needs at least one frame.`, { nodeId: dn.id });
      return { node: en, ok: false };
    }
    const tunnels = parsed.data.tunnels;
    const ids = new Set<string>();
    for (const t of tunnels) {
      if (ids.has(t.id)) {
        api.err('bad-config', `${title}: the tunnel id "${t.id}" is used twice.`, { nodeId: dn.id });
        return { node: en, ok: false };
      }
      ids.add(t.id);
    }
    const active = pick(api, dn, title);
    let ok = active !== null;

    const inputs: ResolvedPort[] = [];
    const outputs: ResolvedPort[] = [];
    const frameIn: WireTypes = new Map();
    const inTun = tunnels.filter((t) => t.dir === 'in');
    const outTun = tunnels.filter((t) => t.dir === 'out');
    for (const t of inTun) {
      const port = `tun:${t.id}`;
      const T = inc.has(port) ? wt.get(port) : undefined;
      if (!inc.has(port)) api.err('unwired-required', `${title}: tunnel ${t.id} needs a wire from outside.`, { nodeId: dn.id });
      if (!T) ok = false;
      inputs.push({ id: port, label: `tunnel ${t.id}`, type: T ?? VOID, optional: false });
      frameIn.set(port, T);
    }
    ok = api.knownPorts(en, inc, new Set(inputs.map((p) => p.id))) && ok;

    let fr: FrameResult | undefined;
    if (active !== null && active >= 0) {
      const f = frames[active];
      fr = api.compileFrame(dn, f, frameIn);
      const outIds = new Set(outTun.map((t) => `tun:${t.id}`));
      for (const [port, o] of fr.out) {
        if (!outIds.has(port)) {
          api.err('type-mismatch', `${title}: there is no output "${port}" inside.`, { nodeId: dn.id, wireId: o.wireId, frame: api.framePath(dn, f) });
          ok = false;
        }
      }
    }
    for (const t of outTun) {
      const port = `tun:${t.id}`;
      const o = fr?.out.get(port);
      if (!o) {
        if (active === -1) {
          api.err('case-output-unwired', `${title}: no frame is active, so tunnel ${t.id} has no value.`, { nodeId: dn.id });
        } else if (fr) {
          api.err('case-output-unwired', `${title}: tunnel ${t.id} is not wired in the active frame.`, { nodeId: dn.id });
        }
        ok = false;
      } else if (!o.type) {
        ok = false;
      }
      outputs.push({ id: port, label: `tunnel ${t.id}`, type: o?.type ?? VOID, optional: false });
    }

    api.finish(en, inputs, outputs, inc);
    const fs: ExecFrame[] = fr ? [fr.frame] : [];
    const struct: ExecStruct = {
      frames: fs, countIn: -1, selectIn: -1,
      inTunnels: inTun.map((t, k): InTunnel => ({ id: t.id, mode: 'value', outerIn: k, frameIn: fs.map((x) => x.inPorts.indexOf(`tun:${t.id}`)),
        elemDefault: undefined })),
      outTunnels: outTun.map((t, k): OutTunnel => ({ id: t.id, mode: 'value', outerOut: k, frameOut: fs.map((x) => x.outPorts.indexOf(`tun:${t.id}`)),
        seqFrameIn: fs.map(() => -1), default: defaultValue(outputs[k].type) })),
      shifts: [], iIn: -1, stopOut: -1, stopWhen: true, matchers: [], defaultFrame: -1,
    };
    en.struct = struct;
    en.config = { tunnels, active: active ?? -1 };
    return { node: en, ok };
  };
}

async function runDisable(n: ExecNode, ins: unknown[], _at: ExecFrame, call: Call, rt: Runtime): Promise<unknown[]> {
  const s = n.struct!;
  const outs = n.outDefaults.slice();
  const frame = s.frames[0];
  if (!frame) return outs;
  const inVals = new Array(frame.inPorts.length);
  for (const t of s.inTunnels) if (t.frameIn[0] >= 0) inVals[t.frameIn[0]] = ins[t.outerIn];
  const o = await rt.runFrame(frame, inVals, call);
  for (const t of s.outTunnels) {
    const fo = t.frameOut[0];
    outs[t.outerOut] = fo >= 0 ? o[fo] : t.default;
  }
  return outs;
}

export const disableCond: StructureKindDef = {
  kind: 'disable.cond',
  title: 'Conditional Disable',
  doc: 'Keeps several versions of the same code and uses the one whose condition matches the project, for example '
    + 'TARGET == "mac" or DEBUG == true. Conditions use project symbols with ==, !=, &&, || and !; TARGET is set for '
    + 'you. Only the first frame whose condition holds (or the default frame) is compiled and run, so code for other '
    + 'targets may use nodes this computer does not have.',
  compile: compileDisable(pickCond),
  run: runDisable,
};

export const disableAlways: StructureKindDef = {
  kind: 'disable.always',
  title: 'Disable',
  doc: 'Turns code off without deleting it. Only the frame marked enabled is compiled and run; the other frames are '
    + 'never compiled, so they may hold broken or unfinished code. Out tunnels take their values from the enabled frame.',
  compile: compileDisable(pickAlways),
  run: runDisable,
};
