import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NodeRegistry, renderNodeReference } from '../../engine/registry';
import { registerAll } from '../../engine/nodes';
import { structureKindIds } from '../../engine/structures/kinds';
import { describe as describeCatalog } from '../catalog';
import { buildHelpIndex, parseGuide, parseNodeReference, searchHelp } from './content';
import { contextForTarget } from './context';
import { allTags, filterExamples, subprogramPaths } from './examples';
import { parseMarkdown } from './markdown';
import { newProgram } from '../model/schema';

const root = resolve(__dirname, '../../..');
const reg = new NodeRegistry();
registerAll(reg);
const metas = describeCatalog(reg);
const catalog = { get: (k: string) => metas.find((m) => m.kind === k) };
const referenceFile = readFileSync(join(root, 'docs/node-reference.md'), 'utf8');

describe('node reference', () => {
  it('every node kind has a non-empty doc and appears in the generated reference', () => {
    const generated = renderNodeReference(reg);
    for (const def of reg.list()) {
      expect(def.doc.trim().length, `${def.kind} doc`).toBeGreaterThan(10);
      expect(generated, `${def.kind} in generated reference`).toContain(`(\`${def.kind}\`)`);
      expect(referenceFile, `${def.kind} in docs/node-reference.md (run node scripts/node-reference.mjs)`).toContain(`(\`${def.kind}\`)`);
    }
  });

  it('parses the reference into one entry per node with ports', () => {
    const nodes = parseNodeReference(referenceFile);
    // Registry nodes plus the structure kinds the compiler builds (scripts/node-reference.mjs adds those).
    const structureKinds = structureKindIds().filter((k) => !reg.get(k));
    expect(nodes.length).toBe(reg.list().length + structureKinds.length);
    const add = nodes.find((n) => n.kind === 'num.add')!;
    expect(add.title).toBe('Add');
    expect(add.category).toBe('Math');
    expect(add.doc.length).toBeGreaterThan(20);
    expect(add.inputs.map((p) => p.label)).toEqual(['a', 'b']);
    expect(add.outputs.length).toBe(1);
    expect(nodes.find((n) => n.kind === 'conv.bytesToText')!.aliases).toContain('decode');
  });
});

describe('guides', () => {
  const files = readdirSync(join(root, 'docs/help')).filter((f) => f.endsWith('.md')).sort();
  const guides = files.map((f) => parseGuide(f, readFileSync(join(root, 'docs/help', f), 'utf8')));

  it('has the ten guides from the plan', () => {
    expect(guides.map((g) => g.title)).toEqual(['Getting started', 'Panels', 'Diagrams', 'Structures', 'Debugging', 'Instruments', 'Data files', 'Reports', 'Packs', 'TestFlow Agent']);
    expect(guides.map((g) => g.id)).toContain('testflow-agent');
  });

  it('uses our own words: no em dashes and no NI product names', () => {
    for (const g of guides) {
      expect(g.body, g.id).not.toMatch(/—/);
      expect(g.body, g.id).not.toMatch(/LabVIEW|\bVIs?\b|\bNI\b|National Instruments|Front Panel|Block Diagram|Quick Drop/);
    }
  });
});

describe('search', () => {
  const guides = readdirSync(join(root, 'docs/help')).sort().map((f) => parseGuide(f, readFileSync(join(root, 'docs/help', f), 'utf8')));
  const index = buildHelpIndex(guides, parseNodeReference(referenceFile));

  it('finds a node by title, alias and doc text, and a guide by its words', () => {
    expect(searchHelp(index, 'add')[0].title).toBe('Add');
    expect(searchHelp(index, 'sine').some((h) => h.type === 'node' && h.id === 'sig.sine')).toBe(true);
    expect(searchHelp(index, 'shift register').some((h) => h.type === 'guide' && h.id === 'structures')).toBe(true);
    expect(searchHelp(index, 'sqlite').some((h) => h.type === 'guide' && h.id === 'data-files')).toBe(true);
    expect(searchHelp(index, 'sqlite').some((h) => h.type === 'node')).toBe(true);
  });

  it('needs every word to match and gives nothing for an empty or unknown query', () => {
    expect(searchHelp(index, '')).toEqual([]);
    expect(searchHelp(index, 'zzzqqq')).toEqual([]);
    expect(searchHelp(index, 'sine zzzqqq')).toEqual([]);
  });

  it('puts a title match above a body match, with a snippet', () => {
    const hits = searchHelp(index, 'debugging');
    expect(hits[0]).toMatchObject({ type: 'guide', id: 'debugging' });
    expect(searchHelp(index, 'probe')[0]).toMatchObject({ type: 'guide', id: 'debugging' });
    expect(hits.every((h) => h.snippet.length > 0)).toBe(true);
  });
});

