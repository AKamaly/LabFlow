// Compile and run rules for prog.start and prog.wait. Their ports come from the target program's
// connector, so the compiler builds them here instead of from the node catalog (see nodes/async.ts).
// - prog.start: config.path; inputs `in:<itemId>`; output `job`. Starts the program on its own abort signal
//   (which also aborts with the caller) and returns at once.
// - prog.wait: config.path (the same program); inputs `job`, `timeoutMs`; outputs `out:<itemId>` and `timedOut`.
import { z } from 'zod';
import type { DiagramNode, Wire } from '../../shared/model/types';
import { typeLabel, type DataType } from '../../shared/types/datatype';
import { RunFailure, StopRun, type Call, type ExecFrame, type ExecNode, type ExecProgram, type Runtime } from '../exec';
import { baseName } from '../../shared/model/paths';
import { JOB, jobsOf, type Job } from '../nodes/async';
import { runSubprogram } from '../subprogram-call';
import type { ResolvedPort } from '../registry';
import type { Built, StructCompileApi, StructureKindDef, WireTypes } from './api';
import { withArticle } from './words';

const pathConfig = z.object({ path: z.string().min(1) });
const I32: DataType = { k: 'i32' };
const BOOL: DataType = { k: 'bool' };

function target(api: StructCompileApi, en: ExecNode, dn: DiagramNode): ExecProgram | undefined {
  const cfg = pathConfig.safeParse(dn.config ?? {});
  if (!cfg.success) {
    api.err('bad-config', `${en.title}: set the program it runs (bad settings: ${cfg.error.issues[0].message}).`, { nodeId: dn.id });
    return undefined;
  }
  const abs = api.resolve(cfg.data.path);
  en.subPath = abs;
  en.config = { path: cfg.data.path };
  if (api.getDoc(abs)?.generic) {
    api.err('bad-config', `${en.title}: ${abs} is a type-generic program. Call it through a subprogram that fixes its types.`, { nodeId: dn.id });
    return undefined;
  }
  const child = api.compileProgram(abs);
  if (child === 'busy') {
    api.err('recursive-subprogram', `${en.title}: ${abs} would start itself.`, { nodeId: dn.id });
    return undefined;
  }
  if (!child) {
    api.err('missing-subprogram', `${en.title}: ${api.whyMissing(abs) ?? `the program ${abs} was not found.`}`, { nodeId: dn.id });
    return undefined;
  }
  return child;
}

function connector(api: StructCompileApi, en: ExecNode, dn: DiagramNode, child: ExecProgram, side: 'inputs' | 'outputs'): ResolvedPort[] | undefined {
  const out: ResolvedPort[] = [];
  for (const id of child.doc.connector[side]) {
    const item = child.items.get(id);
    if (!item) {
      api.err('missing-terminal', `${en.title}: its connector names panel item "${id}", which does not exist.`, { nodeId: dn.id });
      return undefined;
    }
    out.push({ id: `${side === 'inputs' ? 'in' : 'out'}:${id}`, label: item.label, type: item.type, optional: side === 'inputs' });
  }
  return out;
}

const progName = (p: ExecProgram | undefined, path: string): string => p?.doc.name ?? (baseName(path) || path);

export const progStart: StructureKindDef = {
  kind: 'prog.start',
  title: 'Start Program',
  doc: 'See Start Program in the Program category.',
  compile(api, dn, inc, wt, unknownSrc): Built {
    const en = api.shell(dn, 'ext');
    const child = target(api, en, dn);
    if (!child) return { node: en, ok: false };
    if (!dn.label) en.title = `Start ${child.doc.name}`;
    const inputs = connector(api, en, dn, child, 'inputs');
    if (!inputs) return { node: en, ok: false };
    let ok = api.knownPorts(en, inc, new Set(inputs.map((p) => p.id)));
    if (!unknownSrc) ok = api.checkAssign(en, inputs, inc, wt) && ok;
    api.finish(en, inputs, [{ id: 'job', label: 'job', type: JOB, optional: false }], inc);
    return { node: en, ok: ok && !unknownSrc };
  },
  run(n: ExecNode, ins: unknown[], _at: ExecFrame, call: Call, rt: Runtime): unknown[] {
    const child = rt.graph.programs.get(n.subPath!)!;
    const table = jobsOf(call.ctx.runId, rt.signal);
    const id = `job-${++table.seq}`;
    const ac = new AbortController();
    const signal = AbortSignal.any([call.ctx.signal, ac.signal]);
    const panel = new Map<string, unknown>();
    for (const item of child.doc.panel.items) panel.set(item.id, structuredClone(item.value));
    for (let k = 0; k < n.inputs.length; k++) if (n.wired[k]) panel.set(n.inputs[k].id.slice('in:'.length), ins[k]);
    const sub: Call = { prog: child, callPath: `${call.callPath}/${n.id}#${id}`, panel, ctx: { ...rt.ctxFor(child), signal } };
    const job: Job = { id, target: n.subPath!, status: 'running', panel, done: Promise.resolve(),
      stop: () => ac.abort(new DOMException('The job was stopped.', 'AbortError')) };
    // Start on the next turn, so the caller's next nodes run first: prog.start returns at once.
    job.done = Promise.resolve().then(() => runSubprogram(child, sub, rt, n.subPath!)).then(() => {
      job.status = 'ok';
    }, (e: unknown) => {
      if (signal.aborted || e instanceof StopRun) job.status = 'stopped';
      else {
        job.status = 'error';
        job.error = e instanceof Error ? e.message : String(e);
        // End the job's other parallel branches too (they would run on until the run ends).
        ac.abort(new DOMException('The job failed.', 'AbortError'));
      }
    });
    table.jobs.set(id, job);
    return [id];
  },
};

