// File > Import LabVIEW Project. planLabviewImport plans named stubs from the project structure only.
// importLabviewProject now runs the full importer, which translates every VI it can decode.
// LabVIEW is a trademark of National Instruments.
import { basename } from 'node:path';
import { newProgram } from '../shared/model/schema';
import type { ProgramDoc, ProjectDoc } from '../shared/model/types';
import { importFromLabview, type ImportOptions } from './import/index';
import { LV_PROFILE } from '../interop/lvprofile';
import { parseLabviewProject } from './vendor-testflow/parse-lvproj';
import { scanLabviewVi } from './vendor-testflow/scan-vi';

export const STUB_DESCRIPTION = 'Imported name only. Rebuild the logic in LabFlow.';

export interface ImportInput {
  /** The text of the .lvproj file. */
  xml: string;
  /** The .lvproj file name (a path is fine). */
  fileName: string;
  /** Bytes of the VI files that could be read, keyed by the URL the project lists. Missing ones are skipped. */
  viBytes?: Map<string, Uint8Array>;
}

export interface ImportPlan {
  project: ProjectDoc;
  /** One stub per VI, with the file name it should be saved under. */
  programs: { file: string; doc: ProgramDoc }[];
  report: string;
}

const VISA_RE = /\b(?:GPIB|USB|TCPIP|ASRL|PXI|VXI)\d*::[^\s"'<>\x00]+/gi;

function safeFile(name: string, used: Set<string>): string {
  const stem = name.replace(/\.vi$/i, '').replace(/[^A-Za-z0-9 _.\-]/g, '_').trim() || 'program';
  let candidate = stem;
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = `${stem}-${n}`;
  used.add(candidate.toLowerCase());
  return `${candidate}.lfp`;
}

function addAll(into: string[], values: Iterable<string>): void {
  for (const v of values) if (!into.includes(v)) into.push(v);
}

export function planLabviewImport(input: ImportInput): ImportPlan {
  const parsed = parseLabviewProject(input.xml, input.fileName);
  const failed = parsed.diagnostics.find((d) => d.level === 'failed');
  if (failed) throw new Error(failed.message);

  const used = new Set<string>();
  const programs = parsed.steps.map((s) => {
    const doc = newProgram(s.name.replace(/\.vi$/i, ''));
    doc.description = STUB_DESCRIPTION;
    return { file: safeFile(s.name, used), doc };
  });

  // Everything we scan for strings: each readable VI, plus the project text itself.
  const subVis: string[] = [];
  const classes: string[] = [];
  const daqmx: string[] = [];
  const visa: string[] = [];
  const scanned: Uint8Array[] = [new TextEncoder().encode(input.xml)];
  for (const [url, bytes] of input.viBytes ?? []) {
    scanned.push(bytes);
    const scan = scanLabviewVi(bytes, basename(url.replace(/\\/g, '/')));
    for (const h of scan.instrumentHints) {
      if (h.origin === 'daqmx-channel') addAll(daqmx, [h.raw]);
      else if (h.origin === 'vi-name' && h.raw !== basename(url.replace(/\\/g, '/'))) {
        if (/\.lvclass$/i.test(h.raw)) addAll(classes, [h.raw]);
        else if (/\.vi$/i.test(h.raw)) addAll(subVis, [h.raw]);
      }
    }
  }
  // Classes the project itself lists.
  for (const m of input.xml.matchAll(/<Item\b[^>]*\bName="([^"]+)"[^>]*\bType="LVClass"|<Item\b[^>]*\bType="LVClass"[^>]*\bName="([^"]+)"/g)) {
    addAll(classes, [m[1] ?? m[2]]);
  }
  for (const bytes of scanned) {
    const ascii = Array.from(bytes, (b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '\x00')).join('');
    addAll(visa, (ascii.match(VISA_RE) ?? []).map((v) => v.trim()));
    if (bytes === scanned[0]) {
      for (const c of scanDaqmx(ascii)) addAll(daqmx, [c]);
    }
  }
  const projectVis = new Set(parsed.steps.map((s) => s.name.toLowerCase()));
  const otherSubVis = subVis.filter((v) => !projectVis.has(v.toLowerCase()));

  const counters = new Map<string, number>();
  const instruments = visa.map((resource) => {
    const iface = (/^[A-Za-z]+/.exec(resource)?.[0] ?? 'visa').toLowerCase();
    const n = (counters.get(iface) ?? 0) + 1;
    counters.set(iface, n);
    return { alias: `${iface}-${n}`, resource };
  });

  const projectName = parsed.name;
  const project: ProjectDoc = {
    format: 'labflow.project',
    version: 1,
    name: projectName,
    programs: programs.map((p) => p.file),
    instruments,
  };

  const lines: string[] = [];
  lines.push(`# Import report: ${projectName}`, '');
  lines.push(`Source: ${basename(input.fileName)}`, '');
  lines.push('## Diagrams were not imported', '');
  lines.push(
    'Only names and strings were read. The diagrams were not imported because they cannot be read outside LabVIEW.',
    'Each program below is an empty stub that carries the original name. Rebuild its logic in LabFlow from the list of',
    'VISA resources, subVIs, classes and channels in this report.',
    '',
  );
  lines.push(`## Programs (${programs.length})`, '');
  if (programs.length === 0) lines.push('None found.');
  parsed.steps.forEach((s, i) => lines.push(`- ${s.name} -> ${programs[i].file}`));
  const section = (title: string, items: string[], none: string) => {
    lines.push('', `## ${title} (${items.length})`, '');
    if (items.length === 0) lines.push(none);
    else for (const x of items) lines.push(`- ${x}`);
  };
  section('SubVIs found', otherSubVis, 'None found in the files that could be read.');
  section('Classes found', classes, 'None found.');
  section('DAQmx channels found', daqmx, 'None found. LabFlow does not drive these channels yet.');
  lines.push('', `## Instrument aliases (${instruments.length})`, '');
  if (instruments.length === 0) lines.push('No VISA resource strings were found.');
  else {
    for (const i of instruments) lines.push(`- ${i.alias} = ${i.resource}`);
    lines.push('', 'These strings are copied as written. Replace each with the address LabFlow should use on this Mac, such as TCPIP::host::5025::SOCKET.');
  }
  const unread = parsed.steps.length - (input.viBytes?.size ?? 0);
  if (unread > 0) lines.push('', `${unread} listed VI file(s) could not be read, so strings inside them were not scanned.`);
  lines.push('', 'LabVIEW is a trademark of National Instruments.', '');
  return { project, programs, report: lines.join('\n') };
}

function scanDaqmx(ascii: string): string[] {
  return (ascii.match(/\bDev\d+\/[a-z]{2,}\d+(?::\d+)?\b/gi) ?? []).map((s) => s.trim());
}

export interface ImportResult {
  projectPath: string;
  reportPath: string;
  outDir: string;
  programs: string[];
  aliases: number;
}

/**
 * Reads the .lvproj and everything it lists, translates each VI that can be decoded and writes the
 * project, the programs, typedefs, classes, libraries and IMPORT-REPORT.md into outDir. VIs that cannot be decoded
 * (protected, missing, or waiting for the format profile) become bridge-only stubs. See src/main/import.
 */
export async function importLabviewProject(lvprojPath: string, outDir?: string, opts: ImportOptions = {}): Promise<ImportResult> {
  const r = await importFromLabview(lvprojPath, { profile: LV_PROFILE, ...opts, outDir });
  return { projectPath: r.projectPath, reportPath: r.reportPath, outDir: r.outDir, programs: r.programs, aliases: r.aliases };
}