describe('markdown', () => {
  it('reads headings, lists, code and inline marks', () => {
    const blocks = parseMarkdown('# Title\n\nSome `code` and **bold** text\ncontinued.\n\n1. one\n2. two\n\n- a\n- b\n\n```\nx = 1\n```\n');
    expect(blocks[0]).toEqual({ t: 'heading', level: 1, text: 'Title', id: 'title' });
    expect(blocks[1]).toMatchObject({ t: 'paragraph' });
    expect((blocks[1] as { inline: { t: string }[] }).inline.map((i) => i.t)).toEqual(['text', 'code', 'text', 'bold', 'text']);
    expect(blocks[2]).toMatchObject({ t: 'list', ordered: true });
    expect(blocks[3]).toMatchObject({ t: 'list', ordered: false });
    expect(blocks[4]).toEqual({ t: 'code', text: 'x = 1' });
  });

  it('never produces raw html', () => {
    const [b] = parseMarkdown('<script>alert(1)</script>');
    expect(b).toMatchObject({ t: 'paragraph', inline: [{ t: 'text', text: '<script>alert(1)</script>' }] });
  });
});

describe('context help', () => {
  it('shows a node with title, ports and types, doc and pack', () => {
    const v = contextForTarget({ kind: 'node', nodeKind: 'instr.queryNumber' }, catalog);
    expect(v).toMatchObject({ kind: 'node', title: 'Query Number', pack: 'core', category: 'Instruments' });
    if (v?.kind !== 'node') throw new Error('expected a node');
    expect(v.inputs.map((p) => p.label)).toContain('command');
    expect(v.outputs.some((p) => p.type === 'number')).toBe(true);
    expect(v.doc.length).toBeGreaterThan(20);
  });

  it('uses the node label when the user renamed it, and the default ports of a dynamic node', () => {
    const v = contextForTarget({ kind: 'node', nodeKind: 'rec.bundle', label: 'Summary' }, catalog);
    expect(v).toMatchObject({ kind: 'node', title: 'Summary', dynamic: true });
  });

  it('describes built-in structures and constants, and says so for an unknown kind', () => {
    expect(contextForTarget({ kind: 'node', nodeKind: 'loop.while' }, catalog)).toMatchObject({ kind: 'builtin', title: 'While Loop' });
    expect(contextForTarget({ kind: 'node', nodeKind: 'const' }, catalog)).toMatchObject({ kind: 'builtin', title: 'Constant' });
    expect(contextForTarget({ kind: 'node', nodeKind: 'nope.x' }, catalog)).toEqual({ kind: 'unknown', nodeKind: 'nope.x' });
    expect(contextForTarget(null, catalog)).toBeNull();
  });

  it('describes a wire by its type', () => {
    expect(contextForTarget({ kind: 'wire', type: { k: 'f64' } }, catalog)).toMatchObject({ kind: 'wire', typeText: 'number', wireClass: 'number' });
    expect(contextForTarget({ kind: 'wire', type: { k: 'array', of: { k: 'string' } } }, catalog)).toMatchObject({ kind: 'wire', typeText: 'list of text' });
    expect(contextForTarget({ kind: 'wire', type: null }, catalog)).toMatchObject({ kind: 'wire', wireClass: 'unknown' });
  });
});

describe('examples helpers', () => {
  const list = [
    { path: 'a.lfp', title: 'Add two numbers', tags: ['basics'], description: 'Adds.' },
    { path: 'b.lfp', title: 'Sine wave', tags: ['signals', 'graphs'], description: 'A tone on a graph.' },
    { path: 'c.lfp', title: 'FFT', tags: ['signals'], description: 'Spectrum of a tone.' },
  ];
  it('lists tags, filters by tag and by query', () => {
    expect(allTags(list)).toEqual(['basics', 'graphs', 'signals']);
    expect(filterExamples(list, '', ['signals']).map((e) => e.path)).toEqual(['b.lfp', 'c.lfp']);
    expect(filterExamples(list, 'tone', ['signals', 'graphs']).map((e) => e.path)).toEqual(['b.lfp']);
    expect(filterExamples(list, 'spectrum', []).map((e) => e.path)).toEqual(['c.lfp']);
    expect(filterExamples(list, '', [])).toHaveLength(3);
  });
  it('finds subprograms in nested frames', () => {
    const doc = newProgram('X');
    doc.diagram.nodes.push({ id: 'L', kind: 'loop.for', x: 0, y: 0, config: {}, frames: [{ id: 'f', diagram: { nodes: [{ id: 's', kind: 'sub', x: 0, y: 0, config: { path: 'k.lfp' } }], wires: [], notes: [] } }] });
    expect(subprogramPaths(doc)).toEqual(['k.lfp']);
  });
});
