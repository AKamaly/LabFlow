<div align="center">

<img src="build/icon.png" alt="LabFlow icon: an amber tile with a dataflow glyph" width="160" />

# LabFlow

### The free, open-source LabVIEW alternative.

**Graphical dataflow programming for test and measurement.**

LabFlow is completely free and open source (MIT). No licence fee, no seat count, no runtime to buy.

Block diagram and front panel · Loops, cases, events and queues · Probes, breakpoints and stepping · VISA/SCPI, serial, Modbus and DAQ · Standalone apps · Opens files made in LabVIEW

**Built by the [TestFlow](https://testflowinc.com) team.** TestFlow makes AI agents for electronics testing, for engineers who work with lab instruments in electronics and semiconductors. **[testflowinc.com](https://testflowinc.com)**

[Get started](#get-started) · [Overview](#overview) · [Features](#features) · [Architecture](#architecture) · [Honest limits](#honest-limits) · [Contributing](CONTRIBUTING.md) · [About TestFlow](#about-testflow)

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](./LICENSE)
![Status: alpha](https://img.shields.io/badge/status-alpha-orange.svg)
![Platform: macOS Apple Silicon](https://img.shields.io/badge/platform-macOS%20Apple%20Silicon-lightgrey.svg)
[![Built by TestFlow](https://img.shields.io/badge/built%20by-TestFlow-f5a800.svg)](https://testflowinc.com)

</div>

---

## Overview

LabFlow is a desktop app for building test and measurement programs as dataflow diagrams. A program has two
surfaces: a **Panel**, the user interface made of controls and indicators, and a **Diagram**, the code made of
nodes joined by wires. A node runs when all its wired inputs have data, and parallel branches run at the same
time. Any program can be dropped into another as a subprogram.

If you have built a front panel and a block diagram before, you already know how to use it.

**Free and open source, all of it.** The editor, the engine, the instrument drivers, the DAQ packs, the standalone
app builder and the LabVIEW file importer are MIT licensed and in this repository. Programs are readable JSON
(`.lfp`), so they diff and merge in git.

**Native on the Mac.** LabFlow is an Electron app that talks to instruments directly over TCP, USB and serial,
with no vendor runtime installed. A Windows build exists and has not been tested yet.

The parts:

- **Editor**: Panel and Diagram editors, side by side or one at a time, with Quick Add (Cmd+K), palettes,
  an inspector, find, clean up, and undo for every edit.
- **Engine**: a dataflow compiler and scheduler in its own process, so Abort is always one message away.
- **Instrument I/O**: VISA-style resource strings over raw socket, VXI-11, HiSLIP, USBTMC and serial, plus
  Modbus, DAQ packs and simulated instruments for building without hardware.
- **Packs**: a node SDK for adding your own nodes and panel controls.
- **Builder**: turns a project into a standalone Mac app.

## Features

### Front panel and block diagram

Controls and indicators on the Panel: numerics, sliders, gauges, booleans (toggles, buttons, LEDs), strings,
rings and enums, paths, instrument resources, tables, arrays, clusters (records), waveform charts and graphs, XY
graphs, images and error boxes. Split, panel-only and diagram-only views. Nodes and
wires on the Diagram, with 340 built-in nodes for math, logic, text, lists, records, files, timing, signals,
DSP, control, instruments and reports. See the generated [node reference](docs/node-reference.md).

<div align="center">

<table><tr><td>

<img src="docs/media/main-window.png" alt="A state machine project in LabFlow: project tree, panel and diagram side by side" width="100%" />

</td></tr></table>

</div>

_A project made from the State machine template: the project tree, the Panel and the Diagram in Split view, after a run._

### Run it and watch the values

Run, Run Continuously, Pause and Abort. Indicators and graphs update from the engine while the program runs.
Values from simulated instruments are marked Simulated, so a demo is never mistaken for a measurement.

### Structures, types and classes

For Loops and While Loops with shift registers and collecting tunnels, Timed Loops, Case and Sequence
structures, Event Structures with value-change, mouse, key and user events, In Place Element, and disable
structures. Typedefs (`.lftype`), classes with fields, methods and
dynamic dispatch (`.lfclass`), polymorphic programs, subprograms, packed libraries and project templates (state
machine, message handler, worker).

### Queues, events and parallel work

Queues, notifiers, semaphores, user events and asynchronous jobs for producer and consumer loops, message
handlers and anything else that runs side by side. Examples ship for each pattern.

### Debug with probes, breakpoints and stepping

Execution highlighting (Highlight Flow) animates values along the wires. Right-click a wire to probe it; the Probes tab keeps the last
value and when it arrived. Breakpoints on nodes, Pause, Step Over, Step Into and Step Out, Retain wire values, and a run log.

<div align="center">

<table><tr><td>

<img src="docs/media/debug.png" alt="A For Loop running under Highlight Flow with two probes in the Probes tab" width="100%" />

</td></tr></table>

</div>

_Highlight Flow on a For Loop with a shift register, and two numbered probes in the Probes tab._

### Instrument I/O: VISA/SCPI, serial, Modbus, DAQ

- Resource strings you already know: `TCPIP0::host::port::SOCKET`, `TCPIP0::host::INSTR` (VXI-11),
  `TCPIP0::host::hislip0::INSTR`, `USB0::...::INSTR` (USBTMC over libusb) and serial ports.
- Instrument discovery over USB and the local network (LXI, VXI-11, HiSLIP), with Identify (`*IDN?`).
- SCPI write, read and query nodes, a driver library for common power supplies, DMMs, electronic loads,
  oscilloscopes and function generators, and simulated `SIM::DMM`, `SIM::PSU` and `SIM::SCOPE` instruments.
- Modbus TCP and RTU, and network streams between programs.
- DAQ packs for LabJack (T4, T7, T8 through LJM) and Measurement Computing (through uldaq), each with a SIM
  device. See [docs/DAQ.md](docs/DAQ.md).

### Databases, files and reports

SQLite and Postgres (passwords stay in the macOS Keychain under an alias, never in the program), text and CSV,
data logs (`.lflog`) with a log viewer, Excel workbooks, Word and PDF reports, images and config files.

### Packs and the node SDK

Packs add nodes and panel controls. Each pack declares what it needs (files, network, instruments, native code)
and shows those permissions on a trust card before it installs. See [docs/PACKS.md](docs/PACKS.md).

<div align="center">

<table><tr><td>

<img src="docs/media/packs.png" alt="Tools, Packs: LabFlow Core, LabJack DAQ and MCC DAQ with their permissions" width="100%" />

</td></tr></table>

</div>

_Tools > Packs: the built-in core and the two DAQ packs that ship with LabFlow._

### Classic layout

Settings > Layout > Classic gives people used to two-window graphical test tools a familiar arrangement:
separate panel and diagram windows, palettes at the cursor, a Tools palette, click-to-wire and a run toolbar on
each window. All artwork in LabFlow is our own.

<div align="center">

<table><tr><td>

<img src="docs/media/classic.png" alt="The Classic layout: a panel window and a diagram window side by side" width="100%" />

</td></tr></table>

</div>

_The Classic layout: one window for the panel, one for the diagram, tiled left and right._

### Standalone apps

A project's `builds` entry turns into its own Mac app that opens straight into its panel, with its own name,
icon and version, ad-hoc signed. Programs ship as readable `.lfp` JSON inside the bundle. The builder
(`src/main/builder.ts`) is tested end to end on packaged builds; the Build Application dialog is not in the menus
yet.

### Git diff and merge for programs

Programs are JSON, so git works on them. Compare Programs shows two versions side by side, the Source Control
panel stages, commits and shows history, and Set Up Git Merge registers a merge driver (`lf merge-driver`) that
merges programs node by node. The `lf` command line also runs the analyzer and test programs (`*.test.lfp`) in CI.

### Localization

English and Arabic, with right-to-left layout for the shell. A project can carry its own string table for panel
labels and dialogs. The Arabic translation is machine-made and has not been reviewed by a native speaker yet.

### The TestFlow Agent

The TestFlow Agent is TestFlow's hosted product. It is not in this repository. The TestFlow Agent button in the
toolbar opens it in your browser.

### Open files made in LabVIEW

File > Import from LabVIEW reads `.vi`, `.ctl`, `.vit` and `.vim` files and `.lvproj`, `.lvlib` and `.lvclass`
XML that you have the rights to, and translates them into a new LabFlow project. Password-protected files are
detected and never opened. The original files are never changed. An import report says
which functions were mapped and which became Not Translated nodes.

This is early. Measured on 1,704 files from 24 public open-source repositories
([full results](docs/interop/PUBLIC-RESULTS.md)):

| Stage | Result |
|---|---|
| Files parsed | 1,703 of 1,704 |
| VIs translated into LabFlow programs | 1,536 |
| Wires carried over | 96.3% |
| Function and subVI uses mapped | 59.6% |
| Translated VIs that compile with no error | 58 of 1,536 (3.8%) |
| Outputs equal to an independent expectation | 8 of 8 checks |

Reading is solid; running most real-world files is not there yet, because one unmapped node stops a program.
For anything LabFlow cannot translate, the bridge calls the VI in your own licensed LabVIEW on a Windows PC
(the LabFlow side is built and tested against a reference gateway; the gateway itself is
[specified](bridge/labview-gateway/README.md) but not built yet).

## Get started

### Install

[LabFlow v0.1.0](https://github.com/AKamaly/LabFlow/releases/tag/v0.1.0) has a Mac `.dmg` for Apple Silicon and a
Windows x64 `.exe` installer. Both are unsigned.

- **macOS:** open the `.dmg` and drag LabFlow to Applications. Then open LabFlow once and dismiss the warning,
  then go to System Settings > Privacy & Security and choose Open Anyway.
- **Windows:** SmartScreen may warn; choose More info, then Run anyway. The Windows build has not been tested on
  Windows yet.

Then open Tools > Examples, pick "Add two numbers" and press Run.

### Build from source: requirements

- macOS 14 or later (Apple Silicon is the tested target)
- Node.js 24 (`.nvmrc`)
- Git

### Build and run

```sh
git clone https://github.com/AKamaly/LabFlow.git LabFlow
cd LabFlow
npm ci
npm run build
npx electron .
```

`npm run dev` starts the app with hot reload instead.

### Check it

```sh
npm run typecheck
npm test            # vitest: 2,035 tests
npm run e2e         # Playwright drives the built Electron app (run npm run build first)
```

### Package a Mac app

```sh
npm run dist:mac    # dist/LabFlow-0.1.0-arm64-mac.zip and dist/LabFlow-0.1.0-arm64.dmg
```

The build is ad-hoc signed and not notarized. On another Mac, open LabFlow once and dismiss the warning, then go to
System Settings > Privacy & Security and choose Open Anyway. Details, the signed path and the Windows build:
[docs/INSTALL.md](docs/INSTALL.md), [docs/WINDOWS.md](docs/WINDOWS.md).

### First program

Open Tools > Examples, pick "Add two numbers" and press Run (Cmd+R). The Sum shows 5.000. The [help pages](docs/help)
walk through panels, diagrams, structures, debugging, instruments, data files, reports and packs.

## Architecture

```mermaid
flowchart LR
    R["Renderer<br/>sandboxed React<br/>Panel and Diagram editors<br/>Classic windows"]
    subgraph M["Main process"]
        D["DocStore<br/>one edit path<br/>undo, redo"]
        P["Pack manager<br/>permissions, trust"]
    end
    E["Engine<br/>Electron utilityProcess<br/>compiler, dataflow scheduler,<br/>debugger, instrument I/O"]
    N["Native host<br/>Electron run as Node<br/>koffi FFI, .NET, DAQ libraries"]
    I["Instruments<br/>socket, VXI-11, HiSLIP,<br/>USBTMC, serial, Modbus, SIM"]
    K["Packs<br/>nodes and panel controls"]

    R <-- "IPC: EditOps, run events" --> D
    D -- "compiled program" --> E
    E -- "values, probes, status" --> R
    E --> I
    E --> N
    P --> K
    K --> E
```

- **One edit path.** Every edit is a serializable `EditOp` applied to the
  authoritative `DocStore` in main. Undo and redo come from that single path.
- **The engine runs apart.** The dataflow engine and all instrument I/O run in an Electron utility process, so
  the editor never blocks and Abort always gets through.
- **Native code runs apart again.** Native calls, .NET and DAQ libraries load in a separate native host forked
  from the engine, so a crashing driver cannot take the engine down.
- **The renderer is sandboxed.** Context isolation on, no Node in the page, and a fixed preload API.

### Repository layout

```
src/main/       documents, files, menus, IPC, packs, the app builder
src/renderer/   React UI: editors, panels, Classic windows, i18n
src/engine/     compiler, scheduler, debugger, nodes, DSP, classes, native host
src/io/         instrument transports, drivers, DAQ, Modbus, databases, discovery
src/interop/    LabVIEW file reader and translator
src/shared/     the model, edit ops, types and protocols shared by every process
src/cli/        the lf command line: analyze, test, merge driver
packs/          packs that ship with LabFlow (core, LabJack DAQ, MCC DAQ)
examples/       31 example programs
templates/      project templates
docs/           help pages, node reference, packs, DAQ, interop notes
e2e/            Playwright tests that drive the built app
evals/          interop evaluations
```

## Honest limits

- **Alpha.** Expect rough edges. File formats may still change before 1.0.
- **Hardware paths are simulator-verified.** The transports, drivers and DAQ packs are tested against simulated
  instruments and fake vendor libraries. Most have not been run against real hardware yet, and the imported
  instrument drivers have not been checked on real instruments.
- **NI DAQ devices are not supported.** NI ships no DAQmx driver for macOS.
- **Windows is untested.** The installer builds; it has not been installed or run on a Windows PC.
- **Installers are not signed or notarized yet.**
- **What is tested:** 2,035 unit tests, end-to-end tests that drive the Electron app, and the packaged macOS app.
- **LabVIEW import compiles a minority of real files** (3.8% on the public set above). Reading and translation
  are much further along than running.
- **The Arabic translation is machine-made.**

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) first; for security reports, see
[SECURITY.md](SECURITY.md).

## Trademarks

LabVIEW, TestStand and NI are trademarks of National Instruments Corporation, an Emerson company. LabFlow is an
independent project and is not affiliated with, endorsed by or sponsored by National Instruments or Emerson.
LabFlow contains no NI code or artwork; LabVIEW names are used only to describe file compatibility. All LabFlow
icons, glyphs and artwork are our own.

## License

[MIT](LICENSE). Copyright (c) 2026 TestFlow Technologies Inc.

## About TestFlow

LabFlow is built by the team at [TestFlow](https://testflowinc.com). TestFlow makes AI agents for electronics
testing: describe the test, and the agent builds the automation, drives the lab instruments and writes the
report. It is made for engineers who work with lab instruments, in electronics and semiconductors.

Website: [testflowinc.com](https://testflowinc.com)
