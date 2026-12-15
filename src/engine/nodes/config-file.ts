// INI config file nodes. The file is kept as its original lines, so comments, blank lines and key order survive a save.
import fs from 'node:fs';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import type { DataType } from '../../shared/types/datatype';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';
import { dropHandle, getHandle, putHandle, resolvePath } from './handles';

type Line =
  | { t: 'section'; raw: string; name: string }
  | { t: 'kv'; raw: string; key: string; value: string; prefix: string }   // prefix: everything up to the value
  | { t: 'other'; raw: string };

export class IniDoc {
  lines: Line[] = [];
  eol = '\n';
  dirty = false;
  constructor(readonly path: string) {}

  static parse(path: string, text: string): IniDoc {
    const d = new IniDoc(path);
    if (text.includes('\r\n')) d.eol = '\r\n';
    const body = text.replace(/\r\n/g, '\n');
    const rows = body === '' ? [] : body.replace(/\n$/, '').split('\n');
    for (const raw of rows) {
      const sec = /^\s*\[([^\]]*)\]\s*(?:[;#].*)?$/.exec(raw);
      const kv = /^(\s*([^=;#\[\s][^=]*?)\s*=\s*)(.*?)\s*$/.exec(raw);
      if (sec) d.lines.push({ t: 'section', raw, name: sec[1].trim() });
      else if (kv) d.lines.push({ t: 'kv', raw, key: kv[2], value: unquote(kv[3]), prefix: kv[1] });
      else d.lines.push({ t: 'other', raw });
    }
    return d;
  }

  /** Index range [start, end) of a section's lines, after its header. The unnamed top section has name ''. */
  private span(section: string): { start: number; end: number } | null {
    let start = section === '' ? 0 : -1;
    let end = this.lines.length;
    for (let i = 0; i < this.lines.length; i++) {
      const l = this.lines[i];
      if (l.t !== 'section') continue;
      if (start >= 0) { end = i; break; }
      if (l.name === section) start = i + 1;
    }
    return start < 0 ? null : { start, end };
  }

  sections(): string[] {
    return this.lines.filter((l): l is Extract<Line, { t: 'section' }> => l.t === 'section').map((l) => l.name)
      .filter((n, i, a) => a.indexOf(n) === i);
  }

  keys(section: string): string[] {
    const s = this.span(section);
    if (!s) return [];
    const out: string[] = [];
    for (let i = s.start; i < s.end; i++) {
      const l = this.lines[i];
      if (l.t === 'kv' && !out.includes(l.key)) out.push(l.key);
    }
    return out;
  }

  get(section: string, key: string): string | undefined {
    const s = this.span(section);
    if (!s) return undefined;
    let found: string | undefined;
    for (let i = s.start; i < s.end; i++) {
      const l = this.lines[i];
      if (l.t === 'kv' && l.key === key) found = l.value;   // the last duplicate wins
    }
    return found;
  }

  set(section: string, key: string, value: string): void {
    if (/[\r\n]/.test(value)) throw new Error('A config value cannot contain a line break.');
    if (!key || /[=\r\n]/.test(key)) throw new Error('A config key cannot be empty or contain "=" or a line break.');
    if (/[\]\r\n]/.test(section)) throw new Error('A config section name cannot contain "]" or a line break.');
    const text = needsQuote(value) ? `"${value}"` : value;
    const s = this.span(section);
    if (s) {
      for (let i = s.end - 1; i >= s.start; i--) {
        const l = this.lines[i];
        if (l.t === 'kv' && l.key === key) {
          this.lines[i] = { t: 'kv', raw: l.prefix + text, key, value, prefix: l.prefix };
          this.dirty = true;
          return;
        }
      }
      // New key: after the last key or comment of the section, before trailing blank lines.
      let at = s.end;
      while (at > s.start && this.lines[at - 1].t === 'other' && this.lines[at - 1].raw.trim() === '') at--;
      const prefix = `${key} = `;
      this.lines.splice(at, 0, { t: 'kv', raw: prefix + text, key, value, prefix });
    } else {
      if (section !== '') {
        if (this.lines.length && this.lines[this.lines.length - 1].raw.trim() !== '') this.lines.push({ t: 'other', raw: '' });
        this.lines.push({ t: 'section', raw: `[${section}]`, name: section });
        const prefix = `${key} = `;
        this.lines.push({ t: 'kv', raw: prefix + text, key, value, prefix });
      } else {
        // Top-level keys go before the first section.
        const first = this.lines.findIndex((l) => l.t === 'section');
        const prefix = `${key} = `;
        const line: Line = { t: 'kv', raw: prefix + text, key, value, prefix };
        if (first < 0) this.lines.push(line);
        else {
          let at = first;
          while (at > 0 && this.lines[at - 1].raw.trim() === '') at--;
          this.lines.splice(at, 0, line);
        }
      }
    }
    this.dirty = true;
  }

  serialize(): string {
    return this.lines.length ? this.lines.map((l) => l.raw).join(this.eol) + this.eol : '';
  }
}

const unquote = (v: string): string => (v.length >= 2 && v.startsWith('"') && v.endsWith('"') ? v.slice(1, -1) : v);
const needsQuote = (v: string): boolean => v !== v.trim() || (v.length >= 2 && v.startsWith('"') && v.endsWith('"'));

async function saveAtomic(doc: IniDoc): Promise<void> {
  const tmp = join(dirname(doc.path), `.${Math.random().toString(36).slice(2)}.ini.tmp`);
  await fs.promises.writeFile(tmp, doc.serialize(), 'utf8');
  await fs.promises.rename(tmp, doc.path);
  doc.dirty = false;
}

const S = { k: 'string' } as const;
const REF = { k: 'session' } as const;
const typeCfg = z.object({ type: z.enum(['string', 'f64', 'i32', 'bool']).default('string') });
type TypeCfg = z.infer<typeof typeCfg>;
const valueType = (c: TypeCfg): DataType => ({ k: c.type });

const open: NodeDef = {
  kind: 'ini.open', title: 'Open Config File', category: 'Files', aliases: ['open ini', 'config file', 'settings file', 'open config'], glyph: 'ini',
  inputs: [{ id: 'path', label: 'path', type: { k: 'path' } }],
  outputs: [{ id: 'ref', label: 'config', type: REF }], effects: 'io',
  doc: 'Opens an INI config file for reading and editing. If the file does not exist it starts empty, and it is created when you save. Comments, blank lines and key order are kept when the file is saved.',
  evaluate: async (i, ctx) => {
    const path = resolvePath(ctx, i.path);
    let text = '';
    try { text = await fs.promises.readFile(path, 'utf8'); } catch (e: any) { if (e?.code !== 'ENOENT') throw e; }
    return { ref: putHandle('ini', ctx.runId, IniDoc.parse(path, text)) };
  },
};

const parseTyped = (raw: string, t: TypeCfg['type'], where: string): unknown => {
  if (t === 'string') return raw;
  if (t === 'bool') {
    const v = raw.trim().toLowerCase();
    if (['true', '1', 'yes', 'on'].includes(v)) return true;
    if (['false', '0', 'no', 'off'].includes(v)) return false;
    throw new Error(`${where} is "${raw}", which is not a true or false value.`);
  }
  const n = Number(raw);
  if (raw.trim() === '' || Number.isNaN(n)) throw new Error(`${where} is "${raw}", which is not a number.`);
  if (t === 'i32' && !Number.isInteger(n)) throw new Error(`${where} is "${raw}", which is not a whole number.`);
  return n;
};

const get: NodeDef<TypeCfg> = {
  kind: 'ini.get', title: 'Get Config Value', category: 'Files', aliases: ['get ini', 'read setting', 'config get', 'read key'], glyph: 'ini?',
  inputs: (c): PortDef[] => [
    { id: 'ref', label: 'config', type: REF },
    { id: 'section', label: 'section', type: S },
    { id: 'key', label: 'key', type: S },
    { id: 'default', label: 'default', type: valueType(c), optional: true },
  ],
  outputs: (c): PortDef[] => [
    { id: 'value', label: 'value', type: valueType(c) },
    { id: 'found', label: 'found', type: { k: 'bool' } },
  ],
  config: typeCfg, effects: 'io',
  doc: 'Reads a key from a section. The type setting picks text, a number, a whole number or true or false. When the key is missing the default is returned and found is false. A key that is present but does not parse as the chosen type is an error. Use an empty section name for keys above the first section.',
  evaluate: (i, _c, cfg) => {
    const doc = getHandle<IniDoc>('ini', i.ref);
    const raw = doc.get(String(i.section ?? ''), String(i.key));
    if (raw === undefined) return { value: i.default ?? (cfg.type === 'string' ? '' : cfg.type === 'bool' ? false : 0), found: false };
    return { value: parseTyped(raw, cfg.type, `The key "${String(i.key)}"`), found: true };
  },
};

const set: NodeDef<TypeCfg> = {
  kind: 'ini.set', title: 'Set Config Value', category: 'Files', aliases: ['set ini', 'write setting', 'config set', 'write key'], glyph: 'ini=',
  inputs: (c): PortDef[] => [
    { id: 'ref', label: 'config', type: REF },
    { id: 'section', label: 'section', type: S },
    { id: 'key', label: 'key', type: S },
    { id: 'value', label: 'value', type: valueType(c) },
  ],
  outputs: [{ id: 'ref', label: 'config', type: REF }],
  config: typeCfg, effects: 'io',
  doc: 'Sets a key in a section, adding the key or the section when needed. An existing key keeps its place and any comments around it. Changes stay in memory until Save Config File runs.',
  evaluate: (i, _c, cfg) => {
    const doc = getHandle<IniDoc>('ini', i.ref);
    const v = cfg.type === 'bool' ? (i.value ? 'true' : 'false') : String(i.value);
    doc.set(String(i.section ?? ''), String(i.key), v);
    return { ref: i.ref };
  },
};

const sections: NodeDef = {
  kind: 'ini.sections', title: 'Config Sections', category: 'Files', aliases: ['ini sections', 'list sections'], glyph: '[ ]',
  inputs: [{ id: 'ref', label: 'config', type: REF }],
  outputs: [{ id: 'names', label: 'sections', type: { k: 'array', of: S } }], effects: 'io',
  doc: 'Lists the section names in a config file, in file order.',
  evaluate: (i) => ({ names: getHandle<IniDoc>('ini', i.ref).sections() }),
};

const keys: NodeDef = {
  kind: 'ini.keys', title: 'Config Keys', category: 'Files', aliases: ['ini keys', 'list keys'], glyph: 'k..',
  inputs: [{ id: 'ref', label: 'config', type: REF }, { id: 'section', label: 'section', type: S }],
  outputs: [{ id: 'names', label: 'keys', type: { k: 'array', of: S } }], effects: 'io',
  doc: 'Lists the key names in one section, in file order. A section that does not exist gives an empty list.',
  evaluate: (i) => ({ names: getHandle<IniDoc>('ini', i.ref).keys(String(i.section ?? '')) }),
};

const save: NodeDef = {
  kind: 'ini.save', title: 'Save Config File', category: 'Files', aliases: ['save ini', 'write config', 'flush config'], glyph: 'ini>',
  inputs: [{ id: 'ref', label: 'config', type: REF }],
  outputs: [{ id: 'ref', label: 'config', type: REF }], effects: 'io',
  doc: 'Writes the config file to disk. The write goes to a temporary file that then replaces the original, so a crash cannot leave a half-written file.',
  evaluate: async (i) => {
    const doc = getHandle<IniDoc>('ini', i.ref);
    await fs.promises.mkdir(dirname(doc.path), { recursive: true });
    await saveAtomic(doc);
    return { ref: i.ref };
  },
};

const close: NodeDef = {
  kind: 'ini.close', title: 'Close Config File', category: 'Files', aliases: ['close ini', 'close config'], glyph: 'ini x',
  inputs: [{ id: 'ref', label: 'config', type: REF }],
  outputs: [], effects: 'io',
  doc: 'Closes a config file. Unsaved changes are dropped, so run Save Config File first if you want to keep them.',
  evaluate: async (i) => {
    await dropHandle('ini', i.ref);
    return {};
  },
};

export function registerConfigFile(reg: NodeRegistry): void {
  for (const d of [open, get, set, sections, keys, save, close]) reg.register(d);
}
