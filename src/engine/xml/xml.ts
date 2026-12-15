// XML: a small, strict parser, a writer with correct escaping, a query language (a subset of XPath), and the
// conversion between LabFlow records and XML elements. Written for LabFlow; no outside parser.
//
// What the parser keeps: elements, their attributes in order, and their text (character data and CDATA joined).
// Comments, processing instructions and the document type are skipped. Entities: the five built-in ones and
// numeric character references; a document type's own entity definitions are not expanded (an unknown entity
// is an error, so nothing is silently dropped). Line ends are normalized to \n, as XML requires.
// What it does not keep: the order of text between child elements (mixed content keeps its text, joined).

export interface XmlAttribute { name: string; value: string }
export interface XmlElement { name: string; attributes: XmlAttribute[]; text: string; children: XmlElement[] }

export class XmlError extends Error {}

const NAME_START = /[A-Za-z_:À-ÖØ-öø-˿Ͱ-ͽͿ-῿‌-‍⁰-↏Ⰰ-⿯、-퟿豈-﷏ﷰ-�\uD800-\uDBFF]/;
const NAME_CHAR = /[-.0-9A-Za-z_:·À-ÖØ-öø-ͽͿ-῿‌-‍‿-⁀⁰-↏Ⰰ-⿯、-퟿豈-﷏ﷰ-�\uD800-\uDFFF]/;

export function isXmlName(s: string): boolean {
  if (!s || !NAME_START.test(s[0])) return false;
  for (let i = 1; i < s.length; i++) if (!NAME_CHAR.test(s[i])) return false;
  return true;
}

// Characters XML 1.0 cannot hold at all, even escaped.
const BAD_CHAR = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

function checkChars(s: string, where: string): void {
  const m = BAD_CHAR.exec(s);
  if (m) throw new XmlError(`${where} holds the character U+${m[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}, which XML cannot hold.`);
}

// ---- parsing ------------------------------------------------------------------------------------------------------

const BUILTIN: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };

class Parser {
  i = 0;
  constructor(readonly s: string) {}

  where(at = this.i): string {
    let line = 1;
    let col = 1;
    for (let k = 0; k < at && k < this.s.length; k++) {
      if (this.s[k] === '\n') { line++; col = 1; } else col++;
    }
    return `line ${line}, column ${col}`;
  }

  fail(msg: string, at = this.i): never {
    throw new XmlError(`${msg} (${this.where(at)}).`);
  }

  starts(t: string): boolean {
    return this.s.startsWith(t, this.i);
  }

  skipSpace(): void {
    while (this.i < this.s.length && /[ \t\n]/.test(this.s[this.i])) this.i++;
  }

  name(): string {
    const start = this.i;
    if (this.i >= this.s.length || !NAME_START.test(this.s[this.i])) this.fail('A name is expected here');
    this.i++;
    while (this.i < this.s.length && NAME_CHAR.test(this.s[this.i])) this.i++;
    return this.s.slice(start, this.i);
  }

  /** Skips a comment, processing instruction or document type. Returns false when none starts here. */
  misc(allowDoctype: boolean): boolean {
    if (this.starts('<!--')) {
      const end = this.s.indexOf('-->', this.i + 4);
      if (end < 0) this.fail('A comment is never closed');
      if (this.s.slice(this.i + 4, end).includes('--')) this.fail('A comment cannot contain "--"');
      this.i = end + 3;
      return true;
    }
    if (this.starts('<?')) {
      const end = this.s.indexOf('?>', this.i + 2);
      if (end < 0) this.fail('A processing instruction is never closed');
      this.i = end + 2;
      return true;
    }
    if (this.starts('<!DOCTYPE')) {
      if (!allowDoctype) this.fail('A document type is only allowed before the root element');
      let depth = 0;
      for (this.i += 9; this.i < this.s.length; this.i++) {
        const c = this.s[this.i];
        if (c === '"' || c === "'") {
          const end = this.s.indexOf(c, this.i + 1);
          if (end < 0) break;
          this.i = end;
        } else if (c === '[') depth++;
        else if (c === ']') depth--;
        else if (c === '>' && depth <= 0) { this.i++; return true; }
      }
      this.fail('The document type is never closed');
    }
    return false;
  }

