// The public set evaluation: reads every LabVIEW file in a folder of downloaded open-source repositories
// (public-vis/, outside the repo), and measures each stage: container, version, protection, heaps, decode,
// translate, compile, run, and outputs against recorded expectations. Only bytes are read; nothing from the
// folder is executed. Programs run in the LabFlow engine only when every node they hold is pure (no file, network,
// instrument or dialog effects), and every run is aborted after a time limit.
//
// LabVIEW is a trademark of National Instruments.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { compile } from '../engine/compile';
import { FakeClock, type NodeRegistry, type SessionPoolLike, type UiBridge } from '../engine/registry';
import { run, type RunIO } from '../engine/scheduler';
import type { DiagramNode, ProgramDoc } from '../shared/model/types';
import { decodeViFile, type DecodedSubVi, type DecodedVi } from './decoded';
import { fullRegistry, valuesEqual } from './fidelity';
import type { FunctionMap } from './function-map';
import { countDecoded, decodeLvVi, newDecodeStats, OLD_HEAP_MESSAGE, type LvDecodeStats } from './lvdecode';
import { readLvHeap } from './lvheap';
import { classResolver } from './lvclassdata';
import { linkCallSlots, linkTarget } from './lvlink';
import { LV_PROFILE } from './lvprofile';
import { primName } from './lvnames';
import { readRsrc, sectionOf } from './rsrc';
import { connectorIds, programName, translateDecoded, type TranslateReport } from './translate';
import { viInfo } from './vi';

const BINARY = /\.(vi|ctl|vit|vim|ctt)$/i;
const XML = /\.(lvproj|lvlib|lvclass|xctl)$/i;
const OTHER = /\.(llb|lvlibp)$/i;

export interface ExpectedCase {
  repo: string;
  /** Path of the VI inside the repo, with '/'. */
  vi: string;
  inputs?: Record<string, unknown>;
  expected: Record<string, unknown>;
  /** Where the expected values come from (a test in the repo, a published vector, the kata's spec). */
  source: string;
}

export interface FileRow {
  repo: string; rel: string; kind: string; version?: string;
  parsed: boolean; protected: boolean; noDiagram: boolean; heapsOk: boolean; oldHeap: boolean;
  decoded: boolean; translated: boolean; compiled: boolean; pure: boolean; ran: boolean; runStatus?: string;
  error?: string; nodes?: Record<string, number>; mapped?: number; uses?: number;
  /** Every distinct compile error of the program and the programs it calls, as `program|message`. */
  blockers?: string[];
}

export interface RepoScore {
  repo: string;
  binary: number; xml: number; xmlWellFormed: number; other: number;
  parsed: number; protected: number; noDiagram: number; oldHeap: number; heapsOk: number;
  decoded: number; vis: number; translated: number; compiled: number; pure: number; ran: number;
  /** Ran, and the diagram holds at least one function, subVI call or structure (not just wires between terminals). */
  ranLogic: number;
  versions: Record<string, number>;
  mapped: number; uses: number;
}

export interface ExpectedResult { case: ExpectedCase; ran: boolean; equal: boolean; notes: string[] }

export interface PublicReport {
  repos: RepoScore[];
  total: RepoScore;
  files: FileRow[];
  unmapped: Map<string, number>;
  failures: Map<string, number>;
  stats: LvDecodeStats;
  expected: ExpectedResult[];
  links: { linked: number; open: number };
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === '.git') continue;
    const p = join(dir, name);
    const st = statSync(p, { throwIfNoEntry: false });
    if (!st) continue;
    if (st.isDirectory()) walk(p, out);
    else if (st.isFile()) out.push(p);
  }
  return out;
}

const emptyScore = (repo: string): RepoScore => ({ repo, binary: 0, xml: 0, xmlWellFormed: 0, other: 0, parsed: 0, protected: 0,
  noDiagram: 0, oldHeap: 0, heapsOk: 0, decoded: 0, vis: 0, translated: 0, compiled: 0, pure: 0, ran: 0, ranLogic: 0, versions: {}, mapped: 0, uses: 0 });

/** Well-formed enough to read: an XML prolog and a root element that closes. */
function xmlWellFormed(text: string): boolean {
  const m = /^\s*(?:﻿)?<\?xml[^>]*\?>\s*(?:<!--[\s\S]*?-->\s*)*<([A-Za-z_][\w.:-]*)/.exec(text);
  return !!m && new RegExp(`</${m[1].replace(/[.]/g, '\\.')}>\\s*$`).test(text);
}

