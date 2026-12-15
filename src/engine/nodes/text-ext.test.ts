import { describe, expect, it } from 'vitest';
import { NodeRegistry, parseConfig, resolvePorts } from '../registry';
import { registerAll } from './index';
import { run } from './test-helpers';

describe('text nodes (more)', () => {
  it('str.search gives the index and found, from an offset', () => {
    expect(run('str.search', { text: 'abcabc', find: 'bc' })).toEqual({ index: 1, found: true });
    expect(run('str.search', { text: 'abcabc', find: 'bc', offset: 2 })).toEqual({ index: 4, found: true });
    expect(run('str.search', { text: 'abc', find: 'x' })).toEqual({ index: -1, found: false });
    expect(run('str.search', { text: 'abc', find: '' })).toEqual({ index: 0, found: true });
  });
  it('str.substring counts characters and cuts short', () => {
    expect(run('str.substring', { text: 'hello', offset: 1, length: 3 })).toEqual({ value: 'ell' });
    expect(run('str.substring', { text: 'hello', offset: 3 })).toEqual({ value: 'lo' });
    expect(run('str.substring', { text: 'hello', offset: 3, length: 99 })).toEqual({ value: 'lo' });
    expect(run('str.substring', { text: 'hello', offset: 9, length: 1 })).toEqual({ value: '' });
    expect(run('str.substring', { text: 'a\u{1F600}b', offset: 1, length: 1 })).toEqual({ value: '\u{1F600}' });
  });
  it('str.pad left and right', () => {
    expect(run('str.pad', { text: '7', width: 3 }, { side: 'left', char: '0' })).toEqual({ value: '007' });
    expect(run('str.pad', { text: 'ab', width: 5 }, { side: 'right' })).toEqual({ value: 'ab   ' });
    expect(run('str.pad', { text: 'abcdef', width: 3 }, {})).toEqual({ value: 'abcdef' });
    expect(() => run('str.pad', { text: 'a', width: 3 }, { char: 'ab' })).toThrow(/bad config: char/);
  });
  it('str.repeat', () => {
    expect(run('str.repeat', { text: 'ab', count: 3 })).toEqual({ value: 'ababab' });
    expect(run('str.repeat', { text: 'ab', count: 0 })).toEqual({ value: '' });
    expect(run('str.repeat', { text: 'ab', count: -2 })).toEqual({ value: '' });
    expect(() => run('str.repeat', { text: 'abcdefghij', count: 1e9 })).toThrow(/too long/);
  });
  it('charCode and fromCharCode', () => {
    expect(run('str.charCode', { text: 'A' })).toEqual({ code: 65 });
    expect(run('str.charCode', { text: 'abc', index: 2 })).toEqual({ code: 99 });
    expect(run('str.charCode', { text: 'abc', index: 5 })).toEqual({ code: -1 });
    expect(run('str.charCode', { text: '\u{1F600}' })).toEqual({ code: 0x1f600 });
    expect(run('str.fromCharCode', { code: 66 })).toEqual({ value: 'B' });
    expect(run('str.fromCharCode', { code: 0x1f600 })).toEqual({ value: '\u{1F600}' });
    expect(() => run('str.fromCharCode', { code: -1 })).toThrow(/not a valid character code/);
    expect(() => run('str.fromCharCode', { code: 0xd800 })).toThrow(/not a valid character code/);
  });
  it('str.replaceAll uses a regular expression', () => {
    expect(run('str.replaceAll', { text: 'a1b22c' }, { pattern: '\\d+', replacement: '#' })).toEqual({ value: 'a#b#c' });
    expect(run('str.replaceAll', { text: 'John Smith' }, { pattern: '(\\w+) (\\w+)', replacement: '$2, $1' })).toEqual({ value: 'Smith, John' });
    expect(run('str.replaceAll', { text: 'AbA' }, { pattern: 'a', replacement: 'x', flags: 'i' })).toEqual({ value: 'xbx' });
    expect(() => run('str.replaceAll', { text: 'a' }, { pattern: '(' })).toThrow(/bad config: pattern/);
    expect(() => run('str.replaceAll', { text: 'a' }, { pattern: 'a', flags: 'q' })).toThrow(/bad config: flags/);
  });
  it('str.scan reads typed values from a printf-style pattern', () => {
    expect(run('str.scan', { text: 'V=3.30 I=0.12' }, { pattern: 'V=%f I=%f' })).toEqual({ out0: 3.3, out1: 0.12, ok: true });
    expect(run('str.scan', { text: 'id 42 name bob 1f' }, { pattern: 'id %d name %s %x' })).toEqual({ out0: 42, out1: 'bob', out2: 31, ok: true });
    expect(run('str.scan', { text: 'x=+3.3E+00,' }, { pattern: 'x=%e,' })).toEqual({ out0: 3.3, ok: true });
    expect(run('str.scan', { text: 'nothing' }, { pattern: 'V=%f' })).toEqual({ out0: 0, ok: false });
    expect(run('str.scan', { text: '100%' }, { pattern: '%d%%' })).toEqual({ out0: 100, ok: true });
    expect(run('str.scan', { text: 'a,b' }, { pattern: '%s,%s' })).toEqual({ out0: 'a', out1: 'b', ok: true });
  });
  it('str.scan ports are typed per specifier', () => {
    const reg = new NodeRegistry();
    registerAll(reg);
    const r = resolvePorts(reg.get('str.scan')!, { pattern: 'a %d b %f c %s d %x' }, { text: { k: 'string' } });
    expect(r).toMatchObject({ outputs: [
      { id: 'out0', type: { k: 'i32' } }, { id: 'out1', type: { k: 'f64' } }, { id: 'out2', type: { k: 'string' } }, { id: 'out3', type: { k: 'u32' } }, { id: 'ok' },
    ] });
    expect(parseConfig(reg.get('str.scan')!, { pattern: '%q' })).toMatchObject({ ok: false });
  });
  it('str.lines', () => {
    expect(run('str.lines', { text: 'a\nb\r\nc' })).toEqual({ lines: ['a', 'b', 'c'] });
    expect(run('str.lines', { text: 'a\nb\n' })).toEqual({ lines: ['a', 'b'] });
    expect(run('str.lines', { text: '' })).toEqual({ lines: [] });
    expect(run('str.lines', { text: '\n\n' })).toEqual({ lines: ['', ''] });
  });
  it('str.join', () => {
    expect(run('str.join', { parts: ['a', 'b', 'c'], sep: '-' })).toEqual({ value: 'a-b-c' });
    expect(run('str.join', { parts: ['a', 'b'] })).toEqual({ value: 'ab' });
    expect(run('str.join', { parts: [] })).toEqual({ value: '' });
  });
  it('startsWith, endsWith, contains', () => {
    expect(run('str.startsWith', { text: 'hello', find: 'he' })).toEqual({ value: true });
    expect(run('str.startsWith', { text: 'hello', find: 'lo' })).toEqual({ value: false });
    expect(run('str.endsWith', { text: 'hello', find: 'lo' })).toEqual({ value: true });
    expect(run('str.contains', { text: 'hello', find: 'ell' })).toEqual({ value: true });
    expect(run('str.contains', { text: 'hello', find: 'ELL' })).toEqual({ value: false });
    expect(run('str.contains', { text: 'hello', find: 'ELL' }, { ignoreCase: true })).toEqual({ value: true });
    expect(run('str.startsWith', { text: 'abc', find: '' })).toEqual({ value: true });
  });
});
