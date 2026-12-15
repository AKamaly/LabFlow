// The native host: a separate process that loads user libraries with koffi (and .NET with node-api-dotnet)
// and calls into them for the engine. A library that crashes takes down only this process; the engine sees
// the exit and fails the node with a plain message.
//
// Runs on its own: Node strips the types (tests and dev) or electron-vite bundles it to out/main/native-host.js.
// Only `import type` may pull from other source files.
import { createRequire } from 'node:module';
import type { DotnetOp, DotnetResult, FfiCallRequest, FfiCallResult, FfiLibSpec, FfiMemRequest, FfiMemType, HostRequest, HostResponse, NativeArgSpec,
  NativeCallResult, NativeSignature } from './protocol';

const requireHere = createRequire(import.meta.url);

type KoffiModule = typeof import('koffi');
type KoffiLib = ReturnType<KoffiModule['load']>;
type NativeFn = (...args: unknown[]) => unknown;

let koffiMod: KoffiModule | undefined;
const koffi = (): KoffiModule => (koffiMod ??= requireHere('koffi') as KoffiModule);

const libs = new Map<string, KoffiLib>();
const fns = new Map<string, NativeFn>();

/** Plain names for the C library, so programs do not need a platform path. */
export function resolveLibName(lib: string): string {
  if (lib === 'c' || lib === 'libc') {
    if (process.platform === 'darwin') return '/usr/lib/libSystem.B.dylib';
    if (process.platform === 'win32') return 'msvcrt.dll';
    return 'libc.so.6';
  }
  return lib;
}

const BASE: Record<string, string> = { i32: 'int32_t', u32: 'uint32_t', i64: 'int64_t', f64: 'double', f32: 'float', ptr: 'void *', cstr: 'const char *' };

function argType(a: NativeArgSpec): unknown {
  const k = koffi();
  if (a.type === 'buffer') return 'uint8_t *';
  if (a.dir === 'in') return BASE[a.type];
  const p = k.pointer(BASE[a.type]);
  return a.dir === 'out' ? k.out(p) : k.inout(p);
}

function loadLib(name: string): KoffiLib {
  const path = resolveLibName(name);
  let lib = libs.get(path);
  if (!lib) {
    try {
      lib = koffi().load(path);
    } catch (e) {
      throw new Error(`Could not load the library ${name}: ${(e as Error).message}`);
    }
    libs.set(path, lib);
  }
  return lib;
}

function getFn(sig: NativeSignature): NativeFn {
  const key = JSON.stringify([sig.lib, sig.symbol, sig.ret, sig.callConv, sig.args.map((a) => [a.type, a.dir])]);
  const hit = fns.get(key);
  if (hit) return hit;
  const lib = loadLib(sig.lib);
  const ret = sig.ret === 'void' ? 'void' : BASE[sig.ret];
  const params = sig.args.map(argType);
  let fn: NativeFn;
  try {
    fn = (sig.callConv === 'cdecl'
      ? lib.func(sig.symbol, ret, params as never)
      : lib.func(`__${sig.callConv}`, sig.symbol, ret, params as never)) as unknown as NativeFn;
  } catch (e) {
    throw new Error(`The library ${sig.lib} has no usable function ${sig.symbol}: ${(e as Error).message}`);
  }
  fns.set(key, fn);
  return fn;
}

/**
 * Numbers stay numbers; a 64-bit result or pointer comes back as a BigInt and is turned into a number.
 * NaN and the infinities do not survive JSON, so they go as { $num } (client.ts decodes them).
 */
const toNumber = (v: unknown): unknown => {
  const n = typeof v === 'bigint' ? Number(v) : v;
  return typeof n === 'number' && !Number.isFinite(n) ? { $num: String(n) } : n;
};

function inValue(a: NativeArgSpec, v: unknown): unknown {
  switch (a.type) {
    case 'cstr':
      return v === null || v === undefined ? null : String(v);
    case 'ptr': {
      const n = Number(v ?? 0);
      return n === 0 ? null : BigInt(Math.trunc(n));
    }
    case 'i64':
      return BigInt(Math.trunc(Number(v ?? 0)));
    default:
      return Number(v ?? 0);
  }
}