  reference(): string {
    const start = this.i;
    const end = this.s.indexOf(';', this.i);
    if (end < 0 || end - this.i > 12) this.fail('An "&" must start an entity such as &amp; (write a plain & as &amp;)');
    const body = this.s.slice(this.i + 1, end);
    this.i = end + 1;
    if (body.startsWith('#')) {
      const hex = body[1] === 'x';
      const digits = body.slice(hex ? 2 : 1);
      if (!(hex ? /^[0-9A-Fa-f]+$/ : /^[0-9]+$/).test(digits)) this.fail(`"&${body};" is not a character reference`, start);
      const cp = parseInt(digits, hex ? 16 : 10);
      if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) this.fail(`"&${body};" is not a character`, start);
      const ch = String.fromCodePoint(cp);
      if (BAD_CHAR.test(ch)) this.fail(`"&${body};" is a character XML cannot hold`, start);
      return ch;
    }
    const v = BUILTIN[body];
    if (v === undefined) this.fail(`The entity "&${body};" is not one LabFlow knows (only &lt; &gt; &amp; &quot; &apos; and numeric ones)`, start);
    return v;
  }

  attrValue(): string {
    const q = this.s[this.i];
    if (q !== '"' && q !== "'") this.fail('An attribute value must be in quotes');
    this.i++;
    let out = '';
    for (;;) {
      if (this.i >= this.s.length) this.fail('An attribute value is never closed');
      const c = this.s[this.i];
      if (c === q) { this.i++; return out; }
      if (c === '<') this.fail('An attribute value cannot contain "<"');
      if (c === '&') { out += this.reference(); continue; }
      out += c === '\t' || c === '\n' ? ' ' : c;
      this.i++;
    }
  }

  element(): XmlElement {
    const open = this.i;
    this.i++;   // <
    const name = this.name();
    const el: XmlElement = { name, attributes: [], text: '', children: [] };
    for (;;) {
      const before = this.i;
      this.skipSpace();
      if (this.starts('/>')) { this.i += 2; return el; }
      if (this.starts('>')) { this.i++; break; }
      if (this.i >= this.s.length) this.fail(`The tag <${name}> is never closed`, open);
      if (this.i === before) this.fail('A space is needed before an attribute');
      const an = this.name();
      this.skipSpace();
      if (this.s[this.i] !== '=') this.fail(`The attribute "${an}" needs "=" and a value`);
      this.i++;
      this.skipSpace();
      const value = this.attrValue();
      if (el.attributes.some((a) => a.name === an)) this.fail(`The attribute "${an}" appears twice on <${name}>`);
      el.attributes.push({ name: an, value });
    }
    let text = '';
    for (;;) {
      if (this.i >= this.s.length) this.fail(`<${name}> is never closed`, open);
      const c = this.s[this.i];
      if (c === '<') {
        if (this.starts('</')) {
          const endAt = this.i;
          this.i += 2;
          const endName = this.name();
          if (endName !== name) this.fail(`</${endName}> closes <${name}>`, endAt);
          this.skipSpace();
          if (this.s[this.i] !== '>') this.fail(`</${endName}> needs ">"`);
          this.i++;
          break;
        }
        if (this.starts('<![CDATA[')) {
          const end = this.s.indexOf(']]>', this.i + 9);
          if (end < 0) this.fail('A CDATA section is never closed');
          text += this.s.slice(this.i + 9, end);
          this.i = end + 3;
          continue;
        }
        if (this.misc(false)) continue;
        el.children.push(this.element());
        continue;
      }
      if (c === '&') { text += this.reference(); continue; }
      if (c === '>' && this.s.startsWith(']]>', this.i - 2)) this.fail('"]]>" is not allowed in text');
      text += c;
      this.i++;
    }
    // Whitespace only between child elements is layout, not text.
    el.text = el.children.length && !text.trim() ? '' : text;
    return el;
  }

  document(): XmlElement {
    if (this.s.charCodeAt(0) === 0xfeff) this.i = 1;
    let root: XmlElement | null = null;
    for (;;) {
      this.skipSpace();
      if (this.i >= this.s.length) break;
      if (this.misc(!root)) continue;
      if (this.s[this.i] === '<' && !root) { root = this.element(); continue; }
      if (root) this.fail('Only comments may follow the root element');
      this.fail('Text is not allowed outside the root element');
    }
    if (!root) throw new XmlError('There is no root element: the text is empty or holds no element.');
    return root;
  }
}

