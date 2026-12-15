// Messages between the engine and the native host process (host.mts). JSON over the child IPC channel.
// Types only: host.mts imports these with `import type`, so it stays runnable on its own.

export type NativeArgType = 'i32' | 'u32' | 'i64' | 'f64' | 'f32' | 'cstr' | 'buffer' | 'ptr';
export type NativeRetType = Exclude<NativeArgType, 'buffer'> | 'void';
export type NativeDir = 'in' | 'out' | 'inout';
export type CallConv = 'cdecl' | 'stdcall' | 'fastcall' | 'thiscall';

/** size: bytes for a buffer argument (required for an out buffer). */
export interface NativeArgSpec { name: string; type: NativeArgType; dir: NativeDir; size?: number }
export interface NativeSignature { lib: string; symbol: string; ret: NativeRetType; args: NativeArgSpec[]; callConv: CallConv }

/** values[i] is the input for args[i] (ignored for out args). Numbers for scalars and pointers, text for cstr, byte lists for buffers. */
export interface NativeCallRequest { t: 'native'; sig: NativeSignature; values: unknown[] }
/** outs holds out and inout args by name. */
export interface NativeCallResult { ret: unknown; outs: Record<string, unknown> }

/** Where a .NET member lives: an object handle, or a type (for constructors and static members). */
export interface DotnetTarget { handle?: string; assembly?: string; type?: string }
export type DotnetOp =
  | { op: 'init'; tfm: string; root: string; rollForward: boolean }
  | ({ op: 'new'; args: unknown[] } & DotnetTarget)
  | ({ op: 'call'; method: string; args: unknown[] } & DotnetTarget)
  | ({ op: 'get'; name: string } & DotnetTarget)
  | ({ op: 'set'; name: string; value: unknown } & DotnetTarget)
  | { op: 'release'; handle: string };
export interface DotnetRequest { t: 'dotnet'; call: DotnetOp }
/** A .NET result: a plain value, or a handle to an object that stays in the host. */
export type DotnetResult = { kind: 'value'; value: unknown } | { kind: 'object'; handle: string; typeName: string };


// ---- Library bindings (src/io/ffi.ts) ---------------------------------------------------------
// A vendor library called by C prototype text, for drivers that need arrays, strings, structs by value
// and memory that stays put between calls (a DAQ scan buffer the library fills in the background).

/** Element types for memory the host allocates. A struct type must be declared in FfiLibSpec.structs. */
export type FfiMemType = 'f64' | 'i32' | 'u32' | 'i64' | 'u64' | 'u8' | 'char' | { struct: string };

/**
 * One argument. Plain numbers, text, null, string lists (for `const char **`) and objects (a struct by value)
 * go as they are. `$mem` passes a pointer to fresh memory of `n` elements, filled from `init` when given, and
 * read back into FfiCallResult.outs. With `keep`, the host keeps that memory under the key (its address stays
 * the same) until an ffiMem free. `$kept` passes kept memory again.
 */
export type FfiArg =
  | number | string | null | boolean | string[] | Record<string, unknown>
  | { $mem: FfiMemType; n: number; init?: unknown[] | string; keep?: string }
  | { $kept: string };

/** The library: its file and the struct types its prototypes use. Field types are koffi type text, e.g. 'char [64]'. */
export interface FfiLibSpec { path: string; structs?: Record<string, Record<string, string>> }
/** proto is a C prototype, for example 'int LJM_Close(int Handle)'. */
export interface FfiCallRequest { t: 'ffi'; lib: FfiLibSpec; proto: string; args: FfiArg[] }
/** outs[i] is the decoded contents of args[i] when it was a fresh `$mem`, else null. */
export interface FfiCallResult { ret: unknown; outs: unknown[] }
export type FfiMemRequest =
  | { t: 'ffiMem'; op: 'read'; key: string; type: Exclude<FfiMemType, { struct: string }>; offset: number; count: number }
  | { t: 'ffiMem'; op: 'free'; key: string };

export type HostRequestBody = NativeCallRequest | DotnetRequest | FfiCallRequest | FfiMemRequest | { t: 'ping' };
export type HostRequest = { id: number } & HostRequestBody;
export type HostResponse = { id: number; ok: true; value: unknown } | { id: number; ok: false; error: string };
