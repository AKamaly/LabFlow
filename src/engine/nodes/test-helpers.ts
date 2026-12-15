// Test helper: runs a node's evaluate through the registry with a minimal NodeContext.
import { FakeClock, NodeRegistry, parseConfig, type NodeContext } from '../registry';
import { registerAll } from './index';
import { runRandom } from './numeric';

let shared: NodeRegistry | undefined;
export function testRegistry(): NodeRegistry {
  if (!shared) {
    shared = new NodeRegistry();
    registerAll(shared);
  }
  return shared;
}

export function makeCtx(over: Partial<NodeContext> = {}): NodeContext {
  const clock = over.clock ?? new FakeClock(0);
  return {
    signal: new AbortController().signal,
    clock,
    sessions: {} as NodeContext['sessions'],
    ui: {} as NodeContext['ui'],
    log: () => {},
    runId: 'test-run',
    programDir: '/tmp',
    runStartMs: 0,
    state: {},
    random: () => runRandom(over.runId ?? 'test-run'),
    ...over,
  };
}

/** Runs a node synchronously. Throws if the node is async (use runAsync). */
export function run(kind: string, inputs: Record<string, unknown>, config: Record<string, unknown> = {}, ctx: Partial<NodeContext> = {}): Record<string, any> {
  const def = testRegistry().get(kind);
  if (!def) throw new Error(`No node kind ${kind}`);
  const parsed = parseConfig(def, config);
  if (!parsed.ok) throw new Error(parsed.error);
  const out = def.evaluate(inputs, makeCtx(ctx), parsed.config);
  if (out instanceof Promise) throw new Error(`${kind} is async; use runAsync`);
  return out;
}

export async function runAsync(kind: string, inputs: Record<string, unknown>, config: Record<string, unknown> = {}, ctx: Partial<NodeContext> = {}): Promise<Record<string, any>> {
  const def = testRegistry().get(kind);
  if (!def) throw new Error(`No node kind ${kind}`);
  const parsed = parseConfig(def, config);
  if (!parsed.ok) throw new Error(parsed.error);
  return def.evaluate(inputs, makeCtx(ctx), parsed.config);
}