/** Parses an XML document and gives its root element. Errors name the line and column. */
export function parseXml(text: string): XmlElement {
  const s = text.replace(/\r\n?/g, '\n');
  const bad = BAD_CHAR.exec(s);
  if (bad) {
    const p = new Parser(s);
    p.fail(`The character U+${bad[0].charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')} is not allowed in XML`, bad.index);
  }
  return new Parser(s).document();
}

// ---- writing ------------------------------------------------------------------------------------------------------

export function escapeText(s: string): string {
  checkChars(s, 'The text');
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r/g, '&#13;');
}

export function escapeAttr(s: string): string {
  checkChars(s, 'An attribute value');
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    .replace(/\t/g, '&#9;').replace(/\n/g, '&#10;').replace(/\r/g, '&#13;');
}

export interface FormatOptions { pretty?: boolean; declaration?: boolean; indent?: string }

export function formatXml(root: XmlElement, opts: FormatOptions = {}): string {
  const pretty = opts.pretty ?? true;
  const indent = opts.indent ?? '  ';
  const out: string[] = [];
  if (opts.declaration ?? true) out.push('<?xml version="1.0" encoding="UTF-8"?>', pretty ? '\n' : '');
  const write = (el: XmlElement, level: number, compact: boolean) => {
    if (!isXmlName(el.name)) throw new XmlError(`"${el.name}" is not a valid XML element name.`);
    const pad = pretty && !compact ? indent.repeat(level) : '';
    const attrs = el.attributes.map((a) => {
      if (!isXmlName(a.name)) throw new XmlError(`"${a.name}" is not a valid XML attribute name.`);
      return ` ${a.name}="${escapeAttr(a.value)}"`;
    }).join('');
    out.push(`${pad}<${el.name}${attrs}`);
    if (!el.children.length && !el.text) { out.push('/>'); return; }
    out.push('>');
    if (!el.children.length) { out.push(`${escapeText(el.text)}</${el.name}>`); return; }
    // Text and children together (mixed content): no added whitespace, which would change the text.
    const inner = compact || !!el.text;
    if (el.text) out.push(escapeText(el.text));
    for (const c of el.children) {
      if (pretty && !inner) out.push('\n');
      write(c, level + 1, inner);
    }
    if (pretty && !inner) out.push(`\n${pad}`);
    out.push(`</${el.name}>`);
  };
  write(root, 0, false);
  if (pretty) out.push('\n');
  return out.join('');
}

// ---- records to XML -----------------------------------------------------------------------------------------------

/** True for a value shaped like an element: { name, attributes, text, children }. */
export function isElementShape(v: unknown): v is { name: string; attributes: unknown[]; text: string; children: unknown[] } {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  const o = v as Record<string, unknown>;
  return typeof o.name === 'string' && Array.isArray(o.attributes) && typeof o.text === 'string' && Array.isArray(o.children);
}

export function scalarText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return Number.isNaN(v) ? 'NaN' : v === Infinity ? 'INF' : v === -Infinity ? '-INF' : String(v);
  if (typeof v === 'bigint') return v.toString();
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  return String(v);
}

interface Unwrap { (v: unknown): unknown }

/**
 * Builds an element from a LabFlow value. A record becomes an element with one child per field; a field named
 * "@x" becomes the attribute x and a field named "#text" the element's text. A list becomes one child per item,
 * named after the field (or "item" at the top). Other values become the element's text.
 */
export function valueToElement(v: unknown, name: string, unwrap: Unwrap = (x) => x): XmlElement {
  if (!isXmlName(name)) throw new XmlError(`"${name}" is not a valid XML element name. Names start with a letter or "_" and hold letters, digits, "-", "_" and ".".`);
  v = unwrap(v);
  if (isElementShape(v)) return elementFromShape(v, unwrap);
  const el: XmlElement = { name, attributes: [], text: '', children: [] };
  if (v instanceof Uint8Array || (v && typeof v === 'object' && (v as { data?: unknown }).data instanceof Uint8Array)) {
    throw new XmlError(`The value for <${name}> holds binary data (an image or bytes), which XML text cannot carry.`);
  }
  if (Array.isArray(v)) {
    for (const item of v) el.children.push(valueToElement(item, 'item', unwrap));
    return el;
  }
  if (v && typeof v === 'object') {
    for (const [k, x0] of Object.entries(v as Record<string, unknown>)) {
      const x = unwrap(x0);
      if (k.startsWith('@')) {
        const an = k.slice(1);
        if (!isXmlName(an)) throw new XmlError(`The field "${k}" does not give a valid XML attribute name.`);
        el.attributes.push({ name: an, value: scalarText(x) });
      } else if (k === '#text') el.text += scalarText(x);
      else if (Array.isArray(x)) for (const item of x) el.children.push(valueToElement(item, k, unwrap));
      else el.children.push(valueToElement(x, k, unwrap));
    }
    return el;
  }
  el.text = scalarText(v);
  return el;
}

