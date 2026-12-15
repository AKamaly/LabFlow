// XML parser, writer, escaping, queries and the record conversion.
import { describe, expect, it } from 'vitest';
import { XmlError, escapeAttr, escapeText, formatXml, parseXml, parsePath, queryXml, valueToElement, type XmlHit } from './xml';

const texts = (hits: XmlHit[]) => hits.map((h) => (h.t === 'element' ? h.el.name : h.text));

describe('parseXml', () => {
  it('parses elements, attributes, text, CDATA and entities, and skips the prolog and comments', () => {
    const el = parseXml(`﻿<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE station [ <!ELEMENT station ANY> ]>
<!-- a station -->
<station id="S1" note='a &amp; b &lt;c&gt; &#65;&#x42;'>
  <dmm addr="GPIB0::22" />
  <limits><low>3.1</low><high>3.5</high></limits>
  <script><![CDATA[if (a < b && c) {}]]></script>
  <?pi ignored?>
</station>
<!-- trailing -->`);
    expect(el.name).toBe('station');
    expect(el.attributes).toEqual([{ name: 'id', value: 'S1' }, { name: 'note', value: 'a & b <c> AB' }]);
    expect(el.text).toBe('');
    expect(el.children.map((c) => c.name)).toEqual(['dmm', 'limits', 'script']);
    expect(el.children[1].children.map((c) => c.text)).toEqual(['3.1', '3.5']);
    expect(el.children[2].text).toBe('if (a < b && c) {}');
  });

  it('normalizes line ends and attribute whitespace as XML requires', () => {
    const el = parseXml('<a t="x\ty\nz">one\r\ntwo\rthree</a>');
    expect(el.attributes[0].value).toBe('x y z');
    expect(el.text).toBe('one\ntwo\nthree');
  });

  it('keeps text exactly, and keeps mixed content text', () => {
    expect(parseXml('<a>  hi </a>').text).toBe('  hi ');
    expect(parseXml('<p>Hello <b>big</b> world</p>').text).toBe('Hello  world');
  });

  it.each([
    ['<a>', /never closed/],
    ['<a></b>', /<\/b> closes <a>/],
    ['<a x=1/>', /must be in quotes/],
    ['<a x="1" x="2"/>', /appears twice/],
    ['<a>&nbsp;</a>', /not one LabFlow knows/],
    ['<a>& b</a>', /must start an entity/],
    ['<a/><b/>', /Only comments may follow/],
    ['text', /outside the root/],
    ['', /no root element/],
    ['<a>\u0001</a>', /U\+0001/],
    ['<a><!-- x -- y --></a>', /cannot contain "--"/],
    ['<1a/>', /name is expected/],
  ])('refuses %j', (text, msg) => {
    expect(() => parseXml(text)).toThrow(XmlError);
    expect(() => parseXml(text)).toThrow(msg);
  });

  it('names the line and column of an error', () => {
    expect(() => parseXml('<a>\n  <b>\n</a>')).toThrow(/line 3, column 1/);
  });
});

describe('escaping and formatting', () => {
  it('escapes text and attribute values', () => {
    expect(escapeText('a < b & c > d ]]>')).toBe('a &lt; b &amp; c &gt; d ]]&gt;');
    expect(escapeAttr('say "hi" & <go>\n\ttab')).toBe('say &quot;hi&quot; &amp; &lt;go&gt;&#10;&#9;tab');
    expect(() => escapeText('bell\u0007')).toThrow(/U\+0007/);
  });

  it('round-trips through format and parse, including awkward characters', () => {
    const src = { name: 'r', attributes: [{ name: 'q', value: `"'<&>\n\t` }], text: '', children: [
      { name: 'a', attributes: [], text: 'x < y && "z" ]]> é\u{1F600}', children: [] },
      { name: 'b', attributes: [], text: '', children: [] },
      { name: 'm', attributes: [], text: 'mixed ', children: [{ name: 'i', attributes: [], text: 'in', children: [] }] },
    ] };
    for (const pretty of [true, false]) {
      const text = formatXml(src, { pretty });
      expect(parseXml(text)).toEqual(src);
    }
    expect(formatXml(src)).toContain('<b/>');
    expect(formatXml(src, { declaration: false }).startsWith('<r ')).toBe(true);
  });

  it('pretty output indents children', () => {
    expect(formatXml({ name: 'a', attributes: [], text: '', children: [{ name: 'b', attributes: [], text: '1', children: [] }] }, { declaration: false }))
      .toBe('<a>\n  <b>1</b>\n</a>\n');
  });
});

