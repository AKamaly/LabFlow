// Fuzzy search for Quick Add and the palettes. Pure, no DOM.

export interface CatalogEntry { id: string; title: string; aliases: string[]; category: string; kind: 'node' | 'control' | 'sub' }

function isWordStart(original: string, i: number): boolean {
  if (i === 0) return true;
  const prev = original[i - 1], cur = original[i];
  if (!/[a-z0-9]/i.test(prev)) return true;
  return prev >= 'a' && prev <= 'z' && cur >= 'A' && cur <= 'Z';
}

/**
 * 0 when `query` is not a subsequence of `text`. Otherwise at least 1, plus the best alignment's bonuses:
 * +10 when the match starts at the first character, +5 for each matched character that starts a word,
 * +1 for each matched character that directly follows the previous matched character (a contiguous run).
 */
export function fuzzyScore(query: string, text: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const t = text.toLowerCase();
  if (q.length > t.length) return 0;
  const memo = new Map<number, number>();
  // best(qi, ti, prevMatched): best bonus matching q[qi..] in t[ti..]; -1 when impossible.
  const best = (qi: number, ti: number, prev: number): number => {
    if (qi === q.length) return 0;
    const key = (qi * (t.length + 1) + ti) * (t.length + 2) + (prev + 1);
    const hit = memo.get(key);
    if (hit !== undefined) return hit;
    let top = -1;
    for (let i = ti; i <= t.length - (q.length - qi); i++) {
      if (t[i] !== q[qi]) continue;
      const rest = best(qi + 1, i + 1, i);
      if (rest < 0) continue;
      let bonus = 0;
      if (qi === 0 && i === 0) bonus += 10;
      if (isWordStart(text, i)) bonus += 5;
      if (prev === i - 1 && qi > 0) bonus += 1;
      top = Math.max(top, bonus + rest);
    }
    memo.set(key, top);
    return top;
  };
  const b = best(0, 0, -1);
  return b < 0 ? 0 : Math.max(1, b);
}

/**
 * Bonus for how directly `text` names the query: the whole text (+30), its start (+12), or a whole run of it
 * starting a word (+6). A scattered subsequence ("while" in "Butterworth Filter") gets none, so real names win.
 */
function directBonus(query: string, text: string): number {
  const q = query.trim().toLowerCase().replace(/\s+/g, ' ');
  const t = text.toLowerCase();
  if (!q) return 0;
  if (t === q) return 30;
  if (t.startsWith(q)) return 12;
  const at = t.indexOf(q);
  return at > 0 && !/[a-z0-9]/.test(t[at - 1]) ? 6 : 0;
}

function textScore(query: string, text: string): number {
  const s = fuzzyScore(query, text);
  return s ? s + directBonus(query, text) : 0;
}

function entryScore(query: string, e: CatalogEntry): number {
  let top = textScore(query, e.title);
  for (const a of e.aliases) top = Math.max(top, textScore(query, a));
  // The id is a weaker signal than what the user reads.
  top = Math.max(top, Math.floor(fuzzyScore(query, e.id) / 2));
  return top;
}

/** The top 20 entries for a query, best first, ties broken by title. An empty query lists the first 20 by title. */
export function searchCatalog(query: string, entries: CatalogEntry[]): CatalogEntry[] {
  const byTitle = (a: CatalogEntry, b: CatalogEntry) => a.title.localeCompare(b.title);
  if (!query.trim()) return [...entries].sort(byTitle).slice(0, 20);
  return entries
    .map((e) => ({ e, s: entryScore(query, e) }))
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s || byTitle(a.e, b.e))
    .slice(0, 20)
    .map((x) => x.e);
}
