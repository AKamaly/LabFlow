// Copied from TestFlow's own code.
// Source file: lib/import/labview/parse-lvproj.ts
// Only edits: the types import path points at ./types, and long dashes in comments became commas.
import type { ImportedProject, ImportedStep, InstrumentHint } from "./types";

/**
 * A .lvproj / .lvlib IS open XML, it lists the VIs in a project and how they
 * nest under folders.
 *
 * That inventory is everything a parser can get from LabVIEW without LabVIEW
 * itself: which VIs exist, never what they do or in what order. The review
 * card labels this an inventory for exactly that reason, and the diagnostic
 * below says it in the user's own words.
 */

/** `<Item …>`, `<Item …/>` and `</Item>`, in document order. */
const ITEM_RE = /<Item\b([^>]*?)(\/?)>|<\/Item>/g;
const ATTR_RE = /(\w+)\s*=\s*"([^"]*)"/g;

function attrs(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  ATTR_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ATTR_RE.exec(text)) !== null) out[m[1]] = m[2];
  return out;
}

const baseName = (fileName: string) =>
  (fileName.split(/[\\/]/).pop() ?? fileName).replace(/\.(lvproj|lvlib)$/i, "");

export function parseLabviewProject(xml: string, fileName: string): ImportedProject {
  const name = baseName(fileName);

  if (!xml.includes("<Item") && !xml.includes("<Project")) {
    return {
      name,
      kind: "labview-project",
      steps: [],
      instrumentHints: [],
      diagnostics: [
        { level: "failed", file: fileName, message: "Not a readable LabVIEW project file." },
      ],
    };
  }

  const steps: ImportedStep[] = [];
  const hints: InstrumentHint[] = [];
  /** The Items we are currently inside, innermost last. */
  const stack: { type: string; name: string }[] = [];
  let counter = 0;

  ITEM_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ITEM_RE.exec(xml)) !== null) {
    if (m[0] === "</Item>") {
      stack.pop();
      continue;
    }

    const a = attrs(m[1] ?? "");
    const selfClosing = m[2] === "/";
    const type = a.Type ?? "";
    const itemName = a.Name ?? "";

    // Dependencies list vi.lib and the rest of the toolchain, not the user's test.
    const inDependencies = type === "Dependencies" || stack.some((s) => s.type === "Dependencies");

    if (type === "VI" && !inDependencies) {
      steps.push({
        id: `lv-${++counter}`,
        name: itemName,
        sourceType: "VI",
        depth: stack.filter((s) => s.type === "Folder").length,
        limits: [],
        parameters: a.URL ? { url: a.URL } : {},
      });
      hints.push({ raw: itemName, origin: "vi-name" });
    }

    if (!selfClosing) stack.push({ type, name: itemName });
  }

  return {
    name,
    kind: "labview-project",
    steps,
    instrumentHints: hints,
    diagnostics: [
      {
        level: "partial",
        file: fileName,
        message:
          `Read ${steps.length} VI${steps.length === 1 ? "" : "s"} from the project. ` +
          `This is an inventory, not a sequence, a LabVIEW project says which VIs exist, ` +
          `never what they do or in what order.`,
      },
    ],
  };
}
