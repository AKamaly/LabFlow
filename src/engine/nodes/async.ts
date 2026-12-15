// Async calls: start a program without waiting for it, wait for its outputs later, or stop it.
// prog.start and prog.wait take their ports from the target program's connector, so the compiler builds them
// (src/engine/structures/async-call.ts); they are registered here too so palettes, Quick Add and the node
// reference list them. prog.stopJob is an ordinary node. Jobs live per run and end when the run ends.
import type { DataType } from '../../shared/types/datatype';
import { runSignalOf, type NodeDef, type NodeRegistry } from '../registry';

export const JOB: DataType = { k: 'job' };

export interface Job {
  id: string;
  /** Absolute path of the program the job runs. */
  target: string;
  status: 'running' | 'ok' | 'stopped' | 'error';
  error?: string;
  /** The job's panel: its indicator values once it is done. */
  panel: Map<string, unknown>;
  done: Promise<void>;
  stop(): void;
}

interface RunJobs { seq: number; jobs: Map<string, Job> }
const runs = new Map<string, RunJobs>();

/** The job table of a run. It is dropped when `runSignal` aborts, which the scheduler does at every run end. */
export function jobsOf(runId: string, runSignal?: AbortSignal): RunJobs {
  let r = runs.get(runId);
  if (!r) {
    r = { seq: 0, jobs: new Map() };
    runs.set(runId, r);
    if (runSignal) {
      if (runSignal.aborted) queueMicrotask(() => runs.delete(runId));
      else runSignal.addEventListener('abort', () => runs.delete(runId), { once: true });
    }
  }
  return r;
}

/** Number of runs with a job table (for tests). */
export function jobTables(): number {
  return runs.size;
}

const startDef: NodeDef = {
  kind: 'prog.start', title: 'Start Program', category: 'Program',
  aliases: ['async call', 'start asynchronous', 'run in background', 'fire and forget', 'spawn', 'worker'], glyph: '▶…',
  inputs: [], outputs: [{ id: 'job', label: 'job', type: JOB }],
  effects: 'io',
  doc: 'Starts the program set on the node and returns at once with a job, while the program keeps running alongside '
    + 'the caller. Its inputs are the started program\'s connector inputs. Wire the job to Wait for Job to collect the '
    + 'program\'s outputs, or to Stop Job to end it early. Every job still running stops when the run ends.',
  evaluate: () => {
    throw new Error('Start Program is built by the compiler.');
  },
};

const waitDef: NodeDef = {
  kind: 'prog.wait', title: 'Wait for Job', category: 'Program',
  aliases: ['wait on asynchronous call', 'join', 'await', 'collect results'], glyph: '…■',
  inputs: [{ id: 'job', label: 'job', type: JOB }, { id: 'timeoutMs', label: 'timeout (ms)', type: { k: 'i32' }, default: -1 }],
  outputs: [{ id: 'timedOut', label: 'timed out', type: { k: 'bool' } }],
  effects: 'io',
  doc: 'Waits for a job made by Start Program to finish and gives the started program\'s connector outputs. Set the same '
    + 'program on both nodes. With a timeout (in ms; -1 waits forever) it gives up when the time passes, sets timed out '
    + 'and leaves the job running. A job that was stopped gives default outputs; a job that failed fails this node with '
    + 'its message.',
  evaluate: () => {
    throw new Error('Wait for Job is built by the compiler.');
  },
};

const stopJobDef: NodeDef = {
  kind: 'prog.stopJob', title: 'Stop Job', category: 'Program',
  aliases: ['abort job', 'cancel job', 'kill job', 'stop asynchronous call'], glyph: '■…',
  inputs: [{ id: 'job', label: 'job', type: JOB }],
  outputs: [{ id: 'stopped', label: 'was running', type: { k: 'bool' } }],
  effects: 'io',
  doc: 'Stops one job made by Start Program, the way Abort stops a run, and leaves the caller and every other job '
    + 'running. Was running is false when the job had already finished. Wait for Job on a stopped job gives default outputs.',
  evaluate: (i, ctx) => {
    const id = String(i.job ?? '');
    const job = jobsOf(ctx.runId, runSignalOf(ctx)).jobs.get(id);
    if (!job) throw new Error(id ? `There is no job "${id}" in this run.` : 'Stop Job needs a job from Start Program.');
    const running = job.status === 'running';
    job.stop();
    return { stopped: running };
  },
};

export function registerAsync(reg: NodeRegistry): void {
  reg.register(startDef);
  reg.register(waitDef);
  reg.register(stopJobDef);
}