export const progWait: StructureKindDef = {
  kind: 'prog.wait',
  title: 'Wait for Job',
  doc: 'See Wait for Job in the Program category.',
  compile(api, dn, inc, wt): Built {
    const en = api.shell(dn, 'ext');
    const child = target(api, en, dn);
    if (!child) return { node: en, ok: false };
    if (!dn.label) en.title = `Wait for ${child.doc.name}`;
    const outputs = connector(api, en, dn, child, 'outputs');
    if (!outputs) return { node: en, ok: false };
    const inputs: ResolvedPort[] = [
      { id: 'job', label: 'job', type: JOB, optional: false },
      { id: 'timeoutMs', label: 'timeout (ms)', type: I32, optional: true, default: -1 },
    ];
    let ok = api.knownPorts(en, inc, new Set(inputs.map((p) => p.id)));
    if (!inc.has('job')) {
      api.err('unwired-required', `${en.title}: input job needs a wire.`, { nodeId: dn.id });
      ok = false;
    }
    const tt = wt.get('timeoutMs');
    if (tt && !['i32', 'u32', 'f64', 'u8', 'i16', 'u16'].includes(tt.k)) {
      api.err('type-mismatch', `${en.title}: input timeout (ms) needs a number, but the wire brings ${withArticle(typeLabel(tt))}.`,
        { nodeId: dn.id, wireId: inc.get('timeoutMs')!.id });
      ok = false;
    } else if (tt) {
      inputs[1] = { ...inputs[1], type: tt };
    }
    ok = api.checkAssign(en, inputs.slice(0, 1), inc, wt) && ok;
    api.finish(en, inputs, [...outputs, { id: 'timedOut', label: 'timed out', type: BOOL, optional: false }], inc);
    return { node: en, ok };
  },
  async run(n: ExecNode, ins: unknown[], at: ExecFrame, call: Call, rt: Runtime): Promise<unknown[]> {
    const fail = (msg: string): never => {
      throw new RunFailure(call.prog.path, at.path, n.id, `${n.title}: ${msg}`);
    };
    const id = String(ins[0] ?? '');
    const job = jobsOf(call.ctx.runId, rt.signal).jobs.get(id);
    if (!job) return fail(id ? `there is no job "${id}" in this run.` : 'the job input has no job. Wire it from Start Program.');
    const child = rt.graph.programs.get(n.subPath!);
    if (job.target !== n.subPath) {
      return fail(`the job runs ${progName(rt.graph.programs.get(job.target), job.target)}, but this node waits for ${progName(child, n.subPath!)}.`);
    }
    const outs = n.outDefaults.slice();
    const timeout = Math.trunc(Number(ins[1]));
    if (job.status === 'running') {
      const { clock, signal } = call.ctx;
      if (Number.isFinite(timeout) && timeout >= 0) {
        const ac = new AbortController();
        const s = AbortSignal.any([signal, ac.signal]);
        const timedOut = await Promise.race([job.done.then(() => false), clock.sleep(timeout, s).then(() => true, () => false)]);
        ac.abort();
        if (signal.aborted) throw signal.reason;
        if (timedOut && job.status === 'running') {
          outs[outs.length - 1] = true;
          return outs;
        }
      } else {
        // Wait for the job or an abort, and drop the abort listener either way (one per call would pile up in a loop).
        let onAbort = (): void => {};
        try {
          await Promise.race([job.done, new Promise<never>((_, reject) => {
            onAbort = () => reject(signal.reason);
            if (signal.aborted) onAbort();
            else signal.addEventListener('abort', onAbort, { once: true });
          })]);
        } finally {
          signal.removeEventListener('abort', onAbort);
        }
      }
    }
    // The job is collected: it leaves the run's table (a second wait on it reports that there is no such job).
    jobsOf(call.ctx.runId, rt.signal).jobs.delete(id);
    if (job.status === 'error') return fail(`the started program ${progName(child, n.subPath!)} failed: ${job.error}`);
    if (job.status === 'stopped') {
      outs[outs.length - 1] = false;
      return outs;
    }
    const outIds = (child?.doc.connector.outputs ?? []);
    outIds.forEach((itemId, k) => {
      outs[k] = job.panel.get(itemId);
    });
    outs[outs.length - 1] = false;
    return outs;
  },
};
