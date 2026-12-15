import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { registerAll } from '../../engine/nodes';
import { NodeRegistry } from '../../engine/registry';
import { describe as describeCatalog } from '../../shared/catalog';
import { parseGuide, parseNodeReference } from '../../shared/help/content';
import { ContextHelp } from './ContextHelp';
import { ExamplesBrowser } from './ExamplesBrowser';
import { HelpWindow } from './HelpWindow';
import { shownTarget, useHelp } from './store';

const root = resolve(__dirname, '../../..');
const reg = new NodeRegistry();
registerAll(reg);
const metas = describeCatalog(reg);
const catalog = { get: (k: string) => metas.find((m) => m.kind === k) };
const guides = ['01-getting-started.md', '04-structures.md'].map((f) => parseGuide(f, readFileSync(join(root, 'docs/help', f), 'utf8')));
const nodes = parseNodeReference(readFileSync(join(root, 'docs/node-reference.md'), 'utf8'));
const examples = JSON.parse(readFileSync(join(root, 'examples/index.json'), 'utf8'));
const noop = () => {};

describe('Context Help', () => {
  it('shows title, ports with types, doc and pack for a node', () => {
    const html = renderToStaticMarkup(h(ContextHelp, { target: { kind: 'node', nodeKind: 'num.add' }, catalog, locked: false, onToggleLock: noop, onClose: noop }));
    expect(html).toContain('>Add<');
    expect(html).toContain('Core pack');
    expect(html).toContain('Inputs');
    expect(html).toContain('Outputs');
    expect(html).toContain('Lock');
  });
  it('shows the type of a hovered wire, and the idle hint with no target', () => {
    expect(renderToStaticMarkup(h(ContextHelp, { target: { kind: 'wire', type: { k: 'string' } }, catalog, locked: false, onToggleLock: noop, onClose: noop }))).toContain('text');
    expect(renderToStaticMarkup(h(ContextHelp, { target: null, catalog, locked: false, onToggleLock: noop, onClose: noop }))).toContain('Hover a node');
  });
  it('says Unlock and marks the panel when locked', () => {
    const html = renderToStaticMarkup(h(ContextHelp, { target: null, catalog, locked: true, onToggleLock: noop, onClose: noop }));
    expect(html).toContain('Unlock');
    expect(html).toContain('data-locked="true"');
  });
});

describe('Context Help store', () => {
  it('lock keeps the target while the pointer moves', () => {
    const s = useHelp.getState();
    s.setHover({ kind: 'node', nodeKind: 'num.add' });
    s.toggleContext();
    useHelp.getState().toggleLock();
    useHelp.getState().setHover({ kind: 'node', nodeKind: 'num.sub' });
    expect(shownTarget(useHelp.getState())).toEqual({ kind: 'node', nodeKind: 'num.add' });
    useHelp.getState().toggleLock();
    expect(shownTarget(useHelp.getState())).toEqual({ kind: 'node', nodeKind: 'num.sub' });
    useHelp.getState().closeContext();
    expect(useHelp.getState().contextOpen).toBe(false);
  });
});

describe('Help window', () => {
  it('lists guides and node categories, and opens the first guide', () => {
    const html = renderToStaticMarkup(h(HelpWindow, { guides, nodes, onClose: noop }));
    expect(html).toContain('Getting started');
    expect(html).toContain('Node reference');
    expect(html).toContain('Math');
    expect(html).toContain('Your first program');
  });
  it('shows search results across guides and nodes', () => {
    const html = renderToStaticMarkup(h(HelpWindow, { guides, nodes, initialQuery: 'sine', onClose: noop }));
    expect(html).toContain('Sine Wave');
    expect(html).toContain('Search results');
  });
  it('opens a node entry when asked', () => {
    const html = renderToStaticMarkup(h(HelpWindow, { guides, nodes, initialSelection: 'num.add', onClose: noop }));
    expect(html).toContain('help-node');
    expect(html).toContain('<code>num.add</code>');
  });
});

describe('Examples browser', () => {
  it('shows every example as a card', () => {
    const html = renderToStaticMarkup(h(ExamplesBrowser, { examples, onOpen: noop, onClose: noop }));
    expect(html.match(/data-testid="example-card"/g)?.length).toBe(examples.length);
    expect(html).toContain('copies it to');
  });
  it('starts filtered when given a tag', () => {
    const html = renderToStaticMarkup(h(ExamplesBrowser, { examples, onOpen: noop, onClose: noop, initialTags: ['instruments'] }));
    const n = examples.filter((e: { tags: string[] }) => e.tags.includes('instruments')).length;
    expect(html.match(/data-testid="example-card"/g)?.length).toBe(n);
  });
});