function callNative(sig: NativeSignature, values: unknown[]): NativeCallResult {
  const fn = getFn(sig);
  const holders: unknown[] = sig.args.map((a, i) => {
    if (a.type === 'buffer') {
      const bytes = a.dir === 'out' ? [] : ((values[i] as number[] | undefined) ?? []);
      const buf = Buffer.alloc(Math.max(bytes.length, a.size ?? 0));
      for (let j = 0; j < bytes.length; j++) buf[j] = Number(bytes[j]) & 0xff;
      return buf;
    }
    if (a.dir === 'in') return inValue(a, values[i]);
    return [a.dir === 'out' ? (a.type === 'i64' ? 0n : 0) : inValue(a, values[i])];
  });
  const ret = fn(...holders);
  const outs: Record<string, unknown> = {};
  sig.args.forEach((a, i) => {
    if (a.dir === 'in') return;
    const h = holders[i];
    outs[a.name] = a.type === 'buffer' ? [...(h as Buffer)] : toNumber((h as unknown[])[0]);
  });
  let r: unknown = toNumber(ret);
  if (sig.ret === 'cstr') r = ret ?? '';
  if (sig.ret === 'void') r = undefined;
  return { ret: r, outs };
}

// ---- .NET ----------------------------------------------------------------

type DotnetModule = Record<string, unknown> & { load(assemblyNameOrPath: string): void };
let dotnet: DotnetModule | undefined;
const objects = new Map<string, unknown>();
let nextObject = 0;
const loadedAssemblies = new Set<string>();

function dotnetInit(op: Extract<DotnetOp, { op: 'init' }>): string {
  if (!dotnet) {
    if (op.root) process.env.DOTNET_ROOT = op.root;
    if (op.rollForward) process.env.DOTNET_ROLL_FORWARD = 'Major';
    dotnet = requireHere(`node-api-dotnet/${op.tfm}`) as DotnetModule;
  }
  return op.tfm;
}

function needDotnet(): DotnetModule {
  if (!dotnet) throw new Error('The .NET runtime is not started in the native host.');
  return dotnet;
}

function typeObject(assembly: string | undefined, typeName: string | undefined): Record<string, unknown> {
  const d = needDotnet();
  if (!typeName) throw new Error('A .NET type name is needed.');
  if (assembly && !loadedAssemblies.has(assembly)) {
    d.load(assembly);
    loadedAssemblies.add(assembly);
  }
  let cur: unknown = d;
  for (const part of typeName.split('.')) {
    cur = cur && (typeof cur === 'object' || typeof cur === 'function') ? (cur as Record<string, unknown>)[part] : undefined;
    if (cur === undefined) throw new Error(`The .NET type ${typeName} was not found${assembly ? ` in ${assembly}` : ''}.`);
  }
  return cur as Record<string, unknown>;
}

function target(t: { handle?: string; assembly?: string; type?: string }): Record<string, unknown> {
  if (t.handle) {
    const o = objects.get(t.handle);
    if (o === undefined) throw new Error('This .NET object is gone. The native host was restarted, so make the object again.');
    return o as Record<string, unknown>;
  }
  return typeObject(t.assembly, t.type);
}

const argIn = (v: unknown): unknown =>
  typeof v === 'string' && objects.has(v) ? objects.get(v) : v;

function result(v: unknown): DotnetResult {
  if (typeof v === 'number' || typeof v === 'bigint') return { kind: 'value', value: toNumber(v) };
  if (v === null || v === undefined || typeof v === 'string' || typeof v === 'boolean') return { kind: 'value', value: v ?? null };
  const handle = `dotnet:${process.pid}:${++nextObject}`;
  objects.set(handle, v);
  const ctor = (v as { constructor?: { name?: string } }).constructor;
  return { kind: 'object', handle, typeName: ctor?.name ?? 'object' };
}

