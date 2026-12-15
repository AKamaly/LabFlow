// Program templates: a template is a folder `<id>.lftpl/` holding a project, its programs and a
// `template.json` { name, description, params: { key, label, default }[] }. Instantiating copies the folder and
// replaces `{{key}}` in file names and in the text of every file (program and project names, labels).
// File > New from Template... lists them (template-ipc.ts holds the menu item, IPC and dialog).
import { promises as fsp } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { z } from 'zod';

const metaSchema = z.object({
  name: z.string().min(1),
  description: z.string().default(''),
  params: z.array(z.object({ key: z.string().regex(/^\w+$/), label: z.string(), default: z.string() })).default([]),
});
export type TemplateInfo = z.infer<typeof metaSchema> & { dir: string; id: string };

/** The templates folder shipped with the app (repo `templates/`). */
export function builtInTemplatesDir(appRoot: string): string {
  return join(appRoot, 'templates');
}

export async function readTemplate(dir: string): Promise<TemplateInfo> {
  const text = await fsp.readFile(join(dir, 'template.json'), 'utf8').catch(() => {
    throw new Error(`${basename(dir)} is not a template: it has no template.json.`);
  });
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new Error(`The template.json of ${basename(dir)} cannot be read: ${(e as Error).message}`);
  }
  const r = metaSchema.safeParse(raw);
  if (!r.success) throw new Error(`The template.json of ${basename(dir)} is not valid: ${r.error.issues[0].path.join('.')}: ${r.error.issues[0].message}`);
  return { ...r.data, dir, id: basename(dir).replace(/\.lftpl$/, '') };
}

/** Every `*.lftpl` folder in `root`, sorted by name. Folders that are not valid templates are skipped. */
export async function listTemplates(root: string): Promise<TemplateInfo[]> {
  const entries = await fsp.readdir(root, { withFileTypes: true }).catch(() => []);
  const out: TemplateInfo[] = [];
  for (const e of entries) {
    if (!e.isDirectory() || !e.name.endsWith('.lftpl')) continue;
    try {
      out.push(await readTemplate(join(root, e.name)));
    } catch {
      // not a template
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

async function walk(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await fsp.readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await walk(p)));
    else out.push(p);
  }
  return out;
}

/** Replaces {{key}} with the value. In JSON files the value is escaped as a JSON string body. */
function fill(text: string, values: Record<string, string>, json: boolean): string {
  return text.replace(/\{\{(\w+)\}\}/g, (m, key: string) => {
    if (!(key in values)) return m;
    return json ? JSON.stringify(values[key]).slice(1, -1) : values[key];
  });
}

/** A file-name-safe version of a value (for {{key}} in file names). */
function safeName(v: string): string {
  const s = v.replace(/[^\w .-]/g, '').trim();
  if (!s) throw new Error('Type a name with at least one letter or digit.');
  return s;
}

/**
 * Copies the template in `dir` into the new folder `target` with the parameters filled in, and returns the
 * path of the new project file. `target` must not exist yet, or be an empty folder. Missing parameters take
 * their defaults.
 */
export async function instantiateTemplate(dir: string, target: string, params: Record<string, string>): Promise<string> {
  const info = await readTemplate(dir);
  const values: Record<string, string> = {};
  for (const p of info.params) values[p.key] = (params[p.key] ?? '').trim() || p.default;
  const existing = await fsp.readdir(target).catch(() => null);
  if (existing && existing.length) throw new Error(`The folder ${target} is not empty. Pick a new folder for the project.`);
  const names: Record<string, string> = {};
  for (const [k, v] of Object.entries(values)) names[k] = safeName(v);

  let projectPath = '';
  await fsp.mkdir(target, { recursive: true });
  for (const src of await walk(dir)) {
    const rel = relative(dir, src);
    if (rel === 'template.json') continue;
    const dest = join(target, fill(rel, names, false));
    await fsp.mkdir(join(dest, '..'), { recursive: true });
    const isText = /\.(lfp|lfproj|lfpoly|lftype|json|md|txt|csv)$/i.test(src);
    if (isText) {
      const text = await fsp.readFile(src, 'utf8');
      await fsp.writeFile(dest, fill(text, values, /\.(lfp|lfproj|lfpoly|lftype|json)$/i.test(src)), 'utf8');
    } else {
      await fsp.copyFile(src, dest);
    }
    if (dest.endsWith('.lfproj') && !projectPath) projectPath = dest;
  }
  if (!projectPath) throw new Error(`The template ${info.name} has no project file.`);
  return projectPath;
}
