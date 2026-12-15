# Writing LabFlow packs

A pack adds nodes and panel controls to LabFlow. It is a folder with a manifest (`lfpack.json`) and a JavaScript entry module. Once a pack is installed and turned on, its nodes show up everywhere the built-in ones do: the node palette, Quick Add, the Inspector's config form, Context Help and the node reference. Nothing else needs wiring, because all of those read the catalog.

The built-in nodes are a pack too. They are the `core` pack (`packs/core/lfpack.json`), registered through the same path, and they keep their short kind names (`num.add`, not `core/num.add`).

The example used on this page is the fixture pack in `src/engine/packs/fixtures/acme/`. Copy it to start your own.

## 1. The folder

```
acme/
  lfpack.json      the manifest
  entry.mjs        the entry module: returns the pack's nodes and controls
  ui/Dial.js       a panel control component (only if the pack adds controls)
```

Rules for the folder:

- Plain files and folders only. LabFlow refuses to install a pack that contains a symbolic link.
- At most 5000 files and 500 MB.
- Every path in the manifest and in the pack (`entry`, `component`) is relative to the pack folder and may not leave it (`..` is refused).

## 2. The manifest: `lfpack.json`

```json
{
  "id": "acme",
  "name": "Acme Example Pack",
  "version": "1.0.0",
  "engineApi": 1,
  "entry": "entry.mjs",
  "description": "An example pack with one node that scales a number and one panel control.",
  "author": "Acme Test Co.",
  "permissions": []
}
```

| Field | Rule |
|---|---|
| `id` | 2 to 40 characters: lowercase letters, digits and dashes, starting with a letter. It is the namespace of every kind in the pack. `core`, `labflow`, `sub` and `control` are reserved. |
| `name` | Shown in the Pack Manager. Up to 80 characters. |
| `version` | `major.minor.patch`, for example `1.0.0` or `1.2.0-beta.1`. |
| `engineApi` | The pack API version the pack was written for. This LabFlow implements API `1`. A pack for any other API is not loaded, and the Pack Manager says to update LabFlow. |
| `entry` | The entry module, a `.mjs` or `.js` file (see section 3). |
| `description` | One or two sentences, up to 500 characters. |
| `author` | A person or a company. |
| `permissions` | Any of `files`, `network`, `instruments`, `native`. See section 6. |

Unknown fields are ignored. LabFlow reads and checks the manifest before it runs any pack code, so a bad manifest never runs.

## 3. The entry module

The entry module's default export is either the pack itself or a function that returns it. The function form is the one to use for installed packs: LabFlow calls it with the pack SDK, so the pack needs no imports and uses LabFlow's own copy of zod.

```js
// entry.mjs
export default function acme(lf) {
  const { definePack, z } = lf;
  return definePack({
    nodes: [
      {
        kind: 'double',              // registered as 'acme/double'
        title: 'Double',
        category: 'Math',
        aliases: ['twice', 'x2', 'scale'],
        glyph: 'x2',
        inputs: [{ id: 'x', label: 'x', type: { k: 'f64' } }],
        outputs: [{ id: 'y', label: 'x times factor', type: { k: 'f64' } }],
        config: z.object({ factor: z.number().default(2) }),
        effects: 'pure',
        doc: 'Multiplies a number by the factor setting. The factor is 2 unless you change it, so by default the node doubles its input.',
        evaluate: (inputs, _ctx, config) => ({ y: inputs.x * config.factor }),
      },
    ],
  });
}
```

The SDK object `lf` holds:

| Member | What it is |
|---|---|
| `lf.definePack(p)` | Returns `p`. It marks the pack definition and gives editors type hints. |
| `lf.z` | LabFlow's zod. Use it for `config` so the Inspector can build a form from it. |
| `lf.engineApi` | `1`. |
| `lf.categories` | The node categories a pack may use. |
| `lf.permissions` | The permission names. |
| `lf.manifest` | A frozen copy of the pack's own manifest. |