function elementFromShape(v: { name: string; attributes: unknown[]; text: string; children: unknown[] }, unwrap: Unwrap): XmlElement {
  return {
    name: v.name,
    attributes: v.attributes.map((a) => {
      const r = a as { name?: unknown; value?: unknown };
      return { name: String(r.name ?? ''), value: scalarText(r.value) };
    }),
    text: v.text,
    children: v.children.map((c) => {
      const x = unwrap(c);
      if (!isElementShape(x)) throw new XmlError(`A child of <${v.name}> is not an element.`);
      return elementFromShape(x, unwrap);
    }),
  };
}

// ---- queries ------------------------------------------------------------------------------------------------------
// The supported subset of XPath:
//   /a/b        the root element a, then its children b
//   //b         every b anywhere in the document (also a//b below a)
//   b/c         relative to the element given
//   *  .  ..    any element, this element, the parent
//   @x  @*      an attribute (last step only)
//   text()      the element's own text (last step only)
//   [n]         the n-th match among the siblings, from 1; [last()] the last one
//   [@x]  [@x='v']  [c='v']   an attribute is present, has a value, or a child's text has a value
// A name without a prefix also matches an element of that local name in any namespace prefix.

export type XmlHit = { t: 'element'; el: XmlElement } | { t: 'value'; text: string };

type Pred = { k: 'index'; n: number } | { k: 'last' } | { k: 'attr'; name: string; value?: string } | { k: 'child'; name: string; value: string };
type Step = { axis: 'child' | 'desc'; test: string; preds: Pred[] } | { axis: 'attr'; test: string } | { axis: 'text' } | { axis: 'self' } | { axis: 'parent' };

export function parsePath(path: string): { absolute: boolean; steps: Step[] } {
  const p = path.trim();
  if (!p) throw new XmlError('The query path is empty.');
  let i = 0;
  const fail = (msg: string): never => { throw new XmlError(`The query path "${path}" ${msg} at character ${i + 1}.`); };
  const absolute = p.startsWith('/');
  const steps: Step[] = [];
  let axis: 'child' | 'desc' = 'child';
  if (p.startsWith('//')) { axis = 'desc'; i = 2; } else if (absolute) i = 1;
  const readName = (): string => {
    const m = /^(\*|[^\s/[\]@=()'"]+)/.exec(p.slice(i));
    if (!m) return fail('needs a name');
    i += m[0].length;
    return m[0];
  };
  const quoted = (): string => {
    const q = p[i];
    if (q !== '"' && q !== "'") return fail('needs a quoted value');
    const end = p.indexOf(q, i + 1);
    if (end < 0) return fail('has an unclosed quote');
    const v = p.slice(i + 1, end);
    i = end + 1;
    return v;
  };
  for (;;) {
    if (i >= p.length) fail('ends without a step');
    if (p.startsWith('text()', i)) { steps.push({ axis: 'text' }); i += 6; }
    else if (p[i] === '@') { i++; steps.push({ axis: 'attr', test: readName() }); }
    else if (p.startsWith('..', i)) { steps.push({ axis: 'parent' }); i += 2; }
    else if (p[i] === '.') { steps.push({ axis: 'self' }); i += 1; }
    else {
      const test = readName();
      const preds: Pred[] = [];
      while (p[i] === '[') {
        i++;
        const rest = p.slice(i);
        let m: RegExpExecArray | null;
        if ((m = /^\s*(\d+)\s*\]/.exec(rest))) {
          const n = Number(m[1]);
          if (n < 1) fail('counts from 1');
          preds.push({ k: 'index', n });
          i += m[0].length;
        } else if ((m = /^\s*last\(\)\s*\]/.exec(rest))) {
          preds.push({ k: 'last' });
          i += m[0].length;
        } else if (rest.trimStart().startsWith('@')) {
          i += rest.length - rest.trimStart().length + 1;
          const name = readName();
          let value: string | undefined;
          if (p[i] === '=') { i++; value = quoted(); }
          if (p[i] !== ']') fail('needs "]"');
          i++;
          preds.push(value === undefined ? { k: 'attr', name } : { k: 'attr', name, value });
        } else {
          const name = readName();
          if (p[i] !== '=') fail('needs "=" in a condition');
          i++;
          const value = quoted();
          if (p[i] !== ']') fail('needs "]"');
          i++;
          preds.push({ k: 'child', name, value });
        }
      }
      steps.push({ axis, test, preds });
    }
    if (i >= p.length) break;
    const last = steps[steps.length - 1];
    if (last.axis === 'attr' || last.axis === 'text') fail('can only end with an attribute or text()');
    if (p.startsWith('//', i)) { axis = 'desc'; i += 2; }
    else if (p[i] === '/') { axis = 'child'; i += 1; }
    else fail('needs "/" between steps');
  }
  return { absolute, steps };
}

