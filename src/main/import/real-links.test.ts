// The importer on real-format files (written by our own writer, test/fixtures/interop/make-lvvi.ts): it follows
// what the files link to, as the public-set harness does (FORMAT-NOTES 3.9 and section 5). No NI file is used.
//
// LabVIEW is a trademark of National Instruments.
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { classRefDesc, diagramHeap, dthpSection, heapSection, leaf, linkSection, list, lvclassXml, lvFile, noPasswordSection, numDesc,
  vctpSection, type HNode } from '../../../test/fixtures/interop/make-lvvi';
import { C, T } from '../../interop/lvnames';
import { LV_PROFILE } from '../../interop/lvprofile';
import { parseProgram } from '../../shared/model/schema';
import { planFromLabview } from './index';

const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));

/** A panel with one control whose type is top-level type 1. */
function panel(label: string): Uint8Array {
  const holder: HNode = { tag: T.object, cls: C.panelObject, uid: 5, kids: [
    { tag: T.dataObject, cls: 8, uid: 6, kids: [leaf(T.flags, [0]), { tag: T.labelObj, cls: 10, uid: 7, kids: [leaf(T.text, ascii(label))] }] },
    leaf(T.typeIndex, [1])] };
  return heapSection([{ tag: T.object, cls: 1, uid: 1, kids: [list(T.nodeList, [holder])] }]);
}

/** A subVI call with no terminals, labelled with the callee's file name. */
const call = (uid: number, name: string): HNode => ({ tag: T.object, cls: C.subVi, uid, kids: [
  { tag: T.labelObj, cls: 10, uid: uid + 1, kids: [leaf(T.text, ascii(name))] }] });

function viFile(o: { nodes?: HNode[]; links?: Uint8Array; panelLinks?: Uint8Array; descs?: number[][] }): Uint8Array {
  const descs = o.descs ?? [numDesc(0x0a)];
  const sections: Record<string, Uint8Array> = { BDPW: noPasswordSection(), FPHb: panel('motor'), BDHb: diagramHeap({ nodes: o.nodes ?? [] }),
    VCTP: vctpSection(descs, [0]), DTHP: dthpSection(1) };
  if (o.links) sections['LIbd'] = o.links;
  if (o.panelLinks) sections['LIfp'] = o.panelLinks;
  return lvFile(sections);
}

let dir = '';
afterEach(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
  dir = '';
});

async function put(rel: string, data: Uint8Array | string): Promise<void> {
  await mkdir(dirname(join(dir, rel)), { recursive: true });
  await writeFile(join(dir, rel), data);
}

describe('importing real files follows their links', () => {
  it('imports the subVI a call links to, not a same-named VI elsewhere, and types a class wire from its class file', async () => {
    dir = await mkdtemp(join(tmpdir(), 'lf-reallinks-'));
    await put('Main.vi', viFile({
      nodes: [call(40, 'Q.vi')],
      links: linkSection([{ name: 'Q.vi', path: ['', 'Utility', 'Q.vi'] }]),
      panelLinks: linkSection([{ name: 'Motor.lvclass', path: ['', 'Classes', 'Motor.lvclass'] }]),
      descs: [classRefDesc(['Motor.lvclass'], 'motor')],
    }));
    await put('Utility/Q.vi', viFile({}));
    await put('Other/Q.vi', viFile({}));
    await put('Classes/Motor.lvclass', lvclassXml('Motor', [numDesc(0x0a, 'speed'), numDesc(0x03, 'id')]));

    const plan = await planFromLabview(join(dir, 'Main.vi'), { profile: LV_PROFILE });
    expect([...plan.files.keys()].filter((f) => f.endsWith('.lfp')).sort()).toEqual(['Main.lfp', 'Utility/Q.lfp']);
    const parsed = parseProgram(plan.files.get('Main.lfp')!);
    if (!parsed.ok) throw new Error('Main.lfp does not parse');
    const main = parsed.doc;
    expect(main.diagram.nodes.find((n) => n.kind === 'sub')?.config['path']).toBe('Utility/Q.lfp');
    expect(main.panel.items[0].type).toEqual({ k: 'record', fields: [{ name: 'speed', type: { k: 'f64' } }, { name: 'id', type: { k: 'i32' } }] });
  });

  it('does not follow a link out of the imported folder', async () => {
    dir = await mkdtemp(join(tmpdir(), 'lf-reallinks-'));
    await put('app/Main.vi', viFile({ nodes: [call(40, 'Q.vi')], links: linkSection([{ name: 'Q.vi', path: ['', '', 'lib', 'Q.vi'] }]) }));
    await put('lib/Q.vi', viFile({}));
    const plan = await planFromLabview(join(dir, 'app', 'Main.vi'), { profile: LV_PROFILE });
    expect([...plan.files.keys()].filter((f) => f.endsWith('.lfp'))).toEqual(['Main.lfp']);
  });
});
