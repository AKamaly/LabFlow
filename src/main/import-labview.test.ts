import { mkdtemp, readFile, rm, mkdir, writeFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseProgram, parseProject } from '../shared/model/schema';
import { importLabviewProject, planLabviewImport, STUB_DESCRIPTION } from './import-labview';

// Our own small fixtures: a project file and a byte file with embedded strings.
const LVPROJ = `<?xml version='1.0' encoding='UTF-8'?>
<Project Type="Project" LVVersion="0">
  <Item Name="My Computer" Type="My Computer">
    <Item Name="Drivers" Type="Folder">
      <Item Name="Dmm_Read.vi" Type="VI" URL="vis/Dmm_Read.vi"/>
      <Item Name="Psu_Set.vi" Type="VI" URL="vis/Psu_Set.vi"/>
    </Item>
    <Item Name="Main Test.vi" Type="VI" URL="Main Test.vi"/>
    <Item Name="Bench.lvclass" Type="LVClass" URL="Bench.lvclass"/>
    <Item Name="Dependencies" Type="Dependencies">
      <Item Name="vendor_support.vi" Type="VI" URL="vendor_support.vi"/>
    </Item>
  </Item>
</Project>`;

function bytesWith(...strings: string[]): Uint8Array {
  const parts: number[] = [0, 1, 2, 255, 7];
  for (const s of strings) parts.push(0, 0, ...Buffer.from(s, 'latin1'), 0, 9);
  return new Uint8Array(parts);
}
const DMM_BYTES = bytesWith('GPIB0::22::INSTR', 'Dev1/ai0:3', 'Helper_Scale.vi', 'Rig.lvclass');
const PSU_BYTES = bytesWith('TCPIP0::192.168.1.20::inst0::INSTR', 'GPIB0::22::INSTR');

function plan() {
  return planLabviewImport({
    xml: LVPROJ,
    fileName: 'Bench.lvproj',
    viBytes: new Map([['vis/Dmm_Read.vi', DMM_BYTES], ['vis/Psu_Set.vi', PSU_BYTES]]),
  });
}

describe('LabVIEW project import', () => {
  it('import creates stubs with the VI names', () => {
    const p = plan();
    expect(p.programs.map((x) => x.doc.name)).toEqual(['Dmm_Read', 'Psu_Set', 'Main Test']);
    expect(p.programs.every((x) => x.doc.description === STUB_DESCRIPTION)).toBe(true);
    expect(p.programs.map((x) => x.file)).toEqual(['Dmm_Read.lfp', 'Psu_Set.lfp', 'Main Test.lfp']);
    expect(p.project.programs).toEqual(p.programs.map((x) => x.file));
    expect(p.project.name).toBe('Bench');
    expect(p.programs.some((x) => x.doc.name.includes('vendor_support'))).toBe(false);
  });

  it('VISA strings become aliases', () => {
    const { instruments } = plan().project;
    expect(instruments).toEqual([
      { alias: 'gpib-1', resource: 'GPIB0::22::INSTR' },
      { alias: 'tcpip-1', resource: 'TCPIP0::192.168.1.20::inst0::INSTR' },
    ]);
  });

  it('the report says diagrams were not imported', () => {
    const r = plan().report;
    expect(r).toContain('diagrams were not imported');
    expect(r).toContain('cannot be read outside LabVIEW');
    expect(r).toContain('Helper_Scale.vi');
    expect(r).toContain('Rig.lvclass');
    expect(r).toContain('Bench.lvclass');
    expect(r).toContain('Dev1/ai0:3');
    expect(r).toContain('LabVIEW is a trademark of National Instruments.');
    expect(r).not.toContain('—');
  });

  it('rejects a file that is not a project', () => {
    expect(() => planLabviewImport({ xml: 'nope', fileName: 'x.lvproj' })).toThrow(/Not a readable/);
  });

  describe('on disk', () => {
    let dir = '';
    afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }); });
    it('writes valid files', async () => {
      dir = await mkdtemp(join(tmpdir(), 'lf-lvimport-'));
      await mkdir(join(dir, 'vis'));
      await writeFile(join(dir, 'Bench.lvproj'), LVPROJ);
      await writeFile(join(dir, 'vis', 'Dmm_Read.vi'), DMM_BYTES);
      const res = await importLabviewProject(join(dir, 'Bench.lvproj'));
      expect(res.programs).toHaveLength(3);
      expect(res.aliases).toBe(1);
      expect((await readdir(res.outDir)).sort()).toContain('IMPORT-REPORT.md');
      const proj = parseProject(await readFile(res.projectPath, 'utf8'));
      expect(proj.ok).toBe(true);
      const prog = parseProgram(await readFile(join(res.outDir, 'Dmm_Read.lfp'), 'utf8'));
      expect(prog.ok).toBe(true);
      expect(await readFile(res.reportPath, 'utf8')).toContain('2 listed VI file(s) could not be read');
    });
  });
});
