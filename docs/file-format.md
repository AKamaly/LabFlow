# LabFlow file format

Every LabFlow document is a UTF-8 JSON file with two fixed top-level fields:

- `format`: what the file is, for example `"labflow.program"`.
- `version`: a whole number, the format version that wrote it.

LabFlow writes JSON with a 2-space indent, a fixed key order and a trailing newline, so files diff and merge well in git (LabFlow also ships a git merge driver).

## File kinds

| Extension | `format` | Holds |
| --- | --- | --- |
| `.lfp` | `labflow.program` | One program: its panel, its diagram, its connector and its icon. |
| `.lfproj` | `labflow.project` | A project: its programs, instrument aliases, database aliases, packed libraries, shared values files, string table and app builds. |
| `.lfclass` | `labflow.class` | A class: its data, its parent and its method programs. |
| `.lftype` | `labflow.type` | A type definition: one data type and the control that shows it. |
| `.lfglobals` | `labflow.globals` | Shared values a project's programs read and write. |
| `.lfpoly` | `labflow.poly` | A polymorphic program: the list of instance programs. |
| `.lfcontrol` | `labflow.control` | A custom (composite) control. |

All are at version 1 today.

### Program (`.lfp`)

```json
{
  "format": "labflow.program",
  "version": 1,
  "id": "a unique id",
  "name": "Sum To N",
  "description": "",
  "panel": { "width": 800, "height": 480, "items": [] },
  "diagram": { "nodes": [], "wires": [], "notes": [] },
  "connector": { "inputs": [], "outputs": [] },
  "icon": { "text": "Sum To N", "glyph": "loop" }
}
```

- `panel.items`: controls and indicators. Each has `id`, `kind` (numeric, slider, led, chart, and so on), `role` (`control` or `indicator`), `label`, `showLabel`, `x`, `y`, `w`, `h`, `type` (a data type), `value` and `props`.
- `diagram.nodes`: each has `id`, `kind` (a node kind such as `num.add`, or `terminal`, `const`, `sub`, `loop.for`, `loop.while`, `case`, `sequence`, `event`), `x`, `y` and `config`. Structures also have `w`, `h` and `frames`; each frame holds its own `diagram`.
- `diagram.wires`: each has `id`, `from` and `to`, each a `{ "node", "port" }` pair. Inside a structure frame, the implicit nodes `@in` and `@out` carry tunnels (`tun:<id>`), shift registers (`sr:<id>`), the loop index `i` and the loop's `stop`.
- `connector.inputs` and `connector.outputs`: panel item ids, in the order a calling program wires them.
- Optional: `generic` (true for a type-generic program).

Values that JSON cannot hold are written as tagged objects: `{ "$i64": "123" }` for 64-bit integers, `{ "$bytes": "<base64>" }` for byte arrays, `{ "$typed": "Float32Array", "v": [...] }` for other typed arrays, and `{ "$void": true }` for an empty list slot.

### Project (`.lfproj`)

```json
{
  "format": "labflow.project",
  "version": 1,
  "name": "Bench",
  "programs": ["Main.lfp"],
  "instruments": [{ "alias": "DMM", "resource": "SIM::DMM" }]
}
```

Optional fields: `databases` (alias and connection string; passwords never go in the file, they stay in the system keychain), `libraries` (packed libraries with an optional lowest accepted `version`), `globals` (shared values files), `strings` (the string table, locale then key then text) and `builds` (standalone app builds). Paths are relative to the project folder.

## Versioning

- A file is read in four steps: parse the JSON, check `format`, upgrade `version`, then validate against the schema.
- A file whose `version` is higher than this LabFlow knows is refused with a plain message: "This program was saved by a newer LabFlow (format N). Update LabFlow to open it." Nothing is lost: the file is not touched.
- A file whose `version` is lower is upgraded in memory, one version at a time, by step migrations (version 1 to 2, then 2 to 3, and so on). Saving it writes the current version. An older version with no migration path is refused with "This program uses format N, which this LabFlow cannot upgrade."
- Fields LabFlow does not know are dropped when the file is read, so they do not survive a save. A change that must survive older LabFlow releases therefore needs a new version, not just a new field.
- New optional fields with defaults (absent means the old behaviour) do not need a new version: old files load unchanged.

## Changing the format (for contributors)

The migration layer is `src/shared/model/migrate.ts`. To make a change that old files cannot simply default:

1. Raise the format's entry in `FORMAT_VERSIONS` (for example `'labflow.program': 2`). The schema's `version` literal follows it.
2. Register one step from the old version: `registerMigration('labflow.program', 1, (doc) => { ...; return doc; })`. The step gets a private copy of the parsed JSON and returns it in the new shape; the layer sets `version` for you.
3. Update the TypeScript type (`version: 2` in `types.ts`) and the serializer.
4. Add a test that loads a version 1 file through the parser and checks the upgraded result. `src/shared/model/migrate.test.ts` shows the pattern with a test-only step, and also loads every file in `examples/` and `templates/`.

Every parser (`parseProgram`, `parseProject`, `parseClass`, `parseTypeDef`, `parseGlobals`, `parsePoly` and the control file reader) already calls `upgradeFile` or `upgradeDoc` before validation, so no parser changes are needed for a new step.
