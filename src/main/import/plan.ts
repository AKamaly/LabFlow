// The LabVIEW importer core: collects what the source files hold (VIs, typedefs, classes, libraries,
// licences), then plans the LabFlow project: one program per VI through the translator, a .lftype per
// typedef, a .lfclass per class, a folder plus .lflib.json per library, LICENSES/<package>.txt per package, the
// .lfproj, and IMPORT-REPORT.md. Nothing is written here; index.ts writes the plan.
//
// LabVIEW is a trademark of National Instruments.
import { posix } from 'node:path';
import { decodeViFile, protectionOf, refuseUnlessUnprotected, walkDecoded, type DecodeContext, type DecodedSubVi, type DecodedVi } from '../../interop/decoded';
import type { InteropProfile, ProtectionStatus } from '../../interop/format';
import { loadFunctionMap, type Fidelity, type FunctionMap } from '../../interop/function-map';
import { classResolver, privateDataControl } from '../../interop/lvclassdata';
import { classLinks, linkCallSlots, linkTarget, resolveLinkPath } from '../../interop/lvlink';
import { readRsrc } from '../../interop/rsrc';
import { connectorIds, programName, translateDecoded, type TranslateReport } from '../../interop/translate';
import { listUntranslated } from '../../engine/nodes/interop';
import { newProgram, serializeProgram, serializeProject } from '../../shared/model/schema';
import type { ControlKind, ProgramDoc, ProjectDoc } from '../../shared/model/types';
import type { DataType } from '../../shared/types/datatype';
import { EMPTY_XML_PROFILE, type LibraryXmlProfile, type Scope, type XmlItem } from './items';
import { readLvclass } from './lvclass';
import { readLvlib } from './lvlib';
import { aliasesFor, scanDaqmxText, scanVisa } from './scan';

export const TRADEMARK = 'LabVIEW is a trademark of National Instruments.';

/** Reads a source file by path; undefined when it is not there. */
export interface SourceFs { read(path: string): Promise<Uint8Array | undefined> }

export interface ImportOptions {
  /** Bytes of a .vi or .ctl to the decoded model. Default: the format profile's reader (pending licensed fixtures). */
  decoder?: (bytes: Uint8Array, name: string) => DecodedVi;
  /**
   * Final review I7: whether a VI is password protected, checked before any decoder runs. Anything but 'unprotected'
   * is refused. Default: the format profile's check on the resource file (a file that is not one is 'unknown').
   */
  protection?: (bytes: Uint8Array, name: string) => ProtectionStatus;
  /** Access scope, class parent and dynamic dispatch from library and class XML. Default: empty. */
  xml?: LibraryXmlProfile;
  map?: FunctionMap;
  profile?: InteropProfile;
}

export interface CollectedVi { name: string; owner?: string; src: string; out: string; vi?: DecodedVi; error?: string; scope: Scope }
export interface CollectedTypedef { name: string; owner?: string; src: string; out: string; vi?: DecodedVi; error?: string }
export interface CollectedClass {
  name: string; src: string; out: string; parentFile?: string; privateData?: string;
  methods: { vi: CollectedVi; dynamic: boolean }[];
}
export interface CollectedLibrary { name: string; src: string; out: string; items: { out: string; scope: Scope }[] }

const VI_EXT = /\.(vi|vim)$/i;

