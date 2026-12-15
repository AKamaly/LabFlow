import { afterEach, describe, expect, it } from 'vitest';
import type { SessionPoolLike } from '../../engine/registry';
import { LIBRARY_FILES } from './library';
import {
  addDrivers, blockPayload, driverFor, driverLibrary, fillTemplate, matchDriver, noteOpenedSession, parseReply,
  resetDriverLibrary, runOp, DriverError,
} from './runtime';
import { parseDriver, type Driver } from './schema';

const never = () => new AbortController().signal;

const ut8805e: Driver = {
  format: 'labflow.driver', version: 1, class: 'dmm', name: 'UNI-T UT8805E',
  match: { idn: '^[^,]*,\\s*UT8805E(?![A-Z0-9])' },
  ops: { 'configure.vdc': { write: ['CONF:VOLT:DC', 'VOLT:DC:RANG {{range}}'] }, read: { query: 'READ?', parse: 'number' } },
};

/** A scripted pool: replies come from `answer`, and every call is logged. */
function scripted(answer: (cmd: string) => string, idn?: string, reads: string[] = []): SessionPoolLike & { log: string[] } {
  const log: string[] = [];
  return {
    log,
    open: async () => 's1',
    query: async (_id, cmd) => { log.push(`query ${cmd}`); return answer(cmd); },
    write: async (_id, cmd) => { log.push(`write ${cmd}`); },
    read: async () => { log.push('read'); return reads.shift() ?? ''; },
    close: async () => {},
    closeAll: async () => {},
    clear: async () => {},
    discover: async () => [],
    info: () => ({ resource: 'TCPIP0::h::INSTR', simulated: false, idn }),
  };
}

afterEach(() => resetDriverLibrary());

describe('driver files', () => {
  it('every shipped driver is valid', () => {
    expect(Object.keys(LIBRARY_FILES).length).toBeGreaterThanOrEqual(5);
    for (const [file, data] of Object.entries(LIBRARY_FILES)) {
      const d = parseDriver(data, file);
      expect('error' in d ? d.error : 'ok').toBe('ok');
    }
    const classes = driverLibrary().map((d) => d.class);
    expect(classes).toEqual(expect.arrayContaining(['dmm', 'psu', 'scope']));
  });

  it('refuses unknown operations, missing required ones and bad patterns', () => {
    const base = { format: 'labflow.driver', version: 1, class: 'dmm', match: { idn: 'X' } };
    expect(parseDriver({ ...base, ops: { read: { query: 'READ?' }, 'configure.vdc': { write: ['CONF'] }, zap: { write: ['Z'] } } }))
      .toEqual({ error: expect.stringContaining('"zap" is not a dmm operation') });
    expect(parseDriver({ ...base, ops: { 'configure.vdc': { write: ['CONF'] } } }))
      .toEqual({ error: 'driver: a dmm driver needs the "read" operation.' });
    expect(parseDriver({ ...base, match: { idn: '(' }, ops: {} }))
      .toEqual({ error: 'driver: match.idn: match.idn is not a valid regular expression.' });
    expect(parseDriver({ ...base, ops: { read: {} } })).toEqual({ error: expect.stringContaining('needs a write list or a query') });
  });
});

