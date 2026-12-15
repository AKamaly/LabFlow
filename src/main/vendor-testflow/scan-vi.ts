// Copied from TestFlow's own code.
// Source file: lib/import/labview/scan-vi.ts
// Only edits: the types import path points at ./types, and long dashes in comments became commas.
import type { ImportedProject, InstrumentHint } from "./types";

/**
 * A .vi is a proprietary binary, and its block diagram is only readable inside
 * LabVIEW. What a scan CAN recover is the strings baked into the file: VISA
 * resource names, DAQmx channel strings, and the VI's own name.
 *
 * This is a scrape, and the review card says so in those words. It exists
 * because a VISA address genuinely helps the binding pass, not because it is
 * a migration. It deliberately emits NO steps: inventing a step list from
 * strings would be the one thing this feature must never do.
 */

const VISA_RE = /\b(?:GPIB|USB|TCPIP|ASRL|PXI|VXI)\d*::[^\s"'\x00]+/gi;
const DAQMX_RE = /\bDev\d+\/[a-z]{2,}\d+(?::\d+)?\b/gi;

/**
 * Sub-VI and class references baked into the file.
 *
 * A real VI carries these in plain text, a published NI VI yielded
 * "subReadVersionFile.vi", "System Exec.vi", "CLI.lvclass" and "error.llb"
 * from a straight scan. The user's own names among them ("DMM_Measure.vi")
 * are the single richest signal a .vi can give the binding pass.
 */
const SUBVI_RE = /\b[A-Za-z][A-Za-z0-9 _.\-]{2,60}\.(?:vi|llb|lvclass|lvlib)\b/gi;

/**
 * LabVIEW's own plumbing, which says nothing about the user's bench. Dropping
 * it keeps the hint list about their instruments rather than about vi.lib.
 */
const LABVIEW_INTERNAL =
  /^(?:vi\.lib|error\.llb|system\.llb|Clear Errors|Simple Error Handler|General Error Handler|System Exec|Exit with Code|Application Directory|Current VI)/i;

const baseName = (fileName: string) => fileName.split(/[\\/]/).pop() ?? fileName;

/** Non-printable bytes become NUL so a regex cannot run across a boundary. */
function asciiText(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    out += b >= 0x20 && b <= 0x7e ? String.fromCharCode(b) : "\x00";
  }
  return out;
}

export function scanLabviewVi(bytes: Uint8Array, fileName: string): ImportedProject {
  const name = baseName(fileName);
  const text = asciiText(bytes);

  const hints: InstrumentHint[] = [{ raw: name, origin: "vi-name" }];
  const seen = new Set<string>([name]);

  const collect = (
    re: RegExp,
    origin: InstrumentHint["origin"],
    keep: (raw: string) => boolean = () => true
  ) => {
    for (const match of text.matchAll(re)) {
      const raw = match[0].trim();
      if (seen.has(raw) || !keep(raw)) continue;
      seen.add(raw);
      hints.push({ raw, origin });
    }
  };

  collect(VISA_RE, "visa-alias");
  collect(DAQMX_RE, "daqmx-channel");
  collect(SUBVI_RE, "vi-name", (raw) => !LABVIEW_INTERNAL.test(raw));

  const found = hints.length - 1;
  return {
    name: name.replace(/\.vi$/i, ""),
    kind: "labview-vi",
    steps: [],
    instrumentHints: hints,
    diagnostics: [
      {
        level: "partial",
        file: fileName,
        message:
          `Found ${found} instrument reference${found === 1 ? "" : "s"} inside ${name}. ` +
          `A VI's block diagram is not readable outside LabVIEW, so this is a starting point, ` +
          `not an imported test.`,
      },
    ],
  };
}