function dotnetCall(op: DotnetOp): unknown {
  switch (op.op) {
    case 'init':
      return dotnetInit(op);
    case 'new': {
      const Ctor = typeObject(op.assembly, op.type) as unknown as new (...a: unknown[]) => unknown;
      if (typeof Ctor !== 'function') throw new Error(`${op.type} cannot be constructed.`);
      return result(new Ctor(...op.args.map(argIn)));
    }
    case 'call': {
      const t = target(op);
      const m = t[op.method];
      if (typeof m !== 'function') throw new Error(`${op.type ?? 'The object'} has no method ${op.method}.`);
      return result((m as (...a: unknown[]) => unknown).apply(t, op.args.map(argIn)));
    }
    case 'get': {
      const t = target(op);
      if (!(op.name in t)) throw new Error(`${op.type ?? 'The object'} has no property ${op.name}.`);
      return result(t[op.name]);
    }
    case 'set': {
      const t = target(op);
      t[op.name] = argIn(op.value);
      return { kind: 'value', value: null } satisfies DotnetResult;
    }
    case 'release':
      objects.delete(op.handle);
      return { kind: 'value', value: null } satisfies DotnetResult;
  }
}

// ---- library bindings (src/io/ffi.ts) ------------------------------------
// A driver declares C prototypes; arrays and out values travel through memory the host allocates.

const ffiFns = new Map<string, NativeFn>();
const ffiStructs = new Map<string, { def: string; type: unknown }>();
const kept = new Map<string, { buf: Buffer; type: FfiMemType }>();
let keptBytes = 0;
const MAX_KEPT_BYTES = 512 * 1024 * 1024;
const MAX_MEM_ELEMENTS = 64 * 1024 * 1024;
const MEM_SIZE: Record<string, number> = { f64: 8, i32: 4, u32: 4, i64: 8, u64: 8, u8: 1, char: 1 };

function structType(name: string, lib?: FfiLibSpec): unknown {
  const hit = ffiStructs.get(name);
  const def = lib?.structs?.[name];
  if (hit) {
    if (def && JSON.stringify(def) !== hit.def) throw new Error(`The struct ${name} was declared before with other fields.`);
    return hit.type;
  }
  if (!def) throw new Error(`The struct ${name} is not declared.`);
  const type = koffi().struct(name, def as never);
  ffiStructs.set(name, { def: JSON.stringify(def), type });
  return type;
}

function memSize(t: FfiMemType): number {
  return typeof t === 'string' ? MEM_SIZE[t] : koffi().sizeof(structType(t.struct) as never);
}

/** Decoded values must survive JSON: BigInts become numbers, typed arrays become lists, NaN goes as { $num }. */
function plain(v: unknown): unknown {
  if (typeof v === 'bigint' || typeof v === 'number') return toNumber(v);
  if (ArrayBuffer.isView(v)) return Array.from(v as unknown as ArrayLike<number>, (x) => plain(x));
  if (Array.isArray(v)) return v.map(plain);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return v;
}

function readMem(buf: Buffer, t: FfiMemType, offset: number, count: number): unknown {
  const size = memSize(t);
  if (!Number.isInteger(offset) || !Number.isInteger(count) || offset < 0 || count < 0 || (offset + count) * size > buf.length) {
    throw new Error('A memory read went past the end of its block.');
  }
  if (t === 'char') {
    const bytes = buf.subarray(offset, offset + count);
    const nul = bytes.indexOf(0);
    return bytes.subarray(0, nul < 0 ? bytes.length : nul).toString('utf8');
  }
  const out: unknown[] = new Array(count);
  for (let i = 0; i < count; i++) {
    const at = (offset + i) * size;
    switch (t) {
      case 'f64': out[i] = toNumber(buf.readDoubleLE(at)); break;
      case 'i32': out[i] = buf.readInt32LE(at); break;
      case 'u32': out[i] = buf.readUInt32LE(at); break;
      case 'i64': out[i] = toNumber(buf.readBigInt64LE(at)); break;
      case 'u64': out[i] = toNumber(buf.readBigUInt64LE(at)); break;
      case 'u8': out[i] = buf[at]; break;
      default: out[i] = plain(koffi().decode(buf, at, structType(t.struct) as never));
    }
  }
  return out;
}

function writeMem(buf: Buffer, t: FfiMemType, init: unknown[] | string): void {
  if (typeof init === 'string') {
    if (t !== 'char' && t !== 'u8') throw new Error('Text can only fill char memory.');
    buf.write(init.slice(0, buf.length - 1), 'utf8');
    return;
  }
  const size = memSize(t);
  init.slice(0, Math.floor(buf.length / size)).forEach((v, i) => {
    const at = i * size;
    switch (t) {
      case 'f64': buf.writeDoubleLE(Number(v), at); break;
      case 'i32': buf.writeInt32LE(Number(v) | 0, at); break;
      case 'u32': buf.writeUInt32LE(Number(v) >>> 0, at); break;
      case 'i64': buf.writeBigInt64LE(BigInt(Math.trunc(Number(v))), at); break;
      case 'u64': buf.writeBigUInt64LE(BigInt(Math.trunc(Number(v))), at); break;
      case 'u8': case 'char': buf[at] = Number(v) & 0xff; break;
      default: koffi().encode(buf, at, structType(t.struct) as never, v);
    }
  });
}

