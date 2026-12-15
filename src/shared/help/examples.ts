// The examples index (examples/index.json) and the helpers the browser uses. Pure.
import type { ProgramDoc, Diagram } from '../model/types';

export interface ExampleEntry { path: string; title: string; tags: string[]; description: string }

export function allTags(entries: ExampleEntry[]): string[] {
  return [...new Set(entries.flatMap((e) => e.tags))].sort((a, b) => a.localeCompare(b));
}

/** Every chosen tag must be on the example. Every word of the query must be in the title, tags or description. */
export function filterExamples(entries: ExampleEntry[], query: string, tags: string[]): ExampleEntry[] {
  const ws = query.toLowerCase().split(/\s+/).filter(Boolean);
  return entries.filter((e) => {
    if (!tags.every((t) => e.tags.includes(t))) return false;
    const hay = `${e.title} ${e.tags.join(' ')} ${e.description}`.toLowerCase();
    return ws.every((w) => hay.includes(w));
  });
}

/** Paths of the subprograms a program calls, relative to its own folder, nested frames included. */
export function subprogramPaths(doc: ProgramDoc): string[] {
  const found = new Set<string>();
  const walk = (d: Diagram) => {
    for (const n of d.nodes) {
      if (n.kind === 'sub' && typeof n.config['path'] === 'string') found.add(n.config['path'] as string);
      for (const f of n.frames ?? []) walk(f.diagram);
    }
  };
  walk(doc.diagram);
  return [...found];
}
