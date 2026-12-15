// XML nodes: parse text into an element tree, query it with a path, build XML from records, and read or write
// XML files. The parser and writer live in ../xml/xml.ts.
// An element is a record { name, attributes (a list of { name, value }), text, children }. Each child is a variant
// holding an element record, because a record cannot contain itself.
// Error codes: 6151 not well-formed XML, 6152 bad query path, 6153 cannot build XML from the value, 6154 file error.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { z } from 'zod';
import type { DataType } from '../../shared/types/datatype';
import { isVariant, makeVariant } from '../../shared/types/variant';
import type { NodeDef, NodeRegistry, PortDef } from '../registry';
import {
  XmlError, formatXml, isElementShape, parseXml, queryXml, textContent, valueToElement, type XmlElement,
} from '../xml/xml';
import { ERR_IN, ERR_OUT, NodeError, guarded } from './errflow';
import { resolvePath } from './files';

export const XML_ERR = { parse: 6151, path: 6152, build: 6153, file: 6154 } as const;

const S = { k: 'string' } as const;
const F = { k: 'f64' } as const;
const B = { k: 'bool' } as const;

/** The LabFlow type of one XML element. */
export const XML_ELEMENT: DataType = {
  k: 'record',
  fields: [
    { name: 'name', type: S },
    { name: 'attributes', type: { k: 'array', of: { k: 'record', fields: [{ name: 'name', type: S }, { name: 'value', type: S }] } } },
    { name: 'text', type: S },
    { name: 'children', type: { k: 'array', of: { k: 'variant' } } },
  ],
};

export interface ElementValue { name: string; attributes: { name: string; value: string }[]; text: string; children: unknown[] }

export function elementToValue(el: XmlElement): ElementValue {
  return {
    name: el.name,
    attributes: el.attributes.map((a) => ({ name: a.name, value: a.value })),
    text: el.text,
    children: el.children.map((c) => makeVariant(XML_ELEMENT, elementToValue(c))),
  };
}

const unwrap = (v: unknown): unknown => (isVariant(v) ? unwrap(v.value) : v);

const EMPTY: ElementValue = { name: '', attributes: [], text: '', children: [] };

const xmlErr = (code: number, e: unknown): NodeError =>
  e instanceof NodeError ? e : new NodeError(code, e instanceof Error ? e.message : String(e));

function parseOr(text: string): XmlElement {
  try {
    return parseXml(text);
  } catch (e) {
    throw xmlErr(XML_ERR.parse, e instanceof XmlError ? new Error(`The XML is not well formed: ${e.message}`) : e);
  }
}

/** The element tree a query input carries: XML text, an element record, or a variant of one. */
function rootOf(v: unknown): XmlElement {
  const x = unwrap(v);
  if (typeof x === 'string') return parseOr(x);
  if (isElementShape(x)) {
    try {
      return valueToElement(x, x.name || 'root', unwrap);
    } catch (e) {
      throw xmlErr(XML_ERR.build, e);
    }
  }
  throw new NodeError(XML_ERR.build, 'Query XML needs XML text or an element from Parse XML.');
}

const ELEMENT_OUT: PortDef = { id: 'element', label: 'element', type: XML_ELEMENT };

const parse: NodeDef = {
  kind: 'xml.parse', title: 'Parse XML', category: 'Text', aliases: ['xml', 'parse xml', 'xml to record', 'read xml string', 'unflatten xml'], glyph: '<x>',
  inputs: [{ id: 'text', label: 'XML text', type: S }, ERR_IN],
  outputs: [ELEMENT_OUT, ERR_OUT], effects: 'pure',
  doc: 'Parses XML text into its root element: a record with the element name, its attributes as a list of name and value records, its text, and its child elements (each a variant holding an element record). Comments, processing instructions and the document type are skipped. The five standard entities and numeric character references are decoded. Text that is not well-formed XML gives error 6151 with the line and column.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, XML_ERR.parse, { element: EMPTY }, () => ({ element: elementToValue(parseOr(String(i.text ?? ''))) })),
};

const query: NodeDef = {
  kind: 'xml.query', title: 'Query XML', category: 'Text', aliases: ['xpath', 'xml path', 'find in xml', 'xml get', 'xml select'], glyph: 'x?',
  inputs: [{ id: 'xml', label: 'XML or element', type: { any: true } }, { id: 'path', label: 'path', type: S }, ERR_IN],
  outputs: [{ id: 'found', label: 'found', type: B }, { id: 'count', label: 'count', type: F }, { id: 'text', label: 'text', type: S },
    { id: 'number', label: 'number', type: F }, { id: 'texts', label: 'all texts', type: { k: 'array', of: S } },
    { id: 'elements', label: 'elements', type: { k: 'array', of: XML_ELEMENT } }, ERR_OUT],
  effects: 'pure',
  doc: 'Finds elements, attributes or text in XML with a path. Wire XML text or an element from Parse XML. Paths: /a/b is the root a then its b children, //b is every b anywhere, b/c starts at the element wired in, * is any element, .. the parent, @x an attribute, text() the text, [2] the second match (counting from 1), [last()] the last, [@x], [@x=\'v\'] and [c=\'v\'] filter by an attribute or a child\'s text. A name without a prefix also matches it under any namespace prefix. Text is the first match\'s text (an element gives all the text inside it), number is that text read as a number (NaN when it is not one), and all texts and elements list every match. No match is not an error: found is false. A bad path is error 6152.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, XML_ERR.path, { found: false, count: 0, text: '', number: NaN, texts: [], elements: [] }, () => {
    const root = rootOf(i.xml);
    let hits;
    try {
      hits = queryXml(root, String(i.path ?? ''));
    } catch (e) {
      throw xmlErr(XML_ERR.path, e);
    }
    const texts = hits.map((h) => (h.t === 'element' ? textContent(h.el) : h.text));
    const first = texts[0] ?? '';
    const n = first.trim() === '' ? NaN : Number(first.trim());
    return {
      found: hits.length > 0, count: hits.length, text: first, number: n, texts,
      elements: hits.flatMap((h) => (h.t === 'element' ? [elementToValue(h.el)] : [])),
    };
  }),
};

