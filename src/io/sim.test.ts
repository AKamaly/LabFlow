import { describe, expect, it } from 'vitest';
import { SimInstrument, formatSci } from './sim';

const opts = { timeoutMs: 100, termination: '\n' };

async function ask(sim: SimInstrument, cmd: string): Promise<string> {
  await sim.write(cmd + '\n');
  return sim.read(opts);
}

describe('simulated instruments', () => {
  it('formats %+.6E', () => {
    expect(formatSci(3.3)).toBe('+3.300000E+00');
    expect(formatSci(0)).toBe('+0.000000E+00');
    expect(formatSci(-0.00123456789)).toBe('-1.234568E-03');
    expect(formatSci(12345)).toBe('+1.234500E+04');
  });

  it('sim DMM is deterministic for a seed', async () => {
    const a = new SimInstrument('DMM', 42);
    const b = new SimInstrument('DMM', 42);
    const c = new SimInstrument('DMM', 7);
    const ra: string[] = [];
    const rb: string[] = [];
    const rc: string[] = [];
    for (let i = 0; i < 5; i++) {
      ra.push(await ask(a, 'MEAS:VOLT:DC?'));
      rb.push(await ask(b, 'MEAS:VOLT:DC?'));
      rc.push(await ask(c, 'MEAS:VOLT:DC?'));
    }
    expect(ra).toEqual(rb);
    expect(ra).not.toEqual(rc);
    for (const r of ra) {
      expect(r).toMatch(/^[+-]\d\.\d{6}E[+-]\d{2}$/);
      expect(Math.abs(Number(r) - 3.3)).toBeLessThan(0.02);
    }
    expect(new Set(ra).size).toBeGreaterThan(1);
  });

  it('DMM identifies and accepts CONF', async () => {
    const dmm = new SimInstrument('DMM', 1);
    expect(await ask(dmm, '*IDN?')).toBe('LabFlow,SIM-DMM,0,1.0');
    await dmm.write('CONF:VOLT:DC 10,0.001\n');
    expect(await ask(dmm, 'SYST:ERR?')).toBe('+0,"No error"');
    expect(Number(await ask(dmm, 'measure:voltage:dc?'))).toBeCloseTo(3.3, 1);
  });

  it('PSU reports set volts only when the output is on', async () => {
    const psu = new SimInstrument('PSU', 1);
    expect(await ask(psu, 'MEAS:VOLT?')).toBe('+0.000000E+00');
    await psu.write('VOLT 5.25\n');
    await psu.write('CURR 0.5\n');
    expect(await ask(psu, 'MEAS:VOLT?')).toBe('+0.000000E+00');
    await psu.write('OUTP ON\n');
    expect(await ask(psu, 'MEAS:VOLT?')).toBe('+5.250000E+00');
    expect(await ask(psu, 'VOLT?')).toBe('+5.250000E+00');
    expect(await ask(psu, 'CURR?')).toBe('+5.000000E-01');
    expect(await ask(psu, 'OUTP?')).toBe('1');
    await psu.write('OUTP OFF\n');
    expect(await ask(psu, 'MEAS:VOLT?')).toBe('+0.000000E+00');
  });

  it('SCOPE returns 1000 samples of a 1 kHz sine at 100 kS/s', async () => {
    const scope = new SimInstrument('SCOPE', 1);
    const samples = (await ask(scope, 'WAV:DATA?')).split(',').map(Number);
    expect(samples).toHaveLength(1000);
    expect(samples[0]).toBeCloseTo(0, 6);
    expect(samples[25]).toBeCloseTo(1, 5);       // quarter period = 25 samples
    expect(samples[75]).toBeCloseTo(-1, 5);
    expect(samples[100]).toBeCloseTo(0, 5);      // one period = 100 samples
  });

  it('SCOPE accepts the set-up commands and reports its sample interval', async () => {
    const scope = new SimInstrument('SCOPE', 1);
    await scope.write('CHAN1:SCAL 0.5\nCHAN1:COUP DC\nTIM:SCAL 0.001\nTRIG:LEV 0.2\nWAV:SOUR CHAN1\n');
    expect(await ask(scope, 'SYST:ERR?')).toBe('+0,"No error"');
    expect(await ask(scope, 'WAV:XINC?')).toBe('+1.000000E-05');
  });

  it('an unanswered read times out', async () => {
    const dmm = new SimInstrument('DMM', 1);
    await expect(dmm.read({ timeoutMs: 20, termination: '\n' })).rejects.toMatchObject({ name: 'TimeoutError' });
  });

  it('close rejects a pending read at once', async () => {
    const dmm = new SimInstrument('DMM', 1);
    const p = dmm.read({ timeoutMs: 5000, termination: '\n' });
    const t0 = Date.now();
    await dmm.close();
    await expect(p).rejects.toMatchObject({ name: 'ClosedError' });
    expect(Date.now() - t0).toBeLessThan(100);
  });
});
