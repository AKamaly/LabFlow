# Architecture

How LabFlow is put together, for people who want to read or change the code. Paths are relative to the repository root.

```
          Renderer (sandboxed React)
            |  window.lf (preload)          ^ engine events over a MessagePort
            v                               |
        Main process ---- fork ----> Engine (utilityProcess) ---- fork ----> Native host
   DocStore, files, menus,            compiler, scheduler,                  koffi, .NET
   packs                              debugger, nodes, I/O
```

## Processes

### Main process (`src/main/`)

Main owns everything that touches the disk and the operating system.

- **Documents.** The authoritative `DocStore` (`src/shared/store/doc-store.ts`) holds every open program. It is used from main, and the renderer holds only a mirror.
- **Files.** Reading and writing programs and projects (`files.ts`, `project-files.ts`). Saves are atomic: write a temporary file, fsync, keep the old file as `.bak`, rename over the target. Crash recovery (`recovery.ts`) writes dirty documents every 30 seconds.
- **Menus.** `menu.ts` builds the application menu. A click sends a `MenuCommand` id that main forwards to the renderer. The Classic layout adjusts the menu through a hook (`classic/`).
- **IPC.** `ipc-handlers.ts` registers handlers, and `ipc-guard.ts` checks the sender of each call.
- **Run control.** `run-host.ts` compiles, locks the document, sends the run to the engine and unlocks it when the run finishes.
- **Importers and tools.** `import/` (LabVIEW files), `builder.ts` (standalone apps), `git.ts`, `report-pdf.ts`, `templates.ts`, `help.ts`.
- **Packs.** `packs/manager.ts` lists, installs, enables and disables packs. It reads manifests and never runs pack code.
- **Settings and data.** `settings.ts` and `app-data.ts`. Passwords and tokens for databases and bridges stay in the operating system keychain under an alias, never in a program file.

### Renderer (`src/renderer/`)

React 18 with `@xyflow/react` for the Diagram and `uplot` for charts. It runs with context isolation on, no Node integration and the sandbox on, behind a strict content security policy (`src/shared/csp.ts`) and a fixed preload API (`src/preload/index.ts`, exposed as `window.lf`). It never evaluates strings as code.

- `diagram/`, `panel/`, `palette/`, `inspector/`: the editors.
- `run/`: run state, probes, breakpoints, the analyzer panel and the test explorer.
- `shell/`: the sidebar, tabs, docks and the project tree.
- `classic/`: the Classic layout windows.
- `runtime/`: the shell of a standalone app built from a project.
- `store/`: zustand stores, including the read-only mirror of the documents main owns.
- `i18n/`: the English and Arabic catalogs (`en.json`, `ar.json`).

### Engine (`src/engine/`, a utilityProcess)

The compiler and the dataflow scheduler run in an Electron utilityProcess forked by `src/main/engine-host.ts`. This keeps the editor responsive and makes Abort a single message. The entry is `src/engine/host-entry.ts`, which wires `process.parentPort` to the engine server (`server.ts`, pure Node with no Electron imports).

- `compile.ts` turns a program and its subprograms into an executable graph. `scheduler.ts` fires nodes when their inputs have data.
- `nodes/` holds the node implementations, `dsp/` signal processing, `control/` PID and transfer functions, `reports/` Word and Excel output, `debug/` probes, breakpoints and stepping, `classes/` class dispatch, `analyzer/` the static checks, `testing/` the test runner.
- Instrument and file I/O for a run happens here, through `src/io/`.
- Main restarts the engine when it exits, with a growing delay. After repeated crashes it starts the engine with packs off, and after more failures it turns runs off with a plain message. A hung engine, one that does not answer a ping, is killed and restarted.
- The renderer receives a direct `MessagePort` to the engine, so run events skip main.

### Native host (`src/engine/native/`)

Native library calls (`Call Library Function`), .NET calls and DAQ libraries load in a separate process forked from the engine (`client.ts` forks `host.mts` with the Electron binary run as Node). A library that crashes takes down only that process. The engine sees the exit and fails the node with a plain message. `koffi` does the foreign function calls.

## Edits: one path

