// Event structure runtime. Each execution waits for one event (or the timeout), runs the frame that handles it,
// and returns. Events queue per structure instance (per call path) in arrival order, so nothing is lost while a
// frame runs. User events arrive through dynamic registration ports, and panel events are delivered too.
import type { Call, ExecFrame, ExecNode, Runtime } from './exec';
import { syncFor } from './sync/run-sync';
import { structKeyOf } from './ui-events/hub';

export async function runEventStructure(n: ExecNode, ins: unknown[], at: ExecFrame, call: Call, rt: Runtime): Promise<unknown[]> {
  const s = n.struct!;
  const ev = s.event!;
  const ctx = call.ctx;
  const reg = syncFor(ctx).registration(`${call.callPath}|${at.path}|${n.id}`);
  ev.dynamic.forEach((d, k) => {
    if (ev.frameFor[k] >= 0) reg.bindUserEvent(k, ins[d.outerIn], d.id);
  });
  // Panel events arrive through the run's UI event hub into this same queue.
  if (ev.panel.length) ctx.ui.events?.attach(call.prog.path, call.callPath, structKeyOf(at.path, n.id), reg, ev.panel);
  let timeout = ev.timeoutIn >= 0 ? Math.trunc(Number(ins[ev.timeoutIn])) : -1;
  if (ev.timeoutFrame < 0 || !Number.isFinite(timeout)) timeout = -1;
  const e = await reg.next(timeout, ctx.signal, ctx.clock);   // the job's signal inside an async job (I3)
  const k = e ? (e.frame ?? ev.frameFor[e.slot]) : ev.timeoutFrame;
  const frame = s.frames[k];
  const inVals = new Array(frame.inPorts.length);
  for (const t of s.inTunnels) {
    const fi = t.frameIn[k];
    if (fi >= 0) inVals[fi] = ins[t.outerIn];
  }
  if (ev.sourceIn[k] >= 0) inVals[ev.sourceIn[k]] = e ? e.source : '';
  if (ev.typeIn[k] >= 0) inVals[ev.typeIn[k]] = e ? e.type : 'timeout';
  if (ev.dataIn[k] >= 0) inVals[ev.dataIn[k]] = e?.data;
  if (ev.oldIn[k] >= 0) inVals[ev.oldIn[k]] = e?.old === undefined ? ev.oldNewDefault[k] : e.old;
  if (ev.newIn[k] >= 0) inVals[ev.newIn[k]] = e?.new === undefined ? ev.oldNewDefault[k] : e.new;
  if (ev.keyIn[k] >= 0) inVals[ev.keyIn[k]] = e?.key ?? '';
  const o = await rt.runFrame(frame, inVals, call);
  const outs = n.outDefaults.slice();
  for (const t of s.outTunnels) {
    const fo = t.frameOut[k];
    outs[t.outerOut] = fo >= 0 ? o[fo] : t.default;
  }
  return outs;
}
