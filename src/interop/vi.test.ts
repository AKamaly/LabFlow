import { describe, expect, it, vi as spy } from 'vitest';
import { makeRsrc } from '../../test/fixtures/interop/make-rsrc';
import { InteropError, type Cursor } from './bytes';
import { EMPTY_PROFILE, activeProfile, knownFlagDetector, setActiveProfile, type InteropProfile } from './format';
import { readRsrc } from './rsrc';
import { PROTECTED_MESSAGE, readDiagramHeap, readLlb, readPanelHeap, viInfo } from './vi';

// Every block type, code and flag below is synthetic, invented for these tests.
const file = (blocks: { type: string; data: number[] }[], fileType = 'SYN1') =>
  readRsrc(makeRsrc({ fileType, creator: 'LFTS', blocks: blocks.map((b) => ({ type: b.type, sections: [{ id: 0, data: Uint8Array.from(b.data) }] })) }));

const next = spy.fn((c: Cursor) => ({ op: 'leaf' as const, classId: c.u8() }));
const SYNTH: InteropProfile = {
  id: 'synthetic-test',
  fileKinds: { SYN1: 'vi', SYN2: 'ctl', SYN3: 'llb' },
  lvVersion: (f) => (f.blocks.some((b) => b.type === 'VERS') ? '99.1' : undefined),
  protection: knownFlagDetector([{ name: 'lock bit', block: 'FLAG', offset: 1, mask: 0x04 }]),
  diagramRemoved: (f) => f.blocks.some((b) => b.type === 'NODG'),
  heap: { id: 'synthetic', compression: 'none', framing: { next }, classes: { 7: { name: 'thing' } } },
  heapBlocks: { panel: 'PANL', diagram: 'DIAG' },
  llb: (f) => f.blocks.filter((b) => b.type === 'MEMB').map((b, i) => ({ name: `m${i}.syn`, bytes: b.sections[0].data })),
};

describe('viInfo', () => {
  it('with the shipped empty profile: kind other, version unknown, protection unknown and not treated as protected', () => {
    expect(activeProfile()).toBe(EMPTY_PROFILE);
    const info = viInfo(file([{ type: 'FLAG', data: [0, 0xff] }]));
    expect(info).toEqual({ kind: 'other', lvVersion: 'unknown', protected: false, protection: 'unknown', diagramRemoved: false });
  });

  it('maps the file type code to a kind through the profile', () => {
    expect(viInfo(file([{ type: 'XXXX', data: [] }], 'SYN2'), SYNTH).kind).toBe('ctl');
    expect(viInfo(file([{ type: 'XXXX', data: [] }], 'NOPE'), SYNTH).kind).toBe('other');
  });

  it('detects protection only from a known flag', () => {
    expect(viInfo(file([{ type: 'FLAG', data: [0, 0x04] }]), SYNTH)).toMatchObject({ protected: true, protection: 'protected' });
    expect(viInfo(file([{ type: 'FLAG', data: [0, 0x03] }]), SYNTH)).toMatchObject({ protected: false, protection: 'unprotected' });
    expect(viInfo(file([{ type: 'OTHR', data: [0xff] }]), SYNTH)).toMatchObject({ protected: false, protection: 'unknown' });
    expect(viInfo(file([{ type: 'FLAG', data: [0] }]), SYNTH)).toMatchObject({ protected: false, protection: 'unknown' });
  });

  it('detects a removed diagram and reads the version through hooks', () => {
    expect(viInfo(file([{ type: 'NODG', data: [] }, { type: 'VERS', data: [] }]), SYNTH)).toMatchObject({ diagramRemoved: true, lvVersion: '99.1' });
  });

  it('passes icon and connector hooks through', () => {
    const rgba = new Uint8Array(32 * 32 * 4);
    const p: InteropProfile = { ...SYNTH, icon: () => ({ w: 32, h: 32, rgba }), connector: () => ({ pattern: 4, terminals: [{ index: 0, dir: 'in', required: true }] }) };
    const info = viInfo(file([{ type: 'XXXX', data: [] }]), p);
    expect(info.icon?.rgba).toBe(rgba);
    expect(info.connector?.terminals).toHaveLength(1);
  });

  it('uses the active profile when none is passed', () => {
    setActiveProfile(SYNTH);
    try {
      expect(viInfo(file([{ type: 'XXXX', data: [] }])).kind).toBe('vi');
    } finally {
      setActiveProfile(EMPTY_PROFILE);
    }
  });
});

describe('readDiagramHeap', () => {
  it('refuses a protected VI with the plain message and never reads its heap', () => {
    next.mockClear();
    const f = file([{ type: 'FLAG', data: [0, 0x04] }, { type: 'DIAG', data: [7, 7] }]);
    expect(() => readDiagramHeap(f, SYNTH)).toThrow(new InteropError(PROTECTED_MESSAGE));
    expect(PROTECTED_MESSAGE).toBe('This VI is password protected. Import it as a bridge-only stub, or ask its owner for an unprotected copy.');
    expect(next).not.toHaveBeenCalled();
  });

  it('refuses a VI saved without its diagram', () => {
    expect(() => readDiagramHeap(file([{ type: 'NODG', data: [] }, { type: 'DIAG', data: [7] }]), SYNTH)).toThrow(/without its diagram/);
  });

  it('reads the diagram and panel heaps through the profile', () => {
    const f = file([{ type: 'FLAG', data: [0, 0] }, { type: 'DIAG', data: [7, 8] }, { type: 'PANL', data: [7] }]);
    expect(readDiagramHeap(f, SYNTH).children.map((n) => n.classId)).toEqual([7, 8]);
    expect(readPanelHeap(f, SYNTH).children).toHaveLength(1);
  });

  it('says plainly when the heap block is missing or not yet known', () => {
    expect(() => readDiagramHeap(file([{ type: 'XXXX', data: [] }]), SYNTH)).toThrow(/has no diagram heap block \(DIAG\)/);
    expect(() => readDiagramHeap(file([{ type: 'XXXX', data: [] }]))).toThrow(/pending licensed fixtures/);
  });
});

describe('readLlb', () => {
  it('lists members through the profile hook', () => {
    const f = file([{ type: 'MEMB', data: [1] }, { type: 'MEMB', data: [2, 3] }], 'SYN3');
    expect(readLlb(f, SYNTH)).toEqual([{ name: 'm0.syn', bytes: Uint8Array.of(1) }, { name: 'm1.syn', bytes: Uint8Array.of(2, 3) }]);
  });

  it('refuses with a plain message under the empty profile', () => {
    expect(() => readLlb(file([{ type: 'MEMB', data: [1] }]))).toThrow(/pending licensed fixtures/);
  });
});