Every change to a program is a serializable `EditOp` (`src/shared/model/types.ts`) applied by `apply.ts` to the `DocStore` in main. Undo, redo, crash recovery and the live mirror in the renderer all depend on that single path, so do not mutate a document anywhere else.

## Packs

A pack is a folder with `lfpack.json` and an entry module (`src/engine/packs/`). The built-in nodes are a pack too: `packs/core`. The engine loads packs when it receives its request from main. Each manifest declares permissions (files, network, instruments, native code) that main shows on a trust card before install. User packs live in the app data folder and project packs beside the project file, and a project pack runs only after the user enables it. Pack control components draw through the built-in composite renderer, and `lfpack:` is not allowed as a script source. See [PACKS.md](PACKS.md).

## IPC

- Channel names and the typed API are in `src/shared/ipc.ts`. Engine requests and events are in `src/engine/contracts.ts` and `src/engine/protocol.ts`.
- Renderer to main: `window.lf` calls. Main returns results shaped as `ok` or `fail`.
- Main to renderer: document events (open, patches, close) and menu commands.
- Engine to renderer: run events on the MessagePort, plus a separate channel for events main makes up itself, such as a crash ending a run.

## File formats

Programs and projects are JSON, validated with zod schemas in `src/shared/model/schema.ts`. Schema version 1 is the only version today. See [file-format.md](file-format.md) for the details.

| File | What it is |
|---|---|
| `.lfp` | Program: Panel, Diagram, connector, icon. |
| `.lfproj` | Project: programs, instruments, databases, libraries, globals, strings, builds. |
| `.lftype` | Typedef shared across programs. |
| `.lfclass` | Class: fields, methods, parent. |
| `.lfpoly` | Polymorphic program: a list of instance programs. |
| `.lfglobals` | Shared values any program in the project can read and write. |
| `.lflog` | Data log written in blocks, so a crash loses at most the last block. |
| `.lfpack-lib` | Packed library: a zip of compiled programs. |
| `.lftpl` | Project template (`templates/`). |
| `lfpack.json` | Pack manifest. |
| `*.test.lfp` | A test program, run by Tools > Run Tests and by `lf test`. |

## Instrument I/O (`src/io/`)

Transports for raw socket, VXI-11, HiSLIP, USBTMC and serial, Modbus, databases (SQLite and Postgres), DAQ packs, a driver library, discovery and the simulated instruments in `sim.ts`. The session pool (`session-pool.ts`) hands out sessions by resource string.

## LabVIEW interop (`src/interop/`)

A reader for the file container and its heaps, and a translator from the decoded model to LabFlow programs. It reads files you supply and never runs them. See [interop/](interop/).

## The TestFlow Agent

The TestFlow Agent is TestFlow's hosted product. It is not in this repository. The TestFlow Agent button in the toolbar opens it in your browser.

## The `lf` command line (`src/cli/`)

`lf analyze`, `lf test` and `lf merge-driver` run without the UI. The entry script is `cli/lf.mjs`.

## Build and test layout

- **Build.** `electron-vite` builds three entries for main (`index`, `host-entry`, `native-host`), the preload, and the renderer. Config: `electron.vite.config.ts`. `npm run build` writes `out/`.
- **Package.** `electron-builder.config.cjs`, with `npm run dist:mac` and `npm run dist:win`.
- **Typecheck.** `npm run typecheck` runs `tsc` for the Node side (`tsconfig.node.json`) and the web side (`tsconfig.web.json`).
- **Unit tests.** Vitest, with tests beside the code as `*.test.ts` under `src/` and `scripts/`. `npm test` runs them all.
- **End to end.** Playwright drives the built Electron app from `e2e/`. Run `npm run build` first, then `npm run e2e` or one spec, for example `npx playwright test e2e/smoke.spec.ts`. `e2e/packaged.spec.ts` checks a packaged build.
- **Evals.** `evals/interop` for the LabVIEW importer.
- **Generated docs.** `docs/node-reference.md` is generated by `node scripts/node-reference.mjs` from the node catalog. Do not edit it by hand.
- **Guards.** `scripts/clean-room-guard.test.ts` fails if a file in the repository is byte-identical to a file on the reference list of vendor files, and the i18n catalog tests fail when a string is missing from English or Arabic.