/** A file name that is safe on disk, unique among `used`. */
export function safeStem(name: string, used: Set<string>): string {
  const cleaned = name.replace(/\.[A-Za-z]+$/, '').replace(/[^A-Za-z0-9 _.\-]/g, '_').trim();
  // '.' and '..' (any stem of dots alone) would climb folders when used as one.
  const stem = /^\.*$/.test(cleaned) ? 'item' : cleaned;
  let candidate = stem;
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${stem}-${n}`;
  used.add(candidate.toLowerCase());
  return candidate;
}

/** A path with forward slashes (link paths resolve with them; Windows paths read the same either way). */
const toPosix = (p: string): string => p.replace(/\\/g, '/');

/** Gathers everything the readers find. Paths in `out` are relative to the output folder, with '/'. */
export class Collector {
  vis: CollectedVi[] = [];
  typedefs: CollectedTypedef[] = [];
  classes: CollectedClass[] = [];
  libraries: CollectedLibrary[] = [];
  licences: { name: string; text: string }[] = [];
  warnings: string[] = [];
  missing: string[] = [];
  scanned: Uint8Array[] = [];
  daqmx: string[] = [];
  readonly xml: LibraryXmlProfile;
  /** The folder being imported, when the source is a folder on disk: links are followed only inside it. */
  root?: string;
  /** Class XML read for its private data type, by source path (the classes of the import and the classes VIs link to). */
  classXml = new Map<string, string>();
  private seen = new Set<string>();
  private used = new Map<string, Set<string>>();
  /** Bytes of files decoded by the format's own reader, to decode again once class types are known. */
  private raw = new Map<CollectedVi | CollectedTypedef, Uint8Array>();

  constructor(public fs: SourceFs, public opts: ImportOptions = {}) {
    this.xml = opts.xml ?? EMPTY_XML_PROFILE;
  }

  warn(m: string): void {
    if (!this.warnings.includes(m)) this.warnings.push(m);
  }

  /** An output path in `folder` for a file named like `name`, with extension `ext`. */
  outPath(folder: string, name: string, ext: string): string {
    let used = this.used.get(folder.toLowerCase());
    if (!used) this.used.set(folder.toLowerCase(), (used = new Set()));
    const file = `${safeStem(name, used)}${ext}`;
    return folder ? `${folder}/${file}` : file;
  }

  /** Marks a source as handled; false when it already was. */
  claim(src: string): boolean {
    const k = src.toLowerCase();
    if (this.seen.has(k)) return false;
    this.seen.add(k);
    return true;
  }

  async readText(src: string): Promise<string | undefined> {
    const b = await this.fs.read(src);
    if (!b) return undefined;
    this.scanned.push(b);
    return new TextDecoder().decode(b);
  }

  decode(bytes: Uint8Array, name: string, classType?: DecodeContext['classType']): { vi?: DecodedVi; error?: string } {
    try {
      // Final review I7: a custom decoder runs only after protection is proven off (decodeViFile checks it itself).
      let vi: DecodedVi;
      if (this.opts.decoder) {
        refuseUnlessUnprotected(this.opts.protection ? this.opts.protection(bytes, name) : protectionOf(bytes, this.opts.profile));
        vi = this.opts.decoder(bytes, name);
      } else vi = decodeViFile(bytes, { profile: this.opts.profile, classType });
      return { vi: { ...vi, name } };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }

  async addVi(src: string, folder: string, owner?: string, scope: Scope = 'public'): Promise<CollectedVi | undefined> {
    if (!this.claim(src)) return this.vis.find((v) => v.src.toLowerCase() === src.toLowerCase());
    const name = posix.basename(src);
    const entry: CollectedVi = { name, owner, src, out: this.outPath(folder, name, '.lfp'), scope };
    const bytes = await this.fs.read(src);
    if (!bytes) {
      this.missing.push(src);
      entry.error = 'The file was not found next to the source.';
    } else {
      this.scanned.push(bytes);
      Object.assign(entry, this.decode(bytes, name));
      if (!this.opts.decoder) this.raw.set(entry, bytes);
    }
    this.vis.push(entry);
    return entry;
  }

  async addCtl(src: string, folder: string, owner?: string): Promise<CollectedTypedef | undefined> {
    if (!this.claim(src)) return this.typedefs.find((t) => t.src.toLowerCase() === src.toLowerCase());
    const name = posix.basename(src);
    const entry: CollectedTypedef = { name, owner, src, out: this.outPath(folder, name, '.lftype') };
    const bytes = await this.fs.read(src);
    if (!bytes) {
      this.missing.push(src);
      entry.error = 'The file was not found next to the source.';
    } else {
      Object.assign(entry, this.decode(bytes, name));
      if (!this.opts.decoder) this.raw.set(entry, bytes);
    }
    this.typedefs.push(entry);
    return entry;
  }

  /** True when `src` is inside the folder being imported (always, for a package or LLB read from memory). */
  private inside(src: string): boolean {
    if (this.root === undefined) return true;
    const r = posix.relative(toPosix(this.root), src);
    return !!r && !r.startsWith('..') && !posix.isAbsolute(r);
  }

  /** The output folder for a file found by a link: its folder below the imported one. */
  private folderOf(src: string): string {
    const d = posix.dirname(this.root === undefined ? src : posix.relative(toPosix(this.root), src));
    return d === '.' ? '' : d;
  }

  /**
   * Real files only (the format's own reader): follows what the files link to (FORMAT-NOTES 3.9, section 5).
   * SubVIs a diagram calls by a relative link path are imported too, when they sit inside the imported folder. The
   * class files VIs link to are read for their private data type (and the classes inside it), and every VI is
   * decoded again with those types, so class wires carry their fields instead of nothing.
   */
  async followLinks(): Promise<void> {
    if (this.opts.decoder) return;
    for (let k = 0; k < this.vis.length; k++) {
      const v = this.vis[k];
      if (!v.vi) continue;
      const calls: string[] = [];
      walkDecoded(v.vi.diagram, (n) => {
        if (n.kind !== 'subvi' || !n.linkPath || /^<[^<>]+>$/.test(n.linkPath[0] ?? '')) return;
        const src = resolveLinkPath(toPosix(v.src), n.linkPath);
        if (src && VI_EXT.test(src)) calls.push(src);
      });
      const have = new Set(this.vis.map((x) => toPosix(x.src).toLowerCase()));
      for (const src of calls) {
        if (this.seen.has(src.toLowerCase()) || have.has(src.toLowerCase()) || !this.inside(src)) continue;
        if (!(await this.fs.read(src))) continue; // not there: the call stays as it was
        await this.addVi(src, this.folderOf(src));
      }
    }
    const queue: [string, string[]][] = [];
    for (const e of [...this.vis, ...this.typedefs]) for (const comps of Object.values(e.vi?.classLinks ?? {})) queue.push([toPosix(e.src), comps]);
    while (queue.length) {
      const [from, comps] = queue.shift()!;
      if (/^<[^<>]+>$/.test(comps[0] ?? '')) continue;
      const src = resolveLinkPath(from, comps);
      if (!src || this.classXml.has(src) || !this.inside(src)) continue;
      const bytes = await this.fs.read(src);
      if (!bytes) continue;
      const xml = new TextDecoder('latin1').decode(bytes);
      this.classXml.set(src, xml);
      // The classes inside its private data, linked from the control embedded in the class file.
      try {
        const ctl = privateDataControl(xml);
        if (ctl) for (const c of classLinks(readRsrc(ctl)).values()) queue.push([src, c]);
      } catch {
        // A control that does not read leaves the class without nested classes.
      }
    }
    if (!this.classXml.size) return;
    const classType = classResolver(this.classXml);
    for (const [entry, bytes] of this.raw) {
      if (!entry.vi) continue;
      const again = this.decode(bytes, entry.name, classType);
      if (again.vi) entry.vi = again.vi;
    }
  }

  /** Reads one item of a project, library or class tree. Returns the outputs it made at its own level. */
  async addItem(item: XmlItem, baseDir: string, folder: string, owner?: string, scope: Scope = 'public'): Promise<string[]> {
    if (item.type === 'Dependencies' || item.type === 'Build Specifications') return [];
    const url = item.url?.replace(/\\/g, '/');
    if (url) {
      const src = posix.isAbsolute(url) ? url : posix.normalize(posix.join(baseDir, url));
      if (VI_EXT.test(url)) return [(await this.addVi(src, folder, owner, scope))?.out].filter(Boolean) as string[];
      if (/\.ctl$/i.test(url)) return [(await this.addCtl(src, folder, owner))?.out].filter(Boolean) as string[];
      if (/\.lvlib$/i.test(url)) return [(await readLvlib(this, src, folder))?.out].filter(Boolean) as string[];
      if (/\.lvclass$/i.test(url)) return [(await readLvclass(this, src, folder))?.out].filter(Boolean) as string[];
      return [];
    }
    const outs: string[] = [];
    for (const c of item.children) outs.push(...await this.addItem(c, baseDir, folder, owner, this.xml.itemScope?.(c) ?? scope));
    return outs;
  }
}

// ---- Planning -------------------------------------------------------------------

export interface ViRow { source: string; out: string; fidelity: Fidelity | 'bridge-only'; mapped: number; unmapped: string[]; warnings: string[]; reason?: string }
export interface ImportPlan {
  name: string;
  files: Map<string, string>;
  project: ProjectDoc;
  projectFile: string;
  rows: ViRow[];
  report: string;
}

const qualified = (v: { owner?: string; name: string }) => (v.owner ? `${v.owner}:${v.name}` : v.name).toLowerCase();

function relTo(fromFile: string, toFile: string): string {
  const r = posix.relative(posix.dirname(fromFile) || '.', toFile);
  return r || posix.basename(toFile);
}

/** Description of a program whose diagram could not be read: it runs only through the bridge. */
export function stubDescription(reason: string): string {
  return `Bridge-only stub: ${reason} Run it through the LabVIEW bridge, or rebuild it in LabFlow.`;
}

function typedefProps(items: ProgramDoc['panel']['items'], fix: (name: string) => string | undefined): void {
  for (const it of items) {
    const name = it.props['typedef'];
    if (typeof name !== 'string') continue;
    const path = fix(name);
    if (path) it.props['typedef'] = path;
  }
}

export function planImport(c: Collector, name: string, sourceFile: string): ImportPlan {
  const map = c.opts.map ?? loadFunctionMap();
  const files = new Map<string, string>();
  const rows: ViRow[] = [];

  // Lookup for subVI calls: qualified name first, then a plain name when only one VI has it.
  const byQualified = new Map(c.vis.map((v) => [qualified(v), v]));
  const byName = new Map<string, CollectedVi[]>();
  for (const v of c.vis) byName.set(v.name.toLowerCase(), [...(byName.get(v.name.toLowerCase()) ?? []), v]);
  // A call with a link path (real files) goes to the VI at that path when the import has it.
  const bySrc = new Map(c.vis.map((v) => [toPosix(v.src), v]));
  const linked = (caller: CollectedVi, call: DecodedSubVi): CollectedVi | undefined => {
    if (!call.linkPath) return undefined;
    const src = linkTarget(toPosix(caller.src), call.linkPath, bySrc.keys());
    return src ? bySrc.get(src) : undefined;
  };
  // SubVI calls read from real files carry connector slots; turn them into the callee's connector order.
  const ofVi = new Map(c.vis.filter((v) => v.vi).map((v) => [v.vi!, v]));
  linkCallSlots([...ofVi.keys()], [], (caller, call) => linked(ofVi.get(caller)!, call)?.vi);
  const conn = new Map(c.vis.filter((v) => v.vi).map((v) => [v.out, connectorIds(v.vi!)]));
  const typedefOut = new Map<string, string>();
  for (const t of c.typedefs) typedefOut.set(t.name.toLowerCase(), t.out);

  // Typedefs.
  const typedefTypes = new Map<string, DataType>();
  for (const t of c.typedefs) {
    if (!t.vi) {
      c.warn(`Typedef ${t.name} could not be read: ${t.error}`);
      continue;
    }
    const r = translateDecoded(t.vi, { map, resolveSubVi: () => null });
    const item = r.program.panel.items[0];
    if (!item) {
      c.warn(`Typedef ${t.name} has no control on its panel.`);
      continue;
    }
    typedefTypes.set(t.name.toLowerCase(), item.type);
    const doc = { format: 'labflow.type', version: 1, name: programName(t.name), type: item.type,
      control: { kind: item.kind as ControlKind, props: Object.fromEntries(Object.entries(item.props).filter(([k]) => k !== 'typedef')) } };
    files.set(t.out, JSON.stringify(doc, null, 2) + '\n');
  }

  // Programs.
  for (const v of c.vis) {
    const source = v.owner ? `${v.owner}:${v.name}` : v.name;
    if (!v.vi) {
      const doc = newProgram(programName(v.name));
      doc.description = stubDescription(v.error ?? 'The diagram could not be read.');
      files.set(v.out, serializeProgram(doc));
      rows.push({ source, out: v.out, fidelity: 'bridge-only', mapped: 0, unmapped: [], warnings: [], reason: v.error });
      continue;
    }
    const r = translateDecoded(v.vi, {
      map,
      resolveSubVi: (callee, call) => {
        const hit = (call ? linked(v, call) : undefined)
          ?? byQualified.get(callee.toLowerCase())
          ?? (() => {
            const plain = (callee.split(':').pop() ?? callee).toLowerCase();
            const cands = byName.get(plain) ?? [];
            if (cands.length === 1) return cands[0];
            return cands.find((x) => x.owner === v.owner);
          })();
        return hit ? relTo(v.out, hit.out) : null;
      },
      connectorOf: (rel) => conn.get(posix.normalize(posix.join(posix.dirname(v.out), rel))),
    });
    typedefProps(r.program.panel.items, (td) => {
      const out = typedefOut.get(td.toLowerCase());
      if (!out) {
        r.report.warnings.push(`Panel item uses typedef ${td}, which is not part of this import; its type is kept inline.`);
        return undefined;
      }
      return relTo(v.out, out);
    });
    files.set(v.out, serializeProgram(r.program));
    rows.push(rowFor(source, v.out, r.report, r.program));
  }

  // Classes.
  const classByFile = new Map(c.classes.map((k) => [posix.basename(k.src).toLowerCase(), k]));
  for (const k of c.classes) {
    let parent: string | null = null;
    if (k.parentFile) {
      const p = classByFile.get(posix.basename(k.parentFile.replace(/\\/g, '/')).toLowerCase());
      if (p) parent = relTo(k.out, p.out);
      else c.warn(`Class ${k.name}: its parent ${k.parentFile} is not part of this import, so it has no parent in LabFlow.`);
    }
    let fields: { name: string; type: DataType; private: boolean }[] = [];
    if (k.privateData) {
      const t = typedefTypes.get(posix.basename(k.privateData).toLowerCase());
      if (t?.k === 'record') fields = t.fields.map((f) => ({ name: f.name, type: f.type, private: true }));
      else c.warn(`Class ${k.name}: its private data could not be read, so the class has no fields yet.`);
    }
    const methods = k.methods.map((m) => {
      if (m.vi.scope === 'protected' || m.vi.scope === 'community') {
        c.warn(`Class ${k.name}: method ${m.vi.name} is ${m.vi.scope}; LabFlow classes have public and private only, so it is public.`);
      }
      return { name: programName(m.vi.name), path: relTo(k.out, m.vi.out), dynamic: m.dynamic,
        scope: m.vi.scope === 'private' ? 'private' as const : 'public' as const };
    });
    files.set(k.out, JSON.stringify({ format: 'labflow.class', version: 1, name: k.name, parent, fields, methods }, null, 2) + '\n');
  }

  // Libraries.
  for (const l of c.libraries) {
    const items = l.items.map((i) => ({ path: relTo(l.out, i.out), scope: i.scope }));
    files.set(l.out, JSON.stringify({ format: 'labflow.library', version: 1, name: l.name, items }, null, 2) + '\n');
  }

  // Licences.
  for (const lic of c.licences) files.set(`LICENSES/${lic.name}.txt`, lic.text.endsWith('\n') ? lic.text : `${lic.text}\n`);

  const visa = scanVisa(c.scanned);
  for (const b of c.scanned) for (const d of scanDaqmxText(new TextDecoder('latin1').decode(b))) if (!c.daqmx.includes(d)) c.daqmx.push(d);
  const project: ProjectDoc = {
    format: 'labflow.project', version: 1, name, programs: c.vis.map((v) => v.out), instruments: aliasesFor(visa),
  };
  const projectFile = `${safeStem(name, new Set())}.lfproj`;
  files.set(projectFile, serializeProject(project));
  const report = renderReport(c, name, sourceFile, rows, project);
  files.set('IMPORT-REPORT.md', report);
  return { name, files, project, projectFile, rows, report };
}

function rowFor(source: string, out: string, r: TranslateReport, doc: ProgramDoc): ViRow {
  const unmapped = listUntranslated(doc).map((u) => u.name);
  return { source, out, fidelity: r.fidelity, mapped: r.mapped, unmapped: [...new Set(unmapped)], warnings: r.warnings };
}

function renderReport(c: Collector, name: string, sourceFile: string, rows: ViRow[], project: ProjectDoc): string {
  const L: string[] = [];
  const stubs = rows.filter((r) => r.fidelity === 'bridge-only');
  L.push(`# Import report: ${name}`, '', `Source: ${posix.basename(sourceFile.replace(/\\/g, '/'))}`, '');
  L.push(`${rows.length} program(s): ${rows.length - stubs.length} translated, ${stubs.length} bridge-only stub(s). `
    + `${c.typedefs.length} typedef(s), ${c.classes.length} class(es), ${c.libraries.length} librar${c.libraries.length === 1 ? 'y' : 'ies'}.`, '');
  L.push('## Programs', '', '| Source | LabFlow file | Fidelity | Mapped calls | Not translated |', '|---|---|---|---|---|');
  if (rows.length === 0) L.push('| (none) | | | | |');
  for (const r of rows) L.push(`| ${r.source} | ${r.out} | ${r.fidelity} | ${r.mapped} | ${r.unmapped.join(', ') || 'none'} |`);
  const counts = new Map<string, number>();
  for (const r of rows) for (const u of r.unmapped) counts.set(u, (counts.get(u) ?? 0) + 1);
  L.push('', `## Functions not translated (${counts.size})`, '');
  if (counts.size === 0) L.push('None.');
  else {
    L.push('Each one is a "Not Translated" node in the program. Rebuild it with LabFlow nodes, or run the program through the LabVIEW bridge.', '');
    for (const [n, k] of [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))) L.push(`- ${n} (in ${k} program${k === 1 ? '' : 's'})`);
  }
  L.push('', `## Bridge-only stubs (${stubs.length})`, '');
  if (stubs.length === 0) L.push('None.');
  else {
    L.push('These programs are empty stubs because their diagrams could not be read. Their diagrams were not imported. '
      + 'They run only through the LabVIEW bridge until they are rebuilt.', '');
    for (const s of stubs) L.push(`- ${s.source} -> ${s.out}: ${s.reason}`);
  }
  const missingVis = c.missing.filter((m) => /\.(vi|vim)$/i.test(m));
  const missingOther = c.missing.filter((m) => !/\.(vi|vim)$/i.test(m));
  if (missingVis.length) L.push('', `${missingVis.length} listed VI file(s) could not be read, so strings inside them were not scanned.`);
  if (missingOther.length) L.push('', `Also not found: ${missingOther.map((m) => posix.basename(m)).join(', ')}.`);
  L.push('', '## Warnings', '');
  const withWarnings = rows.filter((r) => r.warnings.length);
  if (!withWarnings.length && !c.warnings.length) L.push('None.');
  for (const w of c.warnings) L.push(`- ${w}`);
  for (const r of withWarnings) {
    L.push('', `### ${r.source}`, '');
    for (const w of r.warnings) L.push(`- ${w}`);
  }
  const section = (title: string, lines: string[]) => {
    L.push('', `## ${title} (${lines.length})`, '');
    L.push(...(lines.length ? lines : ['None.']));
  };
  section('Typedefs', c.typedefs.map((t) => `- ${t.name} -> ${t.out}${t.vi ? '' : ` (not read: ${t.error})`}`));
  section('Classes', c.classes.map((k) => `- ${k.name} -> ${k.out}: ${k.methods.length} method(s), `
    + `${k.methods.filter((m) => m.dynamic).length} dynamic dispatch${k.parentFile ? `, parent ${k.parentFile}` : ''}`));
  section('Libraries', c.libraries.map((l) => `- ${l.name} -> ${l.out}: ${l.items.length} item(s), `
    + `${l.items.filter((i) => i.scope !== 'public').length} not public`));
  section('Licences', c.licences.map((l) => `- ${l.name}: saved as LICENSES/${l.name}.txt`));
  section('Instrument aliases', project.instruments.map((i) => `- ${i.alias} = ${i.resource}`));
  if (project.instruments.length) {
    L.push('', 'These strings are copied as written. Replace each with the address LabFlow should use on this Mac, such as TCPIP::host::5025::SOCKET.');
  }
  section('DAQmx channels found', c.daqmx.map((d) => `- ${d}`));
  if (c.daqmx.length) L.push('', 'LabFlow does not drive these channels yet.');
  L.push('', TRADEMARK, '');
  return L.join('\n');
}
