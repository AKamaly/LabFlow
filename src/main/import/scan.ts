// String scans shared by the LabVIEW importers (Tasks 60 and 66): VISA resource strings become instrument aliases,
// and DAQmx channel names are listed in the report. Only printable text inside the bytes is read.
// LabVIEW is a trademark of National Instruments.

const VISA_RE = /\b(?:GPIB|USB|TCPIP|ASRL|PXI|VXI)\d*::[^\s"'<>\x00]+/gi;
const DAQMX_RE = /\bDev\d+\/[a-z]{2,}\d+(?::\d+)?\b/gi;

function ascii(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => (b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : '\x00')).join('');
}

function addAll(into: string[], values: Iterable<string>): void {
  for (const v of values) if (!into.includes(v)) into.push(v);
}

/** VISA resource strings, in first-seen order, without repeats. */
export function scanVisa(sources: Uint8Array[]): string[] {
  const out: string[] = [];
  for (const b of sources) addAll(out, (ascii(b).match(VISA_RE) ?? []).map((v) => v.trim()));
  return out;
}

/** DAQmx channel names such as Dev1/ai0:3. */
export function scanDaqmxText(text: string): string[] {
  const out: string[] = [];
  addAll(out, (text.match(DAQMX_RE) ?? []).map((s) => s.trim()));
  return out;
}

/** Aliases `<interface>-<n>` for each resource string, copied as written. */
export function aliasesFor(visa: string[]): { alias: string; resource: string }[] {
  const counters = new Map<string, number>();
  return visa.map((resource) => {
    const iface = (/^[A-Za-z]+/.exec(resource)?.[0] ?? 'visa').toLowerCase();
    const n = (counters.get(iface) ?? 0) + 1;
    counters.set(iface, n);
    return { alias: `${iface}-${n}`, resource };
  });
}
