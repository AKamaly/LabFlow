// The item tree of a LabVIEW project, library or class file (open XML), read the same way as TestFlow's own
// project parser (src/main/vendor-testflow/parse-lvproj.ts): `<Item Name Type URL>` elements and how they nest.
// What an item's access scope is, which class a class inherits from, and which methods are dynamic dispatch are
// not recorded facts yet: they come from a LibraryXmlProfile, which ships empty until licensed fixtures exist
// (docs/interop/LEGAL.md). Without it, items read as public, classes have no parent, and methods are static, and the
// import report says so.
//
// LabVIEW is a trademark of National Instruments.

export type Scope = 'public' | 'private' | 'protected' | 'community';

export interface XmlItem {
  name: string;
  type: string;
  url?: string;
  attrs: Record<string, string>;
  /** The text between the item's open and close tags ('' when self-closing). */
  inner: string;
  children: XmlItem[];
}

export interface ClassXmlInfo {
  /** File name of the parent class, such as `Sensor.lvclass`. */
  parent?: string;
  /** File name of the class's private data typedef. */
  privateData?: string;
  /** Method VI names that are dynamic dispatch. */
  dynamic?: string[];
}

export interface LibraryXmlProfile {
  id: string;
  itemScope?(item: XmlItem): Scope | undefined;
  classInfo?(xml: string): ClassXmlInfo;
}

export const EMPTY_XML_PROFILE: LibraryXmlProfile = Object.freeze({ id: 'empty' });

const ITEM_RE = /<Item\b([^>]*?)(\/?)>|<\/Item>/g;
const ATTR_RE = /(\w+)\s*=\s*"([^"]*)"/g;

function attrs(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of text.matchAll(ATTR_RE)) out[m[1]] = m[2];
  return out;
}

/** Top-level items, each with its children. */
export const MAX_ITEM_DEPTH = 200;

export function parseItems(xml: string): XmlItem[] {
  const root: XmlItem = { name: '', type: '', attrs: {}, inner: '', children: [] };
  const stack: { item: XmlItem; start: number }[] = [{ item: root, start: 0 }];
  for (const m of xml.matchAll(ITEM_RE)) {
    if (m[0] === '</Item>') {
      if (stack.length > 1) {
        const top = stack.pop()!;
        top.item.inner = xml.slice(top.start, m.index);
      }
      continue;
    }
    const a = attrs(m[1] ?? '');
    const item: XmlItem = { name: a.Name ?? '', type: a.Type ?? '', attrs: a, inner: '', children: [] };
    if (a.URL) item.url = a.URL;
    stack[stack.length - 1].item.children.push(item);
    if (m[2] !== '/') {
      // A plain message instead of a stack overflow on a deeply nested item tree.
      if (stack.length > MAX_ITEM_DEPTH) throw new Error(`The project nests items more than ${MAX_ITEM_DEPTH} deep. LabFlow does not read it.`);
      stack.push({ item, start: (m.index ?? 0) + m[0].length });
    }
  }
  return root.children;
}

/** Decodes the XML entities that can appear in names and URLs. */
export function xmlText(s: string): string {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}