type FormatCfg = { pretty: boolean; declaration: boolean };
const formatCfg = z.object({ pretty: z.boolean().default(true), declaration: z.boolean().default(true) });

function build(value: unknown, rootName: unknown, cfg: FormatCfg): string {
  try {
    const el = valueToElement(value, String(rootName ?? '') || 'root', unwrap);
    return formatXml(el, cfg);
  } catch (e) {
    throw xmlErr(XML_ERR.build, e);
  }
}

const VALUE_IN: PortDef = { id: 'value', label: 'value', type: { any: true } };
const ROOT_IN: PortDef = { id: 'root', label: 'root name', type: S, optional: true, default: 'root' };

const format: NodeDef<FormatCfg> = {
  kind: 'xml.format', title: 'Build XML', category: 'Text', aliases: ['format xml', 'to xml', 'record to xml', 'flatten to xml', 'xml string', 'write xml string'], glyph: '>x<',
  inputs: [VALUE_IN, ROOT_IN, ERR_IN],
  outputs: [{ id: 'text', label: 'XML text', type: S }, ERR_OUT],
  config: formatCfg, effects: 'pure',
  doc: 'Builds XML text from a value. A record becomes an element named by root name with one child element per field; a field named "@x" becomes the attribute x and a field named "#text" the element\'s text. A list gives one element per item, named after its field (or item at the top). Numbers, text and true or false become element text, escaped as XML needs. An element from Parse XML or Query XML is written as it is. Pretty adds line breaks and indents; declaration adds the <?xml ?> line. A name that XML does not allow, or a character XML cannot hold, is error 6153.',
  evaluate: (i, ctx, cfg) => guarded(i, ctx.signal, XML_ERR.build, { text: '' }, () => ({ text: build(i.value, i.root, cfg) })),
};

const readFileNode: NodeDef = {
  kind: 'xml.readFile', title: 'Read XML File', category: 'Files', aliases: ['load xml', 'open xml', 'xml file read'], glyph: 'xml<',
  inputs: [{ id: 'path', label: 'path', type: { k: 'path' } }, ERR_IN],
  outputs: [ELEMENT_OUT, { id: 'text', label: 'XML text', type: S }, ERR_OUT], effects: 'io',
  doc: 'Reads an XML file (UTF-8) and parses it like Parse XML, giving the root element and the file\'s text. A relative path starts in the program\'s folder. A file that cannot be read is error 6154; one that is not well-formed XML is error 6151.',
  evaluate: (i, ctx) => guarded(i, ctx.signal, XML_ERR.file, { element: EMPTY, text: '' }, async () => {
    const p = resolvePath(ctx, i.path);
    let text: string;
    try {
      text = await readFile(p, 'utf8');
    } catch (e) {
      throw new NodeError(XML_ERR.file, `Could not read ${p}: ${(e as Error).message}`);
    }
    return { element: elementToValue(parseOr(text)), text };
  }),
};

const writeFileNode: NodeDef<FormatCfg> = {
  kind: 'xml.writeFile', title: 'Write XML File', category: 'Files', aliases: ['save xml', 'xml file write', 'export xml'], glyph: 'xml>',
  inputs: [{ id: 'path', label: 'path', type: { k: 'path' } }, VALUE_IN, ROOT_IN, ERR_IN],
  outputs: [{ id: 'path', label: 'path', type: { k: 'path' } }, ERR_OUT],
  config: formatCfg, effects: 'io',
  doc: 'Builds XML from a value the way Build XML does and writes it to a file as UTF-8, replacing the file. Missing folders are created, and a relative path starts in the program\'s folder. Error 6153 when the value cannot be written as XML, 6154 when the file cannot be written.',
  evaluate: (i, ctx, cfg) => guarded(i, ctx.signal, XML_ERR.file, { path: String(i.path ?? '') }, async () => {
    const p = resolvePath(ctx, i.path);
    const text = build(i.value, i.root, cfg);
    try {
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, text, 'utf8');
    } catch (e) {
      throw new NodeError(XML_ERR.file, `Could not write ${p}: ${(e as Error).message}`);
    }
    return { path: p };
  }),
};

export function registerXml(reg: NodeRegistry): void {
  for (const d of [parse, query, format, readFileNode, writeFileNode]) reg.register(d);
}
