// The engine utility process entry (forked by src/main/engine-host.ts). It wires process.parentPort to the
// engine server. Events also go to every renderer MessagePort main hands over, so they skip main entirely.
import type { MessagePortMain } from 'electron';
import { createDebugController } from './debug';
import { hostDeps } from './host-deps';
import { CONNECT_PORT, type EngineEvent, type EngineRequest } from './protocol';
import { createEngineServer } from './server';

const parent = process.parentPort;

// An error nothing caught is written to stderr, which main pipes into the log (engine-process.ts), and
// the engine keeps serving. A run it broke is still ended by Stop (EngineHost restarts a run that does not stop).
const describe = (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}\n${e.stack ?? ''}` : String(e));
process.on('uncaughtException', (e) => console.error(`[engine] Uncaught exception: ${describe(e)}`));
process.on('unhandledRejection', (r) => console.error(`[engine] Unhandled promise rejection: ${describe(r)}`));
const ports: MessagePortMain[] = [];

const server = createEngineServer((e: EngineEvent) => {
  parent.postMessage(e);
  for (const p of ports) p.postMessage(e);
}, { ...hostDeps(), createDebug: createDebugController });

parent.on('message', (m) => {
  const data = m.data as EngineRequest | { t: typeof CONNECT_PORT };
  if (data?.t === CONNECT_PORT) {
    const port = m.ports[0];
    if (!port) return;
    ports.push(port);
    port.on('close', () => ports.splice(ports.indexOf(port), 1));
    port.start();
    return;
  }
  server.handle(data as EngineRequest);
});
