// The update feed files electron-builder writes beside each release (latest.yml, latest-mac.yml, latest-linux.yml):
// a small YAML subset, read and written here without a YAML library. The shape is fixed by electron-builder:
//
//   version: 1.1.0
//   files:
//     - url: LabFlow-1.1.0-arm64-mac.zip
//       sha512: <base64>
//       size: 123
//   path: LabFlow-1.1.0-arm64-mac.zip
//   sha512: <base64>
//   releaseDate: '2026-12-14T10:00:00.000Z'
//
// Top-level scalars and one list of flat maps (`files`). Anything else (a block scalar such as releaseNotes) is
// skipped when read. This file has no imports on purpose: scripts/release-assets.mjs runs it directly in Node.

export type YmlScalar = string | number | boolean;
export interface UpdateFile { url: string; sha512: string; size?: number; [key: string]: YmlScalar | undefined }
export interface UpdateInfo {
  version: string;
  files: UpdateFile[];
  path?: string;
  sha512?: string;
  releaseDate?: string;
  [key: string]: YmlScalar | UpdateFile[] | undefined;
}

function unquote(raw: string): YmlScalar {
  const v = raw.trim();
  if (v.startsWith("'") && v.endsWith("'") && v.length >= 2) return v.slice(1, -1).replace(/''/g, "'");
  if (v.startsWith('"') && v.endsWith('"') && v.length >= 2) {
    return v.slice(1, -1).replace(/\\(["\\/nt])/g, (_m, c: string) => (c === 'n' ? '\n' : c === 't' ? '\t' : c));
  }
  if (/^-?\d+$/.test(v) && Number.isSafeInteger(Number(v))) return Number(v);
  if (v === 'true' || v === 'false') return v === 'true';
  return v;
}

/** `key: value` on one line, or null. The key is a plain word. */
function keyValue(line: string): [string, string] | null {
  const m = /^([A-Za-z_][\w.-]*):(?:\s+(.*))?$/.exec(line);
  return m ? [m[1]!, m[2] ?? ''] : null;
}

/** Reads an update feed file. Throws on a file that has no version or no files. */
export function parseUpdateYml(text: string): UpdateInfo {
  const out: Record<string, YmlScalar | UpdateFile[]> = {};
  const lines = text.replace(/^﻿/, '').split(/\r?\n/);
  let list: Record<string, YmlScalar>[] | null = null;   // the list being read (files)
  let item: Record<string, YmlScalar> | null = null;
  for (const raw of lines) {
    if (!raw.trim() || raw.trimStart().startsWith('#')) continue;
    const indent = raw.length - raw.trimStart().length;
    const line = raw.trim();
    if (indent === 0) {
      list = null;
      item = null;
      const kv = keyValue(line);
      if (!kv) continue;
      const [k, v] = kv;
      if (v === '' && k === 'files') {
        list = [];
        out[k] = list as unknown as UpdateFile[];
      } else if (v !== '' && !/^[|>]/.test(v)) {
        out[k] = unquote(v);
      }
      continue;
    }
    if (!list) continue;   // the body of a block scalar or of a key this reader does not keep
    if (line.startsWith('- ')) {
      item = {};
      list.push(item);
      const kv = keyValue(line.slice(2).trim());
      if (kv) item[kv[0]] = unquote(kv[1]);
      continue;
    }
    if (item) {
      const kv = keyValue(line);
      if (kv && kv[1] !== '') item[kv[0]] = unquote(kv[1]);
    }
  }
  const version = out.version;
  if (typeof version !== 'string' && typeof version !== 'number') throw new Error('The update feed has no version.');
  const files = (Array.isArray(out.files) ? out.files : []) as unknown as Record<string, YmlScalar>[];
  const good = files.filter((f) => typeof f.url === 'string' && typeof f.sha512 === 'string') as unknown as UpdateFile[];
  if (!good.length) throw new Error('The update feed lists no files.');
  return { ...(out as Record<string, YmlScalar>), version: String(version), files: good };
}

const PLAIN = /^[A-Za-z0-9._/+=-]+$/;

function scalar(v: YmlScalar): string {
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  // Quote what YAML would read as something else: numbers, booleans, dates, or text with special characters.
  if (PLAIN.test(v) && !/^-?\d+(\.\d+)?$/.test(v) && !/^\d{4}-\d{2}-\d{2}/.test(v) && !/^(true|false|null|~)$/i.test(v)) return v;
  return `'${v.replace(/'/g, "''")}'`;
}

/** Writes an update feed file in electron-builder's layout (version, files, then the other keys in their order). */
export function stringifyUpdateYml(info: UpdateInfo): string {
  const lines = [`version: ${scalar(info.version)}`, 'files:'];
  for (const f of info.files) {
    const entries = Object.entries(f).filter((e): e is [string, YmlScalar] => e[1] !== undefined);
    entries.forEach(([k, v], i) => lines.push(`${i === 0 ? '  - ' : '    '}${k}: ${scalar(v)}`));
  }
  for (const [k, v] of Object.entries(info)) {
    if (k === 'version' || k === 'files' || v === undefined || Array.isArray(v)) continue;
    lines.push(`${k}: ${scalar(v)}`);
  }
  return lines.join('\n') + '\n';
}

/**
 * One latest-mac.yml from the arm64 and the x64 builds (they run on separate machines, so each writes its own).
 * The files of every input are kept once each, by url; path and sha512 point at the first input's first zip.
 */
export function mergeUpdateInfos(infos: UpdateInfo[]): UpdateInfo {
  if (!infos.length) throw new Error('No update feed files to merge.');
  const versions = new Set(infos.map((i) => i.version));
  if (versions.size !== 1) throw new Error(`The update feed files are for different versions: ${[...versions].join(', ')}.`);
  const files: UpdateFile[] = [];
  for (const info of infos) {
    for (const f of info.files) {
      const same = files.find((g) => g.url === f.url);
      if (!same) files.push(f);
      else if (same.sha512 !== f.sha512) throw new Error(`${f.url} has two different checksums.`);
    }
  }
  const zip = files.find((f) => f.url.endsWith('.zip')) ?? files[0]!;
  const dates = infos.map((i) => i.releaseDate).filter((d): d is string => typeof d === 'string').sort();
  return { ...infos[0]!, files, path: zip.url, sha512: zip.sha512, ...(dates.length ? { releaseDate: dates[dates.length - 1] } : {}) };
}