The entry may be `async` (return a promise). It must finish within 10 seconds, or the pack is reported as failed.

Use `.mjs` so Node treats the file as an ES module. A pack can import its own other files with relative paths (`import { helper } from './lib/helper.mjs'`). It cannot import from LabFlow's source; everything it needs from LabFlow comes through `lf`.

### Types for authors

Pack authors who write TypeScript can type their definition with the SDK types: `NodePack`, `ControlKindDef`, `NodeDef`, `PortDef`, `PackSdk` from `src/engine/packs/sdk.ts`. Compile to `.mjs` before you ship the pack.

## 4. Writing a node

This is the same recipe the built-in nodes follow.

1. **Write the test first.** Load the pack and run the node with exact inputs and config, plus one error case (section 9).
2. **Write the node definition:**

| Field | Rule |
|---|---|
| `kind` | A name, a letter followed by letters, digits, dots, dashes or underscores. LabFlow adds the `<packId>/` prefix. You may also write the full `acme/double`; any other prefix is refused. |
| `title` | Shown on the node and in the palette. Our own words. |
| `category` | One of `Math`, `Logic`, `Compare`, `Text`, `Lists`, `Records`, `Errors`, `Timing`, `Files`, `Dialogs`, `Instruments`, `Signals`, `Reports`, `Program`, `Structures`. |
| `aliases` | Extra words Quick Add matches on. |
| `glyph` | 1 to 3 characters, or an icon name. |
| `inputs`, `outputs` | Port lists, or functions of the config (dynamic ports, below). A port is `{ id, label, type, optional?, default? }`. |
| `config` | Optional. A zod schema made with `lf.z`. Defaults in the schema are the node's defaults. |
| `effects` | `pure`, `io`, `ui` or `instrument`. See section 6. |
| `doc` | One paragraph in plain words: what the node does and what its settings mean. |
| `evaluate(inputs, ctx, config)` | Returns the outputs by port id, or a promise of them. Throw an `Error` with a plain message on failure. |

3. **Run** `node scripts/node-reference.mjs` if the pack is part of the LabFlow repo, so the node reference lists it.
4. **Nothing else.** Palettes, Quick Add, Inspector forms and Context Help all read the catalog.

### Port types

A port `type` is a LabFlow data type such as `{ k: 'f64' }`, `{ k: 'bool' }`, `{ k: 'string' }` or `{ k: 'array', of: { k: 'f64' } }`, or a generic form that the editor resolves from the wires: `{ numeric: true }`, `{ any: true }`, `{ sameAs: 'a' }`, `{ arrayOf: ... }`, `{ elementOf: 'list' }`, `{ shapeOf: 'a', el: { k: 'bool' } }`. See `src/engine/registry.ts`. Packs cannot add data types; types stay in core.

### Dynamic ports

When `inputs` or `outputs` is a function, the node's ports follow its config. The fixture's `acme/sum` shows one input per `count`:

```js
inputs: (config) => Array.from({ length: config.count }, (_, n) => ({ id: `in${n}`, label: `value ${n + 1}`, type: { k: 'f64' } })),
config: z.object({ count: z.number().int().min(1).max(16).default(2) }),
```

The function runs in the engine. The renderer asks for the ports of a given config (`lf.catalog.ports(kind, config)`, backed by `catalogPorts`), so keep the function fast and free of side effects.

### Config forms

The Inspector draws a node's settings form from JSON Schema, which LabFlow makes from the zod `config` (`z.toJSONSchema`, input side). Plain objects, numbers, text, booleans, enums, lists and defaults all come through. Checks that JSON Schema cannot express (`refine`, `transform`) still run when the program compiles; they just do not shape the form.

## 5. Panel controls

A pack can add control kinds to the Panel. The fixture adds a dial:

```js
controls: [{
  kind: 'dial',                    // registered as 'acme/dial'
  title: 'Dial',
  group: 'Inputs',
  roles: ['control', 'indicator'],
  defaults: { role: 'control', showLabel: true, w: 96, h: 96, type: { k: 'f64' }, value: 0, props: { min: 0, max: 10 } },
  component: 'ui/Dial.js',
}],
```