/** A short, stable bucket for a failure message (numbers and quoted names removed). */
export function failureBucket(m: string): string {
  return m.replace(/"[^"]*"/g, '"…"').replace(/\b\d+\b/g, 'N').slice(0, 140);
}

const NO_SESSIONS = async (): Promise<never> => { throw new Error('No instruments in a public run.'); };

function sandboxIO(controls: Record<string, unknown>): RunIO & { out: Map<string, unknown> } {
  const out = new Map<string, unknown>();
  const sessions: SessionPoolLike = { open: NO_SESSIONS, query: NO_SESSIONS, write: NO_SESSIONS, read: NO_SESSIONS, close: async () => {},
    closeAll: async () => {}, clear: NO_SESSIONS, discover: async () => [], info: () => ({ resource: '', simulated: true }) };
  const ui: UiBridge = { dialog: async () => undefined, printToPdf: async () => { throw new Error('No printing in a public run.'); } };
  return {
    out,
    readControl: (_p, _c, itemId) => controls[itemId],
    writeIndicator: (p, callPath, itemId, value) => {
      if (callPath === '') out.set(`${p}|${itemId}`, value);
    },
    emit: () => {},
    ui,
    sessions,
  };
}

/** True when every node of the program and of every program it calls is pure. */
function allPure(root: string, docs: Map<string, ProgramDoc>, reg: NodeRegistry): boolean {
  const seen = new Set<string>();
  const visit = (path: string): boolean => {
    if (seen.has(path)) return true;
    seen.add(path);
    const doc = docs.get(path);
    if (!doc) return false;
    const nodes = (list: DiagramNode[]): boolean => list.every((n) => {
      if (n.kind === 'sub') return visit(String(n.config.path));
      // A disable structure runs only its enabled frame.
      if (n.kind === 'disable.always') return (n.frames ?? []).filter((f) => f.config?.['enabled'] === true).every((f) => nodes(f.diagram.nodes));
      if (n.frames) return n.frames.every((f) => nodes(f.diagram.nodes)) && kindPure(n.kind);
      return kindPure(n.kind);
    });
    return nodes(doc.diagram.nodes);
  };
  const kindPure = (k: string): boolean => {
    // Structures with no effect of their own (an in-place structure only reads and writes an element of a value).
    if (k === 'terminal' || k === 'const' || k === 'loop.for' || k === 'loop.while' || k === 'case' || k === 'sequence' || k === 'inplace') return true;
    const def = reg.get(k);
    return !!def && def.effects === 'pure';
  };
  return visit(root);
}

const ROOT = '/public';

async function runProgram(root: string, docs: Map<string, ProgramDoc>, reg: NodeRegistry, inputs: Record<string, unknown>, timeoutMs: number):
  Promise<{ status: string; out: Map<string, unknown>; doc: ProgramDoc; error?: string }> {
  const doc = docs.get(root)!;
  const compiled = compile(root, (p) => docs.get(p), reg);
  if (!compiled.ok) return { status: 'compile', out: new Map(), doc, error: compiled.errors[0]?.message };
  const controls: Record<string, unknown> = {};
  const byLabel = new Map(doc.panel.items.map((i) => [i.label, i]));
  for (const item of doc.panel.items) if (item.role === 'control') controls[item.id] = item.value;
  for (const [label, v] of Object.entries(inputs)) {
    const item = byLabel.get(label);
    if (item) controls[item.id] = v;
  }
  const io = sandboxIO(controls);
  const h = run(compiled.graph, io, `public-${doc.name}`, { clock: new FakeClock(0) });
  const timer = setTimeout(() => h.abort(), timeoutMs);
  const res = await h.done;
  clearTimeout(timer);
  return { status: res.status, out: io.out, doc, error: res.error?.message };
}

export interface PublicOptions {
  dir: string;
  map: FunctionMap;
  reg?: NodeRegistry;
  expected?: ExpectedCase[];
  /** Per run, in milliseconds. */
  runTimeoutMs?: number;
  /** Only these repos (folder names). */
  only?: string[];
}

