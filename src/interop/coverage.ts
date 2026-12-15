// Function map coverage: counts the function uses in a set of decoded VIs and how many the map covers.
// scripts/map-coverage.mjs prints this for the fixtures folder and for the synthetic suite.
//
// LabVIEW is a trademark of National Instruments.
import { walkDecoded, type DecodedVi } from './decoded';
import type { FunctionMap } from './function-map';

export const COVERAGE_BAR = 0.95;

export interface FunctionUse { name: string; primId?: number; viLibPath?: string; count: number }

/** Every primitive and every library VI call, counted by name. Calls to the user's own VIs are not counted. */
export function functionUses(vis: DecodedVi[]): FunctionUse[] {
  const byName = new Map<string, FunctionUse>();
  for (const vi of vis) {
    walkDecoded(vi.diagram, (n) => {
      if (n.kind !== 'function' && !(n.kind === 'subvi' && n.viLibPath)) return;
      const key = n.name.toLowerCase();
      const u = byName.get(key);
      if (u) u.count++;
      else byName.set(key, { name: n.name, primId: n.kind === 'function' ? n.primId : undefined, viLibPath: n.viLibPath, count: 1 });
    });
  }
  return [...byName.values()];
}

export interface CoverageRow { name: string; count: number; kind?: string }
export interface CoverageReport { vis: number; uses: number; mappedUses: number; ratio: number; mapped: CoverageRow[]; unmapped: CoverageRow[] }

const ranked = (a: CoverageRow, b: CoverageRow) => b.count - a.count || a.name.localeCompare(b.name);

export function coverageReport(vis: DecodedVi[], map: FunctionMap): CoverageReport {
  const uses = functionUses(vis);
  const mapped: CoverageRow[] = [];
  const unmapped: CoverageRow[] = [];
  for (const u of uses) {
    const e = map.lookup(u);
    if (e) mapped.push({ name: u.name, count: u.count, kind: e.target.kind });
    else unmapped.push({ name: u.name, count: u.count });
  }
  const total = uses.reduce((s, u) => s + u.count, 0);
  const hit = mapped.reduce((s, u) => s + u.count, 0);
  return { vis: vis.length, uses: total, mappedUses: hit, ratio: total === 0 ? 1 : hit / total, mapped: mapped.sort(ranked), unmapped: unmapped.sort(ranked) };
}

export function formatPercent(r: number): string {
  return `${(Math.floor(r * 1000) / 10).toFixed(1)}%`;
}

/** A plain text report: the totals line, then mapped and unmapped functions ranked by uses. */
export function formatCoverage(title: string, r: CoverageReport): string {
  const lines = [`${title}: ${r.vis} VI${r.vis === 1 ? '' : 's'}, ${r.uses} function uses, ${r.mappedUses} mapped (${formatPercent(r.ratio)}).`];
  if (r.unmapped.length) {
    lines.push('  Unmapped:');
    for (const u of r.unmapped) lines.push(`    ${String(u.count).padStart(5)}  ${u.name}`);
  }
  if (r.mapped.length) {
    lines.push('  Mapped:');
    for (const u of r.mapped) lines.push(`    ${String(u.count).padStart(5)}  ${u.name} -> ${u.kind}`);
  }
  return lines.join('\n');
}
