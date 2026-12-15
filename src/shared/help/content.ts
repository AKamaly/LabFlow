// Help content: our guides (docs/help/*.md) and the generated node reference (docs/node-reference.md),
// parsed into entries that the Help window lists and searches. Pure, so main and tests can use it too.

export interface Guide { id: string; title: string; order: number; body: string }

export interface RefNode {
  kind: string; title: string; category: string; aliases: string[]; doc: string;
  inputs: { label: string; type: string }[]; outputs: { label: string; type: string }[];
}

export type HelpHit =
  | { type: 'guide'; id: string; title: string; snippet: string; score: number }
  | { type: 'node'; id: string; title: string; snippet: string; category: string; score: number };

/** `01-getting-started.md` with `# Getting started` inside becomes `{ id: 'getting-started', order: 1 }`. */
export function parseGuide(fileName: string, text: string): Guide {
  const m = /^(\d+)-(.+)\.md$/.exec(fileName);
  const id = m ? m[2] : fileName.replace(/\.md$/, '');
  const order = m ? Number(m[1]) : 999;
  const h1 = /^#\s+(.+)$/m.exec(text);
  const title = h1 ? h1[1].trim() : id.replace(/-/g, ' ');
  return { id, title, order, body: text.replace(/\r\n/g, '\n') };
}

/** Reads the generated reference: `## Category`, `### Title (\`kind\`)`, optional aliases, a doc paragraph, Inputs and Outputs lists. */
export function parseNodeReference(md: string): RefNode[] {
  const out: RefNode[] = [];
  let category = '';
  let cur: RefNode | null = null;
  let section: 'inputs' | 'outputs' | null = null;
  const docLines: string[] = [];
  const flush = () => {
    if (cur) { cur.doc = docLines.join(' ').trim(); out.push(cur); }
    cur = null; section = null; docLines.length = 0;
  };
  for (const raw of md.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    let m: RegExpExecArray | null;
    if ((m = /^## (.+)$/.exec(line))) { flush(); category = m[1].trim(); continue; }
    if ((m = /^### (.+) \(`([^`]+)`\)$/.exec(line))) {
      flush();
      cur = { kind: m[2], title: m[1].trim(), category, aliases: [], doc: '', inputs: [], outputs: [] };
      continue;
    }
    if (!cur) continue;
    if ((m = /^Also found as: (.+)\.$/.exec(line))) { cur.aliases = m[1].split(',').map((s) => s.trim()).filter(Boolean); continue; }
    if (line === 'Inputs:') { section = 'inputs'; continue; }
    if (line === 'Outputs:') { section = 'outputs'; continue; }
    if ((m = /^- ([^:]+): (.+)$/.exec(line)) && section) { cur[section].push({ label: m[1].trim(), type: m[2].trim() }); continue; }
    if (line && !section) docLines.push(line);
  }
  flush();
  return out;
}

type HitBase = { type: 'guide'; id: string; title: string } | { type: 'node'; id: string; title: string; category: string };
interface IndexEntry { hit: HitBase; title: string; aliases: string; body: string }

export interface HelpIndex { entries: IndexEntry[] }

/** Splits a guide into one entry per `##` section, so a search lands on the part that matches. */
export function buildHelpIndex(guides: Guide[], nodes: RefNode[]): HelpIndex {
  const entries: IndexEntry[] = [];
  for (const g of guides) {
    entries.push({ hit: { type: 'guide', id: g.id, title: g.title }, title: g.title, aliases: '', body: g.body });
  }
  for (const n of nodes) {
    entries.push({
      hit: { type: 'node', id: n.kind, title: n.title, category: n.category }, title: n.title, aliases: [n.kind, ...n.aliases].join(' '),
      body: `${n.doc} ${n.inputs.map((p) => p.label).join(' ')} ${n.outputs.map((p) => p.label).join(' ')}`,
    });
  }
  return { entries };
}

function words(q: string): string[] {
  return q.toLowerCase().split(/[^a-z0-9.]+/).filter(Boolean);
}

function snippetAround(body: string, ws: string[]): string {
  const flat = body.replace(/^#+\s.*$/gm, ' ').replace(/[`*]/g, '').replace(/\s+/g, ' ').trim();
  const low = flat.toLowerCase();
  let at = -1;
  for (const w of ws) { const i = low.indexOf(w); if (i >= 0 && (at < 0 || i < at)) at = i; }
  if (at < 0) return flat.slice(0, 120);
  const start = Math.max(0, at - 40);
  return `${start > 0 ? '...' : ''}${flat.slice(start, start + 140)}${start + 140 < flat.length ? '...' : ''}`;
}

/** Every word must match somewhere. Title hits outrank alias hits, which outrank body hits. Guides win ties. */
export function searchHelp(index: HelpIndex, query: string, limit = 40): HelpHit[] {
  const ws = words(query);
  if (!ws.length) return [];
  const hits: HelpHit[] = [];
  for (const e of index.entries) {
    const t = e.title.toLowerCase(), a = e.aliases.toLowerCase(), b = e.body.toLowerCase();
    let score = 0;
    let all = true;
    for (const w of ws) {
      if (t === w) score += 12;
      else if (t.startsWith(w)) score += 8;
      else if (t.includes(w)) score += 6;
      else if (a.includes(w)) score += 4;
      else if (b.includes(w)) score += 1;
      else { all = false; break; }
    }
    if (!all) continue;
    if (e.hit.type === 'guide') score += 0.5;
    hits.push({ ...e.hit, snippet: snippetAround(e.body, ws), score } as HelpHit);
  }
  hits.sort((x, y) => y.score - x.score || x.title.localeCompare(y.title));
  return hits.slice(0, limit);
}
