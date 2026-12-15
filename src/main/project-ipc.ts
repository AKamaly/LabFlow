// Shell integration 2 (I15): the Project tree's IPC (new, rename, remove, dependencies) and the Instruments window's
// Find and Identify, which go to the engine process (discover and io requests).
import { dirname, resolve } from 'node:path';
import { ipcMain } from 'electron';
import type { DiscoveredResource, EngineEvent, EngineRequest } from '../engine/contracts';
import { IPC, type LfResult } from '../shared/ipc';
import type { ProjectDoc } from '../shared/model/types';
import type { ShellContext } from './ipc-handlers';
import { findDependencies, newProgramInProject, removeProgramFromProject, renameProgramInProject } from './project-files';

export interface EngineLike {
  request(req: EngineRequest): void;
  on(cb: (e: EngineEvent) => void): () => void;
  /** The watchdog (EngineHost.checkResponsive). A request that timed out asks it; a stuck engine is killed. */
  checkResponsive?(timeoutMs?: number): Promise<boolean>;
}

const ok = <T>(value: T): LfResult<T> => ({ ok: true, value });
const fail = (e: unknown): LfResult<never> => ({ ok: false, error: e instanceof Error ? e.message : String(e) });

let seq = 0;

/**
 * Sends one engine request and waits for the reply with the same reqId. Rejects with `timeoutText` after
 * `timeoutMs`, so a window never waits on an engine that is restarting. A timeout also pings the engine: one that
 * does not answer is hung, and the watchdog kills and restarts it.
 */
export function askEngine<T extends EngineEvent>(engine: EngineLike, make: (reqId: string) => EngineRequest,
  match: (e: EngineEvent, reqId: string) => e is T, timeoutMs: number, timeoutText: string): Promise<T> {
  const reqId = `main-${Date.now().toString(36)}-${++seq}`;
  return new Promise<T>((resolvePromise, reject) => {
    const off = engine.on((e) => {
      if (!match(e, reqId)) return;
      clearTimeout(timer);
      off();
      resolvePromise(e);
    });
    const timer = setTimeout(() => {
      off();
      void engine.checkResponsive?.().catch(() => false);
      reject(new Error(timeoutText));
    }, timeoutMs);
    engine.request(make(reqId));
  });
}

export interface InstrumentService {
  find(): Promise<DiscoveredResource[]>;
  identify(resource: string): Promise<string>;
  /** USB DAQ devices by vendor id (USB DAQ). */
  daqDevices(): Promise<import('../io/daq/usb-daq').UsbDaqDevice[]>;
}

/** Find lists everything the engine discovers (with the simulators); Identify asks *IDN? through a fresh session. */
export function instrumentService(engine: EngineLike, opts: { findMs?: number; identifyMs?: number } = {}): InstrumentService {
  const findMs = opts.findMs ?? 8000;
  const identifyMs = opts.identifyMs ?? 2000;
  return {
    async find() {
      const e = await askEngine(engine, (reqId) => ({ t: 'discover', reqId }),
        (x, id): x is Extract<EngineEvent, { t: 'discoverResult' }> => x.t === 'discoverResult' && x.reqId === id,
        findMs, 'Finding instruments took too long. Try again.');
      return e.resources;
    },
    async identify(resource) {
      const e = await askEngine(engine, (reqId) => ({ t: 'io', reqId, resource, command: '*IDN?', read: true, timeoutMs: identifyMs }),
        (x, id): x is Extract<EngineEvent, { t: 'ioResult' }> => x.t === 'ioResult' && x.reqId === id,
        identifyMs + 1500, `${resource} did not answer within ${identifyMs / 1000} s.`);
      if (!e.ok) throw new Error(e.error ?? `${resource} did not answer.`);
      return (e.data ?? '').trim();
    },
    async daqDevices() {
      const e = await askEngine(engine, (reqId) => ({ t: 'daqDevices', reqId }),
        (x, id): x is Extract<EngineEvent, { t: 'daqDevicesResult' }> => x.t === 'daqDevicesResult' && x.reqId === id,
        findMs, 'Listing USB DAQ devices took too long.');
      return e.devices;
    },
  };
}

type Proj = { doc: ProjectDoc; path: string };

export function registerProjectIpc(shell: Pick<ShellContext, 'project' | 'setProject' | 'remapPath' | 'openPath' | 'openIds' | 'store'>,
  instruments: InstrumentService): void {
  const need = (): Proj => {
    const p = shell.project();
    if (!p) throw new Error('Open or create a project first.');
    return p;
  };
  const abs = (p: Proj, rel: string) => resolve(dirname(p.path), rel);
  const handle = <A extends unknown[], R>(channel: string, fn: (...args: A) => Promise<R>) =>
    ipcMain.handle(channel, async (_e, ...args) => {
      try {
        return ok(await fn(...(args as A)));
      } catch (e) {
        return fail(e);
      }
    });

  handle(IPC.projectNewProgram, async (name: string) => {
    const p = need();
    const r = await newProgramInProject(p, name);
    const doc = await shell.setProject(r.doc);
    await shell.openPath(r.programPath);
    return doc;
  });
  handle(IPC.projectRenameProgram, async (rel: string, name: string) => {
    const p = need();
    const oldAbs = abs(p, rel);
    const openPaths = shell.openIds().map((id) => shell.store.pathOf(id)).filter((x): x is string => !!x);
    const r = await renameProgramInProject(p, oldAbs, name, openPaths);
    shell.remapPath(oldAbs, r.newPath);
    return { doc: await shell.setProject(r.doc), oldPath: oldAbs, newPath: r.newPath };
  });
  handle(IPC.projectRemoveProgram, async (rel: string) => {
    const p = need();
    return shell.setProject(removeProgramFromProject(p, abs(p, rel)));
  });
  handle(IPC.projectDependencies, async () => {
    const p = shell.project();
    return p ? findDependencies(p) : [];
  });
  handle(IPC.instrumentsFind, () => instruments.find());
  handle(IPC.instrumentsIdentify, (resource: string) => instruments.identify(resource));
  handle(IPC.instrumentsDaqDevices, () => instruments.daqDevices());
}