describe('driver selection', () => {
  it('driver chosen by IDN regex', () => {
    const drivers = [...driverLibrary(), ut8805e];
    expect(matchDriver('UNI-T,UT8805E,C123,1.02', 'dmm', drivers)?.name).toBe('UNI-T UT8805E');
    expect(matchDriver('uni-t,ut8805e,C123,1.02', 'dmm', drivers)?.name).toBe('UNI-T UT8805E');
    // A longer model is not the same instrument: the catch-all takes it.
    expect(matchDriver('UNI-T,UT8805E2,C123,1.02', 'dmm', drivers)?.name).toBe('Generic SCPI-99 multimeter');
    expect(matchDriver('Keysight Technologies,34465A,MY1,A.03', 'dmm', drivers)?.name).toBe('Generic SCPI-99 multimeter');
    expect(matchDriver('LabFlow,SIM-DMM,0,1.0', 'dmm', drivers)?.name).toBe('LabFlow simulated DMM');
    expect(matchDriver('LabFlow,SIM-DMM,0,1.0', 'psu', drivers)).toBeNull();
  });

  it('a session with a known IDN binds at open; otherwise *IDN? is asked once', async () => {
    const known = scripted(() => '', 'LabFlow,SIM-PSU,0,1.0');
    noteOpenedSession(known, 's1');
    expect((await driverFor(known, 's1', 'psu', never())).driver.name).toBe('LabFlow simulated power supply');
    expect(known.log).toEqual([]);

    const unknown = scripted((c) => (c === '*IDN?' ? 'UNI-T,UT8805E,C1,1.0\n' : ''));
    addDrivers([ut8805e]);
    expect((await driverFor(unknown, 's1', 'dmm', never())).driver.name).toBe('UNI-T UT8805E');
    expect((await driverFor(unknown, 's1', 'dmm', never())).driver.name).toBe('UNI-T UT8805E');
    expect(unknown.log).toEqual(['query *IDN?']);
  });

  it('5601 names the class and the IDN', async () => {
    const pool = scripted(() => '', 'LabFlow,SIM-DMM,0,1.0');
    await expect(driverFor(pool, 's1', 'eload', never())).rejects.toMatchObject({ code: 5601, message: "No eload driver matches 'LabFlow,SIM-DMM,0,1.0'" });
  });
});

describe('templates and replies', () => {
  it('fills placeholders, maps values and leaves out lines with no value', () => {
    expect(fillTemplate('VOLT {{volts}}', { volts: 1.5 })).toBe('VOLT 1.5');
    expect(fillTemplate('CHAN{{ channel }}:COUP {{coupling}}', { channel: 2, coupling: 'ac' }, { coupling: { ac: 'AC' } })).toBe('CHAN2:COUP AC');
    expect(fillTemplate('VOLT:DC:NPLC {{nplc}}', {})).toBeNull();
    expect(() => fillTemplate('X {{shape}}', { shape: 'heart' }, { shape: { sine: 'SIN' } })).toThrow(/no value for shape "heart"/);
    expect(() => fillTemplate('VOLT {{v}}', { v: Number.NaN })).toThrow(DriverError);
  });

  it('parses numbers, number lists and IEEE 488.2 blocks', () => {
    expect(parseReply('+3.300100E+00', 'number')).toBeCloseTo(3.3001);
    expect(parseReply('1,2.5,-3e-1', 'csvNumbers', 2)).toEqual([2, 5, -0.6]);
    expect(parseReply('#15ABCDE', 'ieee488Block')).toEqual([65, 66, 67, 68, 69]);
    expect(parseReply('#9000000011-1.0,0.5,2\n', 'ieee488Block')).toEqual([-1, 0.5, 2]);
    expect(parseReply('#0\x01\x02', 'ieee488Block', 0.5)).toEqual([0.5, 1]);
    expect(() => parseReply('ERR', 'number', 1, 'READ?')).toThrow("READ? replied 'ERR', no number");
    expect(() => parseReply('1,2', 'ieee488Block')).toThrow(/Expected an IEEE 488.2 block/);
    expect(() => parseReply('#3100AB', 'ieee488Block')).toThrow(/cut-short/);
    expect(blockPayload('#2')).toEqual({ payload: '', complete: false });
  });

  it('runOp reads on when a binary block holds the termination byte', async () => {
    const driver: Driver = { format: 'labflow.driver', version: 1, class: 'scope', match: { idn: 'X' },
      ops: { acquire: { write: ['WAV:SOUR CHAN{{channel}}'], query: 'WAV:DATA?', parse: 'ieee488Block', scale: 1 } } };
    // Payload bytes 1, 10 (the line feed), 2: the first read stops at the line feed.
    const pool = scripted(() => '#13\x01', undefined, ['\x02']);
    expect(await runOp(pool, 's1', driver, 'acquire', { channel: 1 }, never())).toEqual([1, 10, 2]);
    expect(pool.log).toEqual(['write WAV:SOUR CHAN1', 'query WAV:DATA?', 'read']);
  });

  it('runOp refuses an operation the driver lacks', async () => {
    await expect(runOp(scripted(() => ''), 's1', ut8805e, 'configure.iac', {}, never()))
      .rejects.toMatchObject({ code: 5602, message: "The UNI-T UT8805E driver has no 'configure.iac' operation" });
  });
});
