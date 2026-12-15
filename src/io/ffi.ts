// Vendor library bindings for the DAQ packs. A driver calls C functions by prototype text through an
// FfiBinding. The real binding sends each call to the native host process (src/engine/native), where koffi loads
// the library, so a library that crashes takes down only that process. Tests inject a fake binding.
//
// Nothing here downloads or installs anything. A vendor library is used only when it is already on this Mac.
import { existsSync } from 'node:fs';
import { NativeHost, nativeHost } from '../engine/native/client';
import type { FfiArg, FfiCallResult, FfiLibSpec, FfiMemType } from '../engine/native/protocol';

export type { FfiArg, FfiCallResult, FfiLibSpec, FfiMemType } from '../engine/native/protocol';

/** How a driver reaches a vendor library. Injectable: tests pass a fake that implements the same calls. */
export interface FfiBinding {
  /** Calls one function. `label` names the call in the crash message (for example "LJM_eStreamRead"). */
  call(lib: FfiLibSpec, proto: string, args: FfiArg[], opts?: { signal?: AbortSignal; label?: string }): Promise<FfiCallResult>;
  /** Reads `count` elements from memory kept by an earlier call (`$mem` with `keep`). */
  readKept(key: string, type: Exclude<FfiMemType, { struct: string }>, offset: number, count: number, signal?: AbortSignal): Promise<unknown[]>;
  /** Frees kept memory. Never throws. */
  freeKept(key: string): Promise<void>;
  /**
   * Which process holds the library state. Device handles are only valid in the process that opened them, so a
   * driver compares this before each call. Undefined while no process runs.
   */
  generation(): number | undefined;
}

/** The real binding: calls go to the native host process. */
export class HostFfi implements FfiBinding {
  constructor(private readonly host: NativeHost = nativeHost(), private readonly libraryName = 'The library') {}

  private crash(label?: string): string {
    return `${this.libraryName} crashed${label ? ` in ${label}` : ''}. Any open device was closed; open it again.`;
  }

  async call(lib: FfiLibSpec, proto: string, args: FfiArg[], opts: { signal?: AbortSignal; label?: string } = {}): Promise<FfiCallResult> {
    return (await this.host.request({ t: 'ffi', lib, proto, args },
      { signal: opts.signal, crashMessage: this.crash(opts.label ?? protoName(proto)) })) as FfiCallResult;
  }

  async readKept(key: string, type: Exclude<FfiMemType, { struct: string }>, offset: number, count: number, signal?: AbortSignal): Promise<unknown[]> {
    return (await this.host.request({ t: 'ffiMem', op: 'read', key, type, offset, count }, { signal, crashMessage: this.crash() })) as unknown[];
  }

  async freeKept(key: string): Promise<void> {
    if (this.host.pid === undefined) return;
    await this.host.request({ t: 'ffiMem', op: 'free', key }, { crashMessage: this.crash() }).catch(() => {});
  }

  generation(): number | undefined {
    return this.host.pid;
  }
}

let bindingFactory: ((libraryName: string) => FfiBinding) | undefined;
let probe: ((path: string) => boolean) | undefined;

/**
 * Test hook: replaces the binding drivers get from defaultBinding() and the file check findLibrary() uses.
 * Pass null to go back to the native host and the real file system.
 */
export function useFfi(o: { binding?: (libraryName: string) => FfiBinding; exists?: (path: string) => boolean } | null): void {
  bindingFactory = o?.binding;
  probe = o?.exists;
}

/** The binding a driver uses: the native host, unless a test replaced it with useFfi(). */
export function defaultBinding(libraryName: string): FfiBinding {
  return bindingFactory?.(libraryName) ?? new HostFfi(undefined, libraryName);
}

/** The function name in a C prototype: 'int LJM_Open(int, ...)' gives 'LJM_Open'. */
export function protoName(proto: string): string {
  return /([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(proto)?.[1] ?? proto;
}

/** A vendor library LabFlow looks for, and what to tell the user when it is not there. */
export interface VendorLibrary {
  /** Short name for messages, for example "LabJack LJM". */
  name: string;
  /** Absolute paths to try, in order, per platform. */
  candidates: Partial<Record<NodeJS.Platform, string[]>>;
  /** Environment variable that names the library file, checked first (for a non-standard install). */
  envVar: string;
  /** Who to get it from, for the "not installed" message. */
  installFrom: string;
}

/** The exact message for a library that is not on this Mac. */
export function notInstalledMessage(lib: VendorLibrary): string {
  return `${lib.name} is not installed. Install it from ${lib.installFrom}, then restart LabFlow.`;
}

/** Thrown when the vendor library file is not found. Nodes turn it into their "not installed" error. */
export class LibraryMissingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LibraryMissingError';
  }
}

export interface FindLibraryOptions {
  /** A path the user typed in the node's config. Wins over everything else. */
  override?: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  exists?: (path: string) => boolean;
}

/**
 * The library file to load, or a LibraryMissingError. Only absolute paths that exist count, so a missing library
 * is reported before the native host starts, with the vendor's install page in the message.
 */
export function findLibrary(lib: VendorLibrary, opts: FindLibraryOptions = {}): string {
  const exists = opts.exists ?? probe ?? existsSync;
  const env = opts.env ?? process.env;
  const override = opts.override?.trim();
  if (override) {
    if (!exists(override)) throw new LibraryMissingError(`The ${lib.name} library file ${override} was not found.`);
    return override;
  }
  const fromEnv = env[lib.envVar]?.trim();
  if (fromEnv && exists(fromEnv)) return fromEnv;
  for (const p of lib.candidates[opts.platform ?? process.platform] ?? []) if (exists(p)) return p;
  throw new LibraryMissingError(notInstalledMessage(lib));
}
