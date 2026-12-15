// XML nodes: parse, query, build, read and write files, and their error codes.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isVariant, toPlainValue } from '../../shared/types/variant';
import { resolvePorts } from '../registry';
import { runAsync, testRegistry } from './test-helpers';
import { XML_ELEMENT } from './xml';

const ok = (r: Record<string, any>) => {
  expect(r.errOut?.status, r.errOut?.source).toBe(false);
  return r;
};
const XML = '<cfg version="2"><dmm id="d1"><range>10</range></dmm><dmm id="d2"><range>100.5</range></dmm><name>Bench &amp; A</name></cfg>';

describe('XML nodes', () => {
  it('Parse XML gives an element record with variant children', async () => {
    const r = ok(await runAsync('xml.parse', { text: XML }));
    expect(r.element.name).toBe('cfg');
    expect(r.element.attributes).toEqual([{ name: 'version', value: '2' }]);
    expect(r.element.children).toHaveLength(3);
    expect(isVariant(r.element.children[0])).toBe(true);
    expect(r.element.children[0].type).toEqual(XML_ELEMENT);
    expect(r.element.children[0].value.attributes).toEqual([{ name: 'id', value: 'd1' }]);
    // The tree crosses a process boundary as plain data.
    expect(JSON.parse(JSON.stringify(toPlainValue(r.element))).children[2].value.text).toBe('Bench & A');
    const bad = await runAsync('xml.parse', { text: '<a><b></a>' });
    expect(bad.errOut).toMatchObject({ status: true, code: 6151 });
    expect(bad.errOut.source).toContain('line 1');
  });

  it('Query XML takes text or an element and gives text, number and elements', async () => {
    const q = ok(await runAsync('xml.query', { xml: XML, path: "/cfg/dmm[@id='d2']/range" }));
    expect(q).toMatchObject({ found: true, count: 1, text: '100.5', number: 100.5, texts: ['100.5'] });
    expect(q.elements[0].name).toBe('range');
    const el = ok(await runAsync('xml.parse', { text: XML })).element;
    const q2 = ok(await runAsync('xml.query', { xml: el, path: '//range' }));
    expect(q2.texts).toEqual(['10', '100.5']);
    const attr = ok(await runAsync('xml.query', { xml: el, path: '/cfg/@version' }));
    expect(attr).toMatchObject({ text: '2', number: 2, elements: [] });
    // A child element from a query works as the start of a relative path.
    const sub = ok(await runAsync('xml.query', { xml: q2.elements[1], path: 'text()' }));
    expect(sub.text).toBe('100.5');
    const none = ok(await runAsync('xml.query', { xml: XML, path: '/cfg/psu' }));
    expect(none).toMatchObject({ found: false, count: 0, text: '' });
    expect(Number.isNaN(none.number)).toBe(true);
    const badPath = await runAsync('xml.query', { xml: XML, path: '/cfg/[' });
    expect(badPath.errOut).toMatchObject({ status: true, code: 6152 });
    const badXml = await runAsync('xml.query', { xml: '<a>', path: '/a' });
    expect(badXml.errOut).toMatchObject({ status: true, code: 6151 });
  });

  it('Build XML escapes and maps records; a parsed element round-trips', async () => {
    const t = ok(await runAsync('xml.format', { value: { '@serial': 'A<1>', note: 'x & "y"', readings: [1, 2] }, root: 'unit' }, { pretty: false, declaration: false }));
    expect(t.text).toBe('<unit serial="A&lt;1&gt;"><note>x &amp; "y"</note><readings>1</readings><readings>2</readings></unit>');
    const el = ok(await runAsync('xml.parse', { text: XML })).element;
    const back = ok(await runAsync('xml.format', { value: el }, { pretty: false, declaration: false }));
    expect(back.text).toBe(XML);
    const bad = await runAsync('xml.format', { value: { 'a b': 1 } });
    expect(bad.errOut).toMatchObject({ status: true, code: 6153 });
    const ctl = await runAsync('xml.format', { value: { a: 'bell\u0007' } });
    expect(ctl.errOut.source).toContain('U+0007');
  });

  it('Write XML File then Read XML File', async () => {
    const d = mkdtempSync(join(tmpdir(), 'lf-xml-'));
    const w = ok(await runAsync('xml.writeFile', { path: 'out/station.xml', value: { '@id': 'S1', dmm: { addr: 'GPIB0::22' } }, root: 'station' }, {}, { programDir: d }));
    expect(w.path).toBe(join(d, 'out', 'station.xml'));
    const text = readFileSync(w.path, 'utf8');
    expect(text).toBe('<?xml version="1.0" encoding="UTF-8"?>\n<station id="S1">\n  <dmm>\n    <addr>GPIB0::22</addr>\n  </dmm>\n</station>\n');
    const r = ok(await runAsync('xml.readFile', { path: 'out/station.xml' }, {}, { programDir: d }));
    expect(r.text).toBe(text);
    expect(r.element.attributes).toEqual([{ name: 'id', value: 'S1' }]);
    const missing = await runAsync('xml.readFile', { path: join(d, 'none.xml') });
    expect(missing.errOut).toMatchObject({ status: true, code: 6154 });
    writeFileSync(join(d, 'bad.xml'), '<a>');
    const bad = await runAsync('xml.readFile', { path: join(d, 'bad.xml') });
    expect(bad.errOut).toMatchObject({ status: true, code: 6151 });
  });

  it('ports resolve with an XML text constant wired', () => {
    const def = testRegistry().get('xml.query')!;
    const r = resolvePorts(def, {}, { xml: { k: 'string' }, path: { k: 'string' } });
    expect(r).toMatchObject({ outputs: [{ id: 'found' }, { id: 'count' }, { id: 'text' }, { id: 'number' }, { id: 'texts' }, { id: 'elements' }, { id: 'errOut' }] });
  });
});