export async function evaluatePublic(o: PublicOptions): Promise<PublicReport> {
  const reg = o.reg ?? fullRegistry();
  const timeout = o.runTimeoutMs ?? 2000;
  const stats = newDecodeStats();
  const unmapped = new Map<string, number>();
  const failures = new Map<string, number>();
  const files: FileRow[] = [];
  const repos: RepoScore[] = [];
  const expected: ExpectedResult[] = [];
  const links = { linked: 0, open: 0 };
  const fail = (m: string) => failures.set(failureBucket(m), (failures.get(failureBucket(m)) ?? 0) + 1);

  const names = readdirSync(o.dir).filter((n) => statSync(join(o.dir, n)).isDirectory() && (!o.only || o.only.includes(n))).sort();
  for (const repo of names) {
    const score = emptyScore(repo);
    const base = join(o.dir, repo);
    const decodedByRel = new Map<string, DecodedVi>();
    const rows = new Map<string, FileRow>();
    const paths = walk(base);
    // Class files first: a class wire's type is its private data (lvclassdata.ts).
    const classFiles = new Map<string, string>();
    for (const path of paths) if (/\.lvclass$/i.test(path)) classFiles.set(relative(base, path).split(sep).join('/'), readFileSync(path, 'latin1'));
    const classType = classResolver(classFiles);
    for (const path of paths) {
      const rel = relative(base, path).split(sep).join('/');
      if (XML.test(path)) {
        score.xml++;
        if (xmlWellFormed(readFileSync(path, 'utf8'))) score.xmlWellFormed++;
        continue;
      }
      if (OTHER.test(path)) {
        score.other++;
        continue;
      }
      if (!BINARY.test(path)) continue;
      score.binary++;
      const row: FileRow = { repo, rel, kind: 'other', parsed: false, protected: false, noDiagram: false, heapsOk: false, oldHeap: false,
        decoded: false, translated: false, compiled: false, pure: false, ran: false };
      files.push(row);
      rows.set(rel, row);
      const bytes = new Uint8Array(readFileSync(path));
      let f;
      try {
        f = readRsrc(bytes, { resolveName: LV_PROFILE.resolveName });
      } catch (e) {
        row.error = `container: ${(e as Error).message}`;
        fail(row.error);
        continue;
      }
      row.parsed = true;
      score.parsed++;
      const info = viInfo(f, LV_PROFILE);
      row.kind = info.kind;
      row.version = info.lvVersion;
      score.versions[info.lvVersion] = (score.versions[info.lvVersion] ?? 0) + 1;
      row.protected = info.protected;
      row.noDiagram = info.diagramRemoved;
      if (info.protected) score.protected++;
      if (info.diagramRemoved && info.kind === 'vi') score.noDiagram++;
      row.oldHeap = !!(sectionOf(f, 'FPHc') || sectionOf(f, 'BDHc'));
      if (row.oldHeap) score.oldHeap++;
      try {
        const fp = sectionOf(f, 'FPHb');
        const bd = sectionOf(f, 'BDHb');
        if (fp) readLvHeap(fp.data);
        if (bd) readLvHeap(bd.data);
        row.heapsOk = !!fp;
        if (row.heapsOk) score.heapsOk++;
      } catch (e) {
        row.error = `heap: ${(e as Error).message}`;
        fail(row.error);
      }
      if (info.protected) continue;
      try {
        const warnings: string[] = [];
        const vi = decodeViFile(bytes, { profile: { ...LV_PROFILE, decodeVi: (ff, ctx) => decodeLvVi(ff, { ...ctx, classType }, stats) }, warnings });
        vi.name = rel.split('/').pop()!;
        row.decoded = true;
        score.decoded++;
        row.nodes = countDecoded(vi.diagram);
        if (info.kind === 'vi') decodedByRel.set(rel, vi);
      } catch (e) {
        const m = (e as Error).message;
        row.error = m === OLD_HEAP_MESSAGE ? 'old heap layout (LabVIEW 8.x), not decoded' : `decode: ${m}`;
        fail(row.error);
      }
    }

    // Translate every decoded VI of the repo, with subVI calls resolved among them by file name.
    const vis = [...decodedByRel.values()];
    // A call with a link path goes to that file when it was decoded (same-named VIs in different folders), else by name.
    const relOf = new Map<DecodedVi, string>([...decodedByRel].map(([rel, vi]) => [vi, rel]));
    const linked = (callerRel: string, call: DecodedSubVi): string | undefined =>
      call.linkPath ? linkTarget(callerRel, call.linkPath, decodedByRel.keys()) : undefined;
    const l = linkCallSlots(vis, [], (caller, call) => {
      const p = linked(relOf.get(caller)!, call);
      return p ? decodedByRel.get(p) : undefined;
    });
    links.linked += l.linked;
    links.open += l.open;
    score.vis = vis.length;
    const fileOf = new Map<string, string>();
    const lfpOf = (rel: string) => `${ROOT}/${rel.replace(/\.[A-Za-z]+$/, '')}.lfp`;
    for (const [rel, vi] of decodedByRel) {
      const key = programName(vi.name).toLowerCase();
      if (!fileOf.has(key)) fileOf.set(key, lfpOf(rel));
    }
    const conns = new Map<string, ReturnType<typeof connectorIds>>();
    for (const [rel, vi] of decodedByRel) conns.set(`${ROOT}/${rel.replace(/\.[A-Za-z]+$/, '')}.lfp`, connectorIds(vi));
    const docs = new Map<string, ProgramDoc>();
    const reports = new Map<string, TranslateReport>();
    for (const [rel, vi] of decodedByRel) {
      const row = rows.get(rel)!;
      try {
        const r = translateDecoded(vi, { map: o.map, resolveSubVi: (n, call) => {
          const p = call ? linked(rel, call) : undefined;
          return p ? lfpOf(p) : fileOf.get(programName(n).toLowerCase()) ?? null;
        },
          connectorOf: (p) => conns.get(p) });
        docs.set(`${ROOT}/${rel.replace(/\.[A-Za-z]+$/, '')}.lfp`, r.program);
        reports.set(rel, r.report);
        row.translated = true;
        score.translated++;
        const miss = r.report.unmapped.reduce((s, u) => s + u.count, 0);
        row.mapped = r.report.mapped;
        row.uses = r.report.mapped + miss;
        score.mapped += row.mapped;
        score.uses += row.uses;
        for (const u of r.report.unmapped) unmapped.set(u.name, (unmapped.get(u.name) ?? 0) + u.count);
      } catch (e) {
        row.error = `translate: ${(e as Error).message}`;
        fail(row.error);
      }
    }
    for (const [rel] of reports) {
      const row = rows.get(rel)!;
      const root = `${ROOT}/${rel.replace(/\.[A-Za-z]+$/, '')}.lfp`;
      const c = compile(root, (p) => docs.get(p), reg);
      if (!c.ok) {
        row.error = `compile: ${c.errors[0]?.message ?? 'failed'}`;
        row.blockers = [...new Set(c.errors.map((e) => `${e.program.slice(ROOT.length + 1)}|${e.message.slice(0, 200)}`))];
        fail(row.error);
        continue;
      }
      row.compiled = true;
      score.compiled++;
      row.pure = allPure(root, docs, reg);
      if (!row.pure) continue;
      score.pure++;
      const r = await runProgram(root, docs, reg, {}, timeout);
      row.runStatus = r.status;
      if (r.status === 'ok') {
        row.ran = true;
        score.ran++;
        const n = row.nodes ?? {};
        if (Object.keys(n).some((k) => k !== 'terminal' && k !== 'constant')) score.ranLogic++;
      } else {
        row.error = `run ${r.status}${r.error ? `: ${r.error}` : ''}`;
        fail(row.error);
      }
    }
    for (const ex of (o.expected ?? []).filter((x) => x.repo === repo)) {
      const root = `${ROOT}/${ex.vi.replace(/\.[A-Za-z]+$/, '')}.lfp`;
      const res: ExpectedResult = { case: ex, ran: false, equal: false, notes: [] };
      expected.push(res);
      if (!docs.has(root)) {
        res.notes.push(rows.get(ex.vi)?.error ?? 'The VI was not translated.');
        continue;
      }
      if (!allPure(root, docs, reg)) {
        res.notes.push('Not run: the program holds nodes with effects.');
        continue;
      }
      const r = await runProgram(root, docs, reg, ex.inputs ?? {}, timeout);
      res.ran = r.status === 'ok';
      if (!res.ran) res.notes.push(`The run ended ${r.status}${r.error ? `: ${r.error}` : ''}.`);
      const byLabel = new Map(r.doc.panel.items.map((i) => [i.label, i]));
      for (const label of Object.keys(ex.inputs ?? {})) if (!byLabel.has(label)) res.notes.push(`There is no control "${label}".`);
      for (const [label, want] of Object.entries(ex.expected)) {
        const item = byLabel.get(label);
        const got = item ? r.out.get(`${root}|${item.id}`) : undefined;
        if (!valuesEqual(got, want)) res.notes.push(`${label}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}.`);
      }
      res.equal = res.ran && res.notes.length === 0;
    }
    repos.push(score);
  }
  const total = emptyScore('all');
  for (const s of repos) {
    for (const k of Object.keys(total) as (keyof RepoScore)[]) {
      if (typeof total[k] === 'number') (total as unknown as Record<string, number>)[k] += s[k] as number;
    }
    for (const [v, n] of Object.entries(s.versions)) total.versions[v] = (total.versions[v] ?? 0) + n;
  }
  return { repos, total, files, unmapped, failures, stats, expected, links };
}

/** Top entries of a count map, largest first. */
export function top<K>(m: Map<K, number>, n: number): [K, number][] {
  return [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n);
}

export function primLabel(id: number): string {
  return primName(id) ?? `primitive ${id} (not identified)`;
}
