// Crash recovery. Every 30 s main writes each dirty doc here; a save or close clears it. On the next
// launch, whatever is left was not saved before LabFlow stopped, and the user is offered Restore or Discard.
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { renameRetry } from './files';
import { parseProgram, serializeProgram } from '../shared/model/schema';
import type { ProgramDoc } from '../shared/model/types';

export interface RecoveryEntry { docId: string; path: string | null; savedAt: number; name: string }

interface StoredEntry { docId: string; path: string | null; savedAt: number; doc: string }

const SAFE_ID = /^[A-Za-z0-9_-]+$/;

/** Stored in `<appData>/recovery/` (main passes that folder; see app-data.ts). */
export class RecoveryStore {
  constructor(private readonly dir: string, private readonly now: () => number = Date.now) {}

  private file(docId: string): string {
    if (!SAFE_ID.test(docId)) throw new Error(`"${docId}" is not a valid recovery id.`);
    return join(this.dir, `${docId}.json`);
  }

  async write(docId: string, doc: ProgramDoc, path: string | null): Promise<void> {
    const file = this.file(docId);
    await mkdir(this.dir, { recursive: true });
    const entry: StoredEntry = { docId, path, savedAt: this.now(), doc: serializeProgram(doc) };
    const tmp = `${file}.tmp`;
    await writeFile(tmp, JSON.stringify(entry));
    await renameRetry(tmp, file);   // Windows: rides out a scanner holding the old file
  }

  async list(): Promise<RecoveryEntry[]> {
    let names: string[];
    try {
      names = await readdir(this.dir);
    } catch {
      return [];
    }
    const out: RecoveryEntry[] = [];
    for (const n of names.filter((x) => x.endsWith('.json')).sort()) {
      const e = await this.load(join(this.dir, n));
      if (e) out.push({ docId: e.entry.docId, path: e.entry.path, savedAt: e.entry.savedAt, name: e.doc.name });
    }
    return out;
  }

  async read(docId: string): Promise<ProgramDoc> {
    const e = await this.load(this.file(docId));
    if (!e) throw new Error('This recovered program could not be read.');
    return e.doc;
  }

  async clear(docId: string): Promise<void> {
    await rm(this.file(docId), { force: true });
  }

  private async load(file: string): Promise<{ entry: StoredEntry; doc: ProgramDoc } | null> {
    try {
      const entry = JSON.parse(await readFile(file, 'utf8')) as StoredEntry;
      if (!entry || typeof entry.docId !== 'string' || typeof entry.doc !== 'string') return null;
      const parsed = parseProgram(entry.doc);
      return parsed.ok ? { entry, doc: parsed.doc } : null;
    } catch {
      return null;
    }
  }
}