function freeKept(key: string): void {
  const k = kept.get(key);
  if (!k) return;
  keptBytes -= k.buf.length;
  kept.delete(key);
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

function ffiCall(req: FfiCallRequest): FfiCallResult {
  for (const name of Object.keys(req.lib.structs ?? {})) structType(name, req.lib);
  const key = `${req.lib.path}\0${req.proto}`;
  let fn = ffiFns.get(key);
  if (!fn) {
    const lib = loadLib(req.lib.path);
    try {
      fn = lib.func(req.proto) as unknown as NativeFn;
    } catch (e) {
      throw new Error(`The library ${req.lib.path} has no usable function for "${req.proto}": ${(e as Error).message}`);
    }
    ffiFns.set(key, fn);
  }
  const fresh: (Buffer | undefined)[] = [];
  const values = req.args.map((a, i) => {
    if (!isObject(a)) return a;
    const o = a as { $kept?: unknown; $mem?: FfiMemType; n?: unknown; init?: unknown[] | string; keep?: unknown };
    if (typeof o.$kept === 'string') {
      const k = kept.get(o.$kept);
      if (!k) throw new Error('That memory block is gone. The native host was restarted, so start again.');
      return k.buf;
    }
    if (o.$mem !== undefined) {
      const t = o.$mem;
      const n = Number(o.n);
      if (!Number.isInteger(n) || n < 1 || n > MAX_MEM_ELEMENTS) throw new Error(`A memory block needs 1 to ${MAX_MEM_ELEMENTS} elements.`);
      const buf = Buffer.alloc(n * memSize(t));
      if (o.init !== undefined) writeMem(buf, t, o.init as unknown[] | string);
      if (typeof o.keep === 'string') {
        freeKept(o.keep);
        if (keptBytes + buf.length > MAX_KEPT_BYTES) throw new Error('Kept memory is over 512 MB. Stop a scan before starting another.');
        kept.set(o.keep, { buf, type: t });
        keptBytes += buf.length;
      } else fresh[i] = buf;
      return buf;
    }
    return a;
  });
  const ret = fn(...values);
  const outs = req.args.map((a, i) => {
    const buf = fresh[i];
    if (!buf) return null;
    const m = a as { $mem: FfiMemType; n: number };
    return readMem(buf, m.$mem, 0, m.$mem === 'char' ? buf.length : m.n);
  });
  return { ret: typeof ret === 'string' || ret === null || ret === undefined ? ret ?? null : plain(ret), outs };
}

function ffiMem(req: FfiMemRequest): unknown {
  if (req.op === 'free') {
    freeKept(req.key);
    return null;
  }
  const k = kept.get(req.key);
  if (!k) throw new Error('That memory block is gone. The native host was restarted, so start again.');
  return readMem(k.buf, req.type, req.offset, req.count);
}

// ---- message loop --------------------------------------------------------

function handle(req: HostRequest): HostResponse {
  try {
    if (req.t === 'native') return { id: req.id, ok: true, value: callNative(req.sig, req.values) };
    if (req.t === 'dotnet') return { id: req.id, ok: true, value: dotnetCall(req.call) };
    if (req.t === 'ffi') return { id: req.id, ok: true, value: ffiCall(req) };
    if (req.t === 'ffiMem') return { id: req.id, ok: true, value: ffiMem(req) };
    return { id: req.id, ok: true, value: process.pid };
  } catch (e) {
    const msg = e instanceof Error ? e.message.split('\n')[0] : String(e);
    return { id: req.id, ok: false, error: msg };
  }
}

if (typeof process.send === 'function') {
  process.on('message', (m) => {
    process.send!(handle(m as HostRequest));
  });
  // The engine went away: nothing left to serve.
  process.on('disconnect', () => process.exit(0));
}
