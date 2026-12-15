// Class private data from synthetic class files (test/fixtures/interop/make-lvvi.ts writes the six-bit text).
//
// LabVIEW is a trademark of National Instruments.
import { describe, expect, it } from 'vitest';
import { binText, classRefDesc, clusterDesc, lvFile, numDesc, typedefDesc, vctpSection } from '../../test/fixtures/interop/make-lvvi';
import { classKey, classPrivateType, classResolver, decodeBinText, privateDataControl } from './lvclassdata';

/** A class file whose private data control holds `fields` (descriptor bytes) in a cluster typedef. */
function classXml(name: string, fields: number[][]): string {
  // Another typedef of the class comes first in the top list, as it can in real files; the reader must skip it.
  const descs = [...fields, typedefDesc([`${name}.lvclass`, 'Other--Cluster.ctl'], clusterDesc([0], 'Other')),
    typedefDesc([`${name}.lvclass`, `${name}.ctl`], clusterDesc(fields.map((_, k) => k), 'Cluster of class private data'))];
  const ctl = lvFile({ VCTP: vctpSection(descs, [descs.length - 2, descs.length - 1]) }, 'LVCC');
  const header = [0x17, 0x00, 0x80, 0x00, 0x00, 0x00, 0x00, 0x02];
  const text = binText(Uint8Array.from([...header, ...ctl])).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return `<?xml version='1.0' encoding='UTF-8'?>\n<LVClass LVVersion="20008000">\n\t<Property Name="NI.LVClass.FlattenedPrivateDataCTL" Type="Bin">${text}</Property>\n</LVClass>\n`;
}

describe('class private data', () => {
  it('decodes the six-bit text: \'!\' is 0, most significant bit first', () => {
    expect(Array.from(decodeBinText('!!!!'))).toEqual([0, 0, 0]);
    expect(Array.from(decodeBinText('````'))).toEqual([255, 255, 255]);
    const bytes = Uint8Array.from([1, 2, 3, 250, 9]);
    expect(Array.from(decodeBinText(binText(bytes)))).toEqual([1, 2, 3, 250, 9]);
    expect(() => decodeBinText('!!~')).toThrow(/outside its alphabet/);
  });

  it('finds the control after the header and reads the private data cluster with its field names', () => {
    const xml = classXml('Motor', [numDesc(0x0a, 'speed'), numDesc(0x03, 'id')]);
    const ctl = privateDataControl(xml)!;
    expect(String.fromCharCode(...ctl.subarray(0, 4))).toBe('RSRC');
    expect(classPrivateType(xml, 'Motor.lvclass')).toEqual({ k: 'record', fields: [{ name: 'speed', type: { k: 'f64' } }, { name: 'id', type: { k: 'i32' } }] });
    expect(classPrivateType(xml, 'Other.lvclass')).toBeUndefined();
    expect(privateDataControl('<LVClass></LVClass>')).toBeUndefined();
  });

  it('resolves nested classes by file name, and a class that holds itself reads as void where it repeats', () => {
    const files = new Map([
      ['a/Motor.lvclass', classXml('Motor', [numDesc(0x0a, 'speed'), classRefDesc(['Lib.lvlib', 'Gear.lvclass'], 'gear')])],
      ['b/Gear.lvclass', classXml('Gear', [numDesc(0x03, 'teeth')])],
      ['c/Loop.lvclass', classXml('Loop', [classRefDesc(['Loop.lvclass'], 'next')])],
    ]);
    const resolve = classResolver(files);
    expect(resolve(['Lib.lvlib', 'Motor.lvclass'])).toEqual({ k: 'record', fields: [{ name: 'speed', type: { k: 'f64' } },
      { name: 'gear', type: { k: 'record', fields: [{ name: 'teeth', type: { k: 'i32' } }] } }] });
    expect(resolve(['Loop.lvclass'])).toEqual({ k: 'record', fields: [{ name: 'next', type: { k: 'void' } }] });
    expect(resolve(['Missing.lvclass'])).toBeUndefined();
    expect(classKey(['X.lvlib', 'Y.LVCLASS'])).toBe('y.lvclass');
  });
});
