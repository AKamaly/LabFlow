// A small markdown reader for our own guides: headings, paragraphs, bullet and numbered lists, fenced code,
// and inline code and bold. Nothing else is needed, and nothing is ever treated as HTML.

export type Inline = { t: 'text' | 'code' | 'bold'; text: string };
export type Block =
  | { t: 'heading'; level: 1 | 2 | 3; text: string; id: string }
  | { t: 'paragraph'; inline: Inline[] }
  | { t: 'list'; ordered: boolean; items: Inline[][] }
  | { t: 'code'; text: string };

export function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  const re = /`([^`]+)`|\*\*([^*]+)\*\*/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push({ t: 'text', text: text.slice(last, m.index) });
    out.push(m[1] !== undefined ? { t: 'code', text: m[1] } : { t: 'bold', text: m[2] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({ t: 'text', text: text.slice(last) });
  return out;
}

export function parseMarkdown(md: string): Block[] {
  const blocks: Block[] = [];
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  let para: string[] = [];
  let list: { ordered: boolean; items: string[] } | null = null;
  const flushPara = () => { if (para.length) blocks.push({ t: 'paragraph', inline: parseInline(para.join(' ')) }); para = []; };
  const flushList = () => { if (list) blocks.push({ t: 'list', ordered: list.ordered, items: list.items.map(parseInline) }); list = null; };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m: RegExpExecArray | null;
    if (line.startsWith('```')) {
      flushPara(); flushList();
      const code: string[] = [];
      while (++i < lines.length && !lines[i].startsWith('```')) code.push(lines[i]);
      blocks.push({ t: 'code', text: code.join('\n') });
    } else if ((m = /^(#{1,3})\s+(.+)$/.exec(line))) {
      flushPara(); flushList();
      blocks.push({ t: 'heading', level: m[1].length as 1 | 2 | 3, text: m[2].trim(), id: slug(m[2]) });
    } else if ((m = /^\s*(?:(-)|(\d+)\.)\s+(.+)$/.exec(line))) {
      flushPara();
      const ordered = m[2] !== undefined;
      if (list && list.ordered !== ordered) flushList();
      if (!list) list = { ordered, items: [] };
      list.items.push(m[3]);
    } else if (!line.trim()) {
      flushPara(); flushList();
    } else if (list && /^\s+\S/.test(line)) {
      list.items[list.items.length - 1] += ` ${line.trim()}`;
    } else {
      flushList();
      para.push(line.trim());
    }
  }
  flushPara(); flushList();
  return blocks;
}