`defaults` holds everything a new panel item needs except its id, position, label and kind: `role` (one of `roles`), `showLabel`, `w`, `h` (pixels), `type`, `value` and `props`.

`component` is an ES module whose default export is the control's component. LabFlow serves it to the panel at `lfpack://acme/ui/Dial.js`. The panel passes React in the props, so the module needs no imports:

```js
export default function Dial({ React, item, value, onChange }) {
  return React.createElement('input', { type: 'range', min: item.props.min, max: item.props.max, value,
    disabled: item.role === 'indicator', onChange: (e) => onChange(Number(e.target.value)) });
}
```

Props: `React`, `item` (the panel item), `value`, `onChange(value)` (controls only). Style with LabFlow's CSS variables (`var(--accent)`, `var(--fg)` and so on) so the control follows light and dark mode. Only files inside the pack folder are served, and only `.js`, `.mjs`, `.css`, `.json`, `.svg`, `.png`, `.jpg` and `.woff2`.

## 6. Effects and permissions

A pack lists what it needs in `permissions`. The Pack Manager shows the list on the install card and on the pack's row.

| Permission | Means | Needed by |
|---|---|---|
| `files` | Reads and writes files on the Mac | nodes with `effects: 'io'` that touch files |
| `network` | Connects to the network | nodes with `effects: 'io'` that use the network |
| `instruments` | Opens and talks to instruments through LabFlow's sessions | every node with `effects: 'instrument'` |
| `native` | Loads native libraries (for example a vendor DAQ library) | packs that call into native code |

What LabFlow enforces:

- A node with `effects: 'instrument'` needs `instruments`. A node with `effects: 'io'` needs `files`, `network` or `native`. Otherwise the pack does not load, and the reason names the node.
- A pack without `instruments` gets a node context whose `ctx.sessions` refuses every call with "Pack <id> does not have the "instruments" permission."

What LabFlow does not enforce: a pack's code runs in the engine process with Node's full API, so a pack could read files or open sockets without declaring it. The permissions are an honest declaration that the user sees before installing, not a sandbox. That is why the install card says: "This pack runs code on your Mac. Install it only from someone you trust."

## 7. How packs are loaded, and what keeps them apart

Where packs live:

- **Your packs:** `~/Library/Application Support/LabFlow/packs/<id>/`, available in every project.
- **Project packs:** `<project folder>/packs/<id>/`, shipped with the project.

Loading, in order:

1. LabFlow reads each `lfpack.json` and checks it. A bad manifest, or one for another engine API, fails that pack without running its code.
2. Turned-off packs are skipped. Their code never runs.
3. A project pack runs only after the user turns it on once in the Pack Manager, because a project can come from someone else.
4. Project packs load before your packs. When both have the same pack id, the project copy is used and your copy is listed as failed with the reason.
5. The entry module is imported and, if it is a function, called with `lf`. A throw, a rejected promise or a hang over 10 seconds fails that pack only.
6. Every node and control is checked and namespaced. A pack can only add kinds under its own id, so it can never replace a core node or another pack's node. If any node or control in the pack is wrong, none of the pack is registered.
7. At run time, a pack node that throws something other than an `Error` gets an `Error` whose message starts with the node kind.

## 8. Installing, turning off, removing

Tools > Packs... opens the Pack Manager.

- **Install from Folder...** shows the folder picker, then the install card: name, version, author, size, the permissions in plain words, and the trust warning. You choose All my projects or This project only. Installing copies the folder to `<packs folder>/<id>/`.
- **On / Off** turns a pack on or off. Off is by pack id, so it turns off every copy of that pack. The engine reloads its packs right away.
- **Uninstall** deletes the pack's folder, after a confirm.

## 9. Testing a pack

Load the pack folder into a fresh registry and run its nodes. The fixture's tests in `src/engine/packs/packs.test.ts` do exactly this:

