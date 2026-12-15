import { describe, expect, it } from 'vitest';
import { formatTcpipInstr, parseTcpipInstr } from './tcpip-instr';

describe('parseTcpipInstr', () => {
  it.each([
    ['TCPIP0::192.168.1.10::INSTR', { kind: 'vxi11', board: 0, host: '192.168.1.10', device: 'inst0' }],
    ['TCPIP::scope.local::INSTR', { kind: 'vxi11', board: 0, host: 'scope.local', device: 'inst0' }],
    ['TCPIP1::10.0.0.5::inst0::INSTR', { kind: 'vxi11', board: 1, host: '10.0.0.5', device: 'inst0' }],
    ['tcpip0::10.0.0.5::INST1::instr', { kind: 'vxi11', board: 0, host: '10.0.0.5', device: 'inst1' }],
    ['TCPIP0::10.0.0.5::gpib0,7::INSTR', { kind: 'vxi11', board: 0, host: '10.0.0.5', device: 'gpib0,7' }],
    ['TCPIP0::10.0.0.5::hislip0::INSTR', { kind: 'hislip', board: 0, host: '10.0.0.5', subAddress: 'hislip0', port: 4880 }],
    ['TCPIP0::10.0.0.5::hislip0,4881::INSTR', { kind: 'hislip', board: 0, host: '10.0.0.5', subAddress: 'hislip0', port: 4881 }],
    ['TCPIP0::k-34465a::HiSLIP1::INSTR', { kind: 'hislip', board: 0, host: 'k-34465a', subAddress: 'hislip1', port: 4880 }],
    ['TCPIP0::[fe80::1]::hislip0::INSTR', { kind: 'hislip', board: 0, host: 'fe80::1', subAddress: 'hislip0', port: 4880 }],
    ['TCPIP0::[::1]::INSTR', { kind: 'vxi11', board: 0, host: '::1', device: 'inst0' }],
  ])('parses %s', (s, want) => {
    expect(parseTcpipInstr(s)).toEqual(want);
  });

  it.each([
    ['TCPIP0::10.0.0.5::5025::SOCKET', 'Not a TCPIP INSTR resource: TCPIP0::10.0.0.5::5025::SOCKET'],
    ['USB0::0x0957::0x1755::MY1::INSTR', 'Not a TCPIP INSTR resource: USB0::0x0957::0x1755::MY1::INSTR'],
    ['TCPIP0::::INSTR', 'Missing host in TCPIP0::::INSTR'],
    ['TCPIP0::10.0.0.5::hislip0,99999::INSTR', 'Bad HiSLIP port in TCPIP0::10.0.0.5::hislip0,99999::INSTR'],
    ['TCPIP0::10.0.0.5::hislip0,abc::INSTR', 'Bad HiSLIP port in TCPIP0::10.0.0.5::hislip0,abc::INSTR'],
    ['TCPIP0::10.0.0.5::a::b::INSTR', 'Not a TCPIP INSTR resource: TCPIP0::10.0.0.5::a::b::INSTR'],
    ['TCPIP0::10.0.0.5::bad name::INSTR', "Bad device name 'bad name' in TCPIP0::10.0.0.5::bad name::INSTR"],
  ])('rejects %s', (s, error) => {
    expect(parseTcpipInstr(s)).toEqual({ error });
  });

  it('formats back to a canonical string', () => {
    expect(formatTcpipInstr({ kind: 'vxi11', board: 0, host: 'h', device: 'inst0' })).toBe('TCPIP0::h::inst0::INSTR');
    expect(formatTcpipInstr({ kind: 'hislip', board: 2, host: 'fe80::1', subAddress: 'hislip0', port: 4880 }))
      .toBe('TCPIP2::[fe80::1]::hislip0::INSTR');
    expect(formatTcpipInstr({ kind: 'hislip', board: 0, host: 'h', subAddress: 'hislip0', port: 5000 }))
      .toBe('TCPIP0::h::hislip0,5000::INSTR');
  });
});

describe('openTcpipInstr', () => {
  it('opens VXI-11 and HiSLIP transports from a parsed address', async () => {
    const { openTcpipInstr } = await import('./tcpip-instr');
    const { startFakeVxi11 } = await import('./vxi11/fake-server');
    const { startFakeHislip } = await import('./hislip/fake-server');
    const vxi = await startFakeVxi11();
    const hs = await startFakeHislip();
    try {
      const a = parseTcpipInstr('TCPIP0::127.0.0.1::INSTR');
      const b = parseTcpipInstr(`TCPIP0::127.0.0.1::hislip0,${hs.port}::INSTR`);
      if ('error' in a || 'error' in b) throw new Error('parse failed');
      const io = { timeoutMs: 500, termination: '\n' };
      const t1 = await openTcpipInstr(a, { timeoutMs: 500, portmapperPort: vxi.portmapper.port });
      await t1.write('*IDN?\n');
      expect(await t1.read(io)).toContain('FAKE-VXI');
      await t1.close();
      const t2 = await openTcpipInstr(b, { timeoutMs: 500 });
      await t2.write('*IDN?\n');
      expect(await t2.read(io)).toContain('FAKE-HISLIP');
      await t2.close();
    } finally {
      await vxi.close();
      await hs.close();
    }
  });
});
