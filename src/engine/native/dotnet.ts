// .NET for the dotnet.* nodes, behind an adapter so the nodes never care which bridge is underneath.
// - macOS and Linux: node-api-dotnet, loaded inside the native host process, when a .NET 8 or newer runtime is installed.
// - Windows: electron-edge-js, which this build does not include yet, so the nodes say so.
// Without a runtime every call fails with one plain message.
import { existsSync, readdirSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { delimiter, dirname, join } from 'node:path';
import { moduleDir, NativeHost } from './client';
import type { DotnetOp, DotnetResult, DotnetTarget } from './protocol';

export type DotnetStatus = { ok: true; library: string; runtime: string } | { ok: false; message: string };

export interface DotnetAdapter {
  status(): DotnetStatus;
  create(t: DotnetTarget & { args: unknown[] }, signal?: AbortSignal): Promise<DotnetResult>;
  call(t: DotnetTarget & { method: string; args: unknown[] }, signal?: AbortSignal): Promise<DotnetResult>;
  get(t: DotnetTarget & { name: string }, signal?: AbortSignal): Promise<DotnetResult>;
  set(t: DotnetTarget & { name: string; value: unknown }, signal?: AbortSignal): Promise<void>;
}

export const NO_DOTNET_MAC = 'The .NET 8 runtime is not installed on this Mac, so .NET nodes cannot run. Install .NET 8 or newer, then run again.';
export const NO_DOTNET_WINDOWS = '.NET nodes on Windows need electron-edge-js, which this build of LabFlow does not include.';
export const NO_BRIDGE = 'The node-api-dotnet library is missing from this build, so .NET nodes cannot run.';

/** node-api-dotnet ships builds for these .NET majors. */
const SUPPORTED_MAJORS = [8, 9, 10];

export interface DotnetRuntime { root: string; version: string; major: number }

/** Finds the newest installed .NET runtime of major 8 or later. GUI apps get a short PATH, so common roots are checked too. */
export function findDotnetRuntime(env: NodeJS.ProcessEnv = process.env): DotnetRuntime | null {
  const roots = new Set<string>();
  if (env.DOTNET_ROOT) roots.add(env.DOTNET_ROOT);
  for (const dir of (env.PATH ?? '').split(delimiter)) {
    const exe = join(dir, process.platform === 'win32' ? 'dotnet.exe' : 'dotnet');
    if (!dir || !existsSync(exe)) continue;
    try {
      const real = dirname(realpathSync(exe));
      roots.add(real);
      roots.add(join(real, '..', 'libexec'));   // Homebrew keeps the runtime beside bin/
    } catch {
      /* unreadable link */
    }
  }
  for (const r of ['/usr/local/share/dotnet', '/opt/homebrew/opt/dotnet/libexec', '/usr/local/opt/dotnet/libexec', '/usr/share/dotnet', '/usr/lib/dotnet']) roots.add(r);
  let best: DotnetRuntime | null = null;
  for (const root of roots) {
    const shared = join(root, 'shared', 'Microsoft.NETCore.App');
    let versions: string[];
    try {
      versions = readdirSync(shared);
    } catch {
      continue;
    }
    for (const version of versions) {
      const major = Number.parseInt(version, 10);
      if (!(major >= 8)) continue;
      if (!best || compareVersions(version, best.version) > 0) best = { root, version, major };
    }
  }
  return best;
}

function compareVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  const pb = b.split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
}

export function bridgeInstalled(): boolean {
  try {
    createRequire(join(moduleDir, 'noop.js')).resolve('node-api-dotnet');
    return true;
  } catch {
    return false;
  }
}

/** Every call fails with the same message. */
export class UnavailableDotnet implements DotnetAdapter {
  constructor(private readonly message: string) {}
  status(): DotnetStatus {
    return { ok: false, message: this.message };
  }
  private fail(): Promise<never> {
    return Promise.reject(new Error(this.message));
  }
  create() {
    return this.fail();
  }
  call() {
    return this.fail();
  }
  get() {
    return this.fail();
  }
  set() {
    return this.fail();
  }
}

/** node-api-dotnet inside its own host process, so a .NET crash cannot take the engine down. */
export class HostDotnet implements DotnetAdapter {
  private started: Promise<unknown> | undefined;
  private startedPid: number | undefined;
  readonly host: NativeHost;

  constructor(private readonly runtime: DotnetRuntime, host?: NativeHost) {
    this.host = host ?? new NativeHost();
  }

  get tfm(): string {
    const major = Math.min(this.runtime.major, Math.max(...SUPPORTED_MAJORS));
    return `net${SUPPORTED_MAJORS.includes(major) ? major : 8}.0`;
  }

  status(): DotnetStatus {
    return { ok: true, library: 'node-api-dotnet', runtime: `.NET ${this.runtime.version}` };
  }

  private async send(call: DotnetOp, what: string, signal?: AbortSignal): Promise<DotnetResult> {
    // A restarted host has lost the runtime, so start it again when the pid changes.
    if (!this.started || this.host.pid !== this.startedPid) {
      const init: DotnetOp = { op: 'init', tfm: this.tfm, root: this.runtime.root, rollForward: this.runtime.major > Math.max(...SUPPORTED_MAJORS) };
      this.started = this.host.request({ t: 'dotnet', call: init }, { signal, crashMessage: 'The .NET runtime crashed while starting.' });
      try {
        await this.started;
      } catch (e) {
        this.started = undefined;
        throw e;
      }
      this.startedPid = this.host.pid;
    }
    return (await this.host.request({ t: 'dotnet', call }, { signal, crashMessage: `The .NET runtime crashed in ${what}.` })) as DotnetResult;
  }

  create(t: DotnetTarget & { args: unknown[] }, signal?: AbortSignal) {
    return this.send({ op: 'new', ...t }, `new ${t.type}`, signal);
  }
  call(t: DotnetTarget & { method: string; args: unknown[] }, signal?: AbortSignal) {
    return this.send({ op: 'call', ...t }, `${t.type ?? 'object'}.${t.method}`, signal);
  }
  get(t: DotnetTarget & { name: string }, signal?: AbortSignal) {
    return this.send({ op: 'get', ...t }, `${t.type ?? 'object'}.${t.name}`, signal);
  }
  async set(t: DotnetTarget & { name: string; value: unknown }, signal?: AbortSignal) {
    await this.send({ op: 'set', ...t }, `${t.type ?? 'object'}.${t.name}`, signal);
  }
}

/** Picks the adapter for this machine. */
export function detectDotnet(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): DotnetAdapter {
  if (platform === 'win32') return new UnavailableDotnet(NO_DOTNET_WINDOWS);
  const runtime = findDotnetRuntime(env);
  if (!runtime) return new UnavailableDotnet(NO_DOTNET_MAC);
  if (!bridgeInstalled()) return new UnavailableDotnet(NO_BRIDGE);
  return new HostDotnet(runtime);
}

let adapter: DotnetAdapter | undefined;
/** The adapter the dotnet.* nodes use; found on first use. */
export function dotnetAdapter(): DotnetAdapter {
  return (adapter ??= detectDotnet());
}
/** Tests swap in a fake; pass undefined to detect again. */
export function setDotnetAdapter(a: DotnetAdapter | undefined): void {
  adapter = a;
}