```ts
import { NodeRegistry, parseConfig } from '../registry';
import { makeCtx } from '../nodes/test-helpers';
import { loadPacks } from './index';

it('acme/double doubles', async () => {
  const reg = new NodeRegistry();
  const r = await loadPacks(['/path/to/acme'], reg);
  expect(r.failed).toEqual([]);
  const def = reg.get('acme/double')!;
  const cfg = parseConfig(def, {});
  expect(cfg.ok && def.evaluate({ x: 21 }, makeCtx(), cfg.config)).toEqual({ y: 42 });
});
```

## 10. Packs inside the LabFlow repo

Packs that ship with LabFlow (for example the DAQ packs) live in `packs/<id>/` with the same `lfpack.json`. They may be written in TypeScript (`entry.ts`) and import LabFlow code such as `src/io/ffi.ts` and `definePack` directly:

```ts
import { definePack } from '../../src/engine/packs';
export default definePack({ nodes: [/* ... */] });
```

Vitest loads `.ts` entries as they are. In the packaged app there is no TypeScript at run time, so the engine imports in-repo packs statically and registers them with `registerBundledPack(manifest, definition, reg, { dir, controls, disabled })`. It applies the same checks, namespacing, permissions and all-or-nothing rule as `loadPacks`.

The bundled packs are listed in `src/engine/packs/bundled.ts` (code) and `src/engine/packs/bundled-manifests.ts` (manifests only, for main). The engine passes `bundledPacks()` to `PackHost`; main passes `BUNDLED_MANIFESTS` to `PackService({ bundled })`. The Pack Manager shows them with scope `bundled` ("Comes with LabFlow"): they can be turned off and on like any pack, but not uninstalled, and a folder with the same id cannot be installed. The DAQ packs are documented in `docs/DAQ.md`.

## API reference (for LabFlow developers)

| Where | What |
|---|---|
| `src/engine/packs/manifest.ts` | `PackManifest`, `PackPermission`, `ENGINE_API`, `parseManifest`, `parseManifestText`, `PERMISSION_TEXT`. Renderer-safe. |
| `src/engine/packs/sdk.ts` | `definePack`, `NodePack`, `ControlKindDef`, `PackSdk`. |
| `src/engine/packs/core.ts` | `CORE_MANIFEST`, `corePack()`, `registerCorePack(reg)`. |
| `src/engine/packs/loader.ts` | `loadPacks(dirs, reg, { disabled, controls, timeoutMs })`, returning `{ loaded, failed, disabled }`. `dirs` are pack folders in priority order. `registerBundledPack` for in-repo packs. `ControlRegistry`. |
| `src/engine/packs/host.ts` | `PackHost(bundled?)`: the engine's registry with core, bundled packs, `reload({ dirs, disabled })` and `packs()` (plain status rows). |
| `src/shared/catalog.ts` | `describe(reg)` gives `NodeMeta[]` (no functions; config as JSON Schema; `'dynamic'` ports), `describeControls(controls)`, `catalogPorts(reg, kind, config)`, `packAssetUrl`. |
| `src/shared/packs.ts` | `InstalledPack`, `PackInspection`, `PackManagerApi`, `INSTALL_WARNING`. |
| `src/main/packs/manager.ts` | `PackService`: `list`, `inspect`, `install`, `uninstall`, `setEnabled`, `engineRequest`. Reads manifests only. |
| `src/main/packs/ipc.ts` | `PACK_IPC` channels and `packIpcHandlers(service, { pickFolder, reloadEngine })`. |
| `src/main/packs/protocol.ts` | `lfpack://` scheme: `PACK_SCHEME_PRIVILEGES`, `resolvePackAsset`, `makePackProtocolHandler`. |
| `src/renderer/shell/PackManager.tsx` | The Tools > Packs... window. |
| `NodeRegistry` | `register(def, pack?)`, `packOf(kind)`, `unregister(kind)`. |