describe('valueToElement', () => {
  it('maps records, lists, @attributes and #text', () => {
    const el = valueToElement({ '@id': 7, name: 'LDO', pass: true, readings: [1.5, 2], limits: { low: 0, high: 5 }, '#text': 'x' }, 'test');
    expect(formatXml(el, { declaration: false, pretty: false }))
      .toBe('<test id="7">x<name>LDO</name><pass>true</pass><readings>1.5</readings><readings>2</readings><limits><low>0</low><high>5</high></limits></test>');
    expect(formatXml(valueToElement([1, 2], 'list'), { declaration: false, pretty: false })).toBe('<list><item>1</item><item>2</item></list>');
    expect(formatXml(valueToElement(2n ** 70n, 'big'), { declaration: false, pretty: false })).toBe('<big>1180591620717411303424</big>');
  });

  it('refuses names XML does not allow', () => {
    expect(() => valueToElement({ 'two words': 1 }, 'r')).toThrow(/not a valid XML element name/);
    expect(() => valueToElement(1, '9lives')).toThrow(/not a valid XML element name/);
    expect(() => valueToElement({ '@bad name': 1 }, 'r')).toThrow(/attribute name/);
  });
});

describe('queryXml', () => {
  const doc = parseXml(`<station xmlns:t="urn:t">
  <dmm id="d1" addr="GPIB0::22"><range>10</range></dmm>
  <dmm id="d2" addr="USB0::1"><range>100</range></dmm>
  <psu id="p1"><channel n="1"><v>3.3</v></channel><channel n="2"><v>5</v></channel></psu>
  <t:meta><t:owner>Lab A</t:owner></t:meta>
</station>`);

  it('absolute, relative and descendant paths', () => {
    expect(texts(queryXml(doc, '/station/dmm'))).toEqual(['dmm', 'dmm']);
    expect(texts(queryXml(doc, '/dmm'))).toEqual([]);
    expect(texts(queryXml(doc, 'dmm/range'))).toEqual(['range', 'range']);
    expect(texts(queryXml(doc, '//v'))).toEqual(['v', 'v']);
    expect(texts(queryXml(doc, '/station/psu//v'))).toEqual(['v', 'v']);
    expect(texts(queryXml(doc, '/station/*'))).toEqual(['dmm', 'dmm', 'psu', 't:meta']);
  });

  it('attributes, text(), indexes and filters', () => {
    expect(texts(queryXml(doc, '/station/dmm/@addr'))).toEqual(['GPIB0::22', 'USB0::1']);
    expect(texts(queryXml(doc, '/station/dmm[2]/@id'))).toEqual(['d2']);
    expect(texts(queryXml(doc, '/station/dmm[last()]/range/text()'))).toEqual(['100']);
    expect(texts(queryXml(doc, "/station/dmm[@id='d2']/range/text()"))).toEqual(['100']);
    expect(texts(queryXml(doc, '/station/dmm[@addr]/@id'))).toEqual(['d1', 'd2']);
    expect(texts(queryXml(doc, "//channel[v='5']/@n"))).toEqual(['2']);
    expect(texts(queryXml(doc, '//channel[1]/@n'))).toEqual(['1']);
    expect(texts(queryXml(doc, '/station/dmm[3]'))).toEqual([]);
    expect(texts(queryXml(doc, '//v/..'))).toEqual(['channel', 'channel']);
    expect(texts(queryXml(doc, '/station/psu/@*'))).toEqual(['p1']);
  });

  it('matches a local name under a namespace prefix', () => {
    expect(texts(queryXml(doc, '/station/meta/owner/text()'))).toEqual(['Lab A']);
    expect(texts(queryXml(doc, '//t:owner/text()'))).toEqual(['Lab A']);
  });

  it('refuses bad paths with the position', () => {
    expect(() => parsePath('')).toThrow(/empty/);
    expect(() => parsePath('/a/@b/c')).toThrow(/can only end with an attribute/);
    expect(() => parsePath('/a[0]')).toThrow(/counts from 1/);
    expect(() => parsePath("/a[@x='1]")).toThrow(/unclosed quote/);
    expect(() => parsePath('/a/')).toThrow(/ends without a step/);
  });
});