const nameMatches = (test: string, name: string): boolean =>
  test === '*' || test === name || (!test.includes(':') && name.includes(':') && name.slice(name.indexOf(':') + 1) === test);

/** The text of an element and everything in it, in document order as far as the tree keeps it. */
export function textContent(el: XmlElement): string {
  return el.text + el.children.map(textContent).join('');
}

export function queryXml(root: XmlElement, path: string): XmlHit[] {
  const { absolute, steps } = parsePath(path);
  const parent = new Map<XmlElement, XmlElement | null>();
  const index = (el: XmlElement, up: XmlElement | null) => { parent.set(el, up); for (const c of el.children) index(c, el); };
  index(root, null);
  // An absolute path starts above the root element, so its first step matches the root itself.
  const docNode: XmlElement = { name: '#document', attributes: [], text: '', children: [root] };
  parent.set(docNode, null);
  parent.set(root, absolute ? docNode : null);
  let ctx: XmlElement[] = [absolute ? docNode : root];
  const all = (el: XmlElement, out: XmlElement[]) => { for (const c of el.children) { out.push(c); all(c, out); } };
  for (let s = 0; s < steps.length; s++) {
    const st = steps[s];
    if (st.axis === 'attr' || st.axis === 'text') {
      const hits: XmlHit[] = [];
      for (const el of ctx) {
        if (el === docNode) continue;
        if (st.axis === 'text') hits.push({ t: 'value', text: el.text });
        else for (const a of el.attributes) if (nameMatches(st.test, a.name)) hits.push({ t: 'value', text: a.value });
      }
      return hits;
    }
    const next: XmlElement[] = [];
    const push = (el: XmlElement) => { if (!next.includes(el)) next.push(el); };
    for (const el of ctx) {
      if (st.axis === 'self') { push(el); continue; }
      if (st.axis === 'parent') { const up = parent.get(el); if (up && up !== docNode) push(up); continue; }
      const pool: XmlElement[] = [];
      if (st.axis === 'desc') {
        // descendant-or-self, then the child step: every element below el.
        all(el, pool);
      } else pool.push(...el.children);
      let matched = pool.filter((c) => nameMatches(st.test, c.name));
      for (const pr of st.preds) {
        if (pr.k === 'attr') matched = matched.filter((c) => c.attributes.some((a) => a.name === pr.name && (pr.value === undefined || a.value === pr.value)));
        else if (pr.k === 'child') matched = matched.filter((c) => c.children.some((x) => nameMatches(pr.name, x.name) && textContent(x) === pr.value));
        else if (st.axis === 'desc') {
          // [n] counts among siblings with the same parent, as XPath does for //a[n].
          const byParent = new Map<XmlElement | null | undefined, XmlElement[]>();
          for (const c of matched) { const up = parent.get(c); byParent.set(up, [...(byParent.get(up) ?? []), c]); }
          matched = [...byParent.values()].flatMap((g) => (pr.k === 'last' ? g.slice(-1) : g[pr.n - 1] ? [g[pr.n - 1]] : []));
        } else matched = pr.k === 'last' ? matched.slice(-1) : matched[pr.n - 1] ? [matched[pr.n - 1]] : [];
      }
      matched.forEach(push);
    }
    ctx = next;
  }
  return ctx.filter((el) => el !== docNode).map((el) => ({ t: 'element', el }));
}
