// Compile results for the shell: rerun 150 ms after each edit, and pick out one doc's errors.
import { useEffect } from 'react';
import type { CompileError } from '../../engine/contracts';
import type { CompileSummary } from '../../shared/ipc';
import { flowId } from '../diagram/model';
import { useMirror } from '../store/mirror';

/**
 * The errors and coercion keys that belong to this doc's own diagram (not its subprograms).
 * The compiler keys a program by its absolute path, or `untitled:<docId>` when unsaved (main/run-docs.ts docKey,
 * confirmed by compile.test.ts). The doc id is accepted too.
 */
export function compileErrorsFor(summary: CompileSummary | undefined, docId: string, path: string | null, programId?: string):
  { errors: CompileError[]; coercions: string[] } {
  if (!summary) return { errors: [], coercions: [] };
  const mine = (p: string) => p === (path ?? `untitled:${docId}`) || p === path || p === programId || p === docId;
  return {
    errors: summary.ok ? [] : summary.errors.filter((e) => mine(e.program)),
    coercions: summary.coercions.filter((c) => mine(c.program)).map((c) => flowId(c.frame, c.wireId)),
  };
}

const compileSeq: Record<string, number> = {};

/** Recompiles the active doc 150 ms after it changes. */
export function useCompileOnEdit(): void {
  const activeDoc = useMirror((s) => s.activeDoc);
  const doc = useMirror((s) => (s.activeDoc ? s.docs[s.activeDoc] : undefined));
  useEffect(() => {
    if (!activeDoc || !doc) return;
    const t = setTimeout(() => {
      // Minor 6: replies can land out of order; only the newest request for a doc may set its result.
      const seq = (compileSeq[activeDoc] = (compileSeq[activeDoc] ?? 0) + 1);
      void window.lf.doc.compile(activeDoc).then((r) => {
        if (compileSeq[activeDoc] === seq) useMirror.getState().setCompile(activeDoc, r);
      }).catch(() => undefined);
    }, 150);
    return () => clearTimeout(t);
  }, [activeDoc, doc]);
}
