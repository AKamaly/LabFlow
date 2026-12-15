# Changelog

All notable changes to LabFlow are listed here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html). LabFlow is alpha, so file formats and behavior may
still change before 1.0.

## [Unreleased]

### Changed

- The TestFlow Agent is TestFlow's hosted product. It is not in this repository. The TestFlow Agent button in the
  toolbar opens it in your browser, and Sign in and Sign up open TestFlow on the web.

## [1.1.0] - 2026-12-15

LabFlow 1.1.0 is the second pre-release. It adds updates inside the app, Linux and Intel Mac builds, a reliable Stop,
many language, panel, graph and I/O features, and an experimental NI-DAQmx pack. Copies of 0.1.0 have no updater,
so 0.1.0 users must download 1.1.0 from the [releases page](https://github.com/AKamaly/LabFlow/releases) by hand
once. After that, LabFlow offers new versions itself.

### Added

- **Updates.** Check for Updates (LabFlow menu on the Mac, Help menu on Windows and Linux) and an automatic
  check at most once a day, which can be turned off in Settings > Updates. Windows and Linux AppImage installs
  download and restart into the new version. Unsigned Mac builds use a LabFlow-specific swap that runs after the
  app quits. A Linux deb opens the download page.
- **Linux and Intel Mac builds.** An x64 AppImage and deb for Linux, and an x64 `.dmg` and zip for Intel Macs, plus
  `SHA256SUMS.txt` and a third-party notices file (Help > Third-Party Notices). Windows build checks run in CI.
- **Start screen.** New Program, Open and Open Project buttons, recent programs and projects, the Examples
  browser, templates, and a short getting-started card.
- **Shell.** File > Open Project and Close Project, Tools > Build Application, View > Theme (system, light, dark),
  Help > Keyboard Shortcuts (searchable), and Print to PDF of the diagram or panel you see.
- **Diagnostics.** Help > Copy Diagnostics and Help > Report a Bug, which copy version and system details and the
  last log lines with secrets and your home folder removed. LabFlow now keeps a rotating log file.
- **Language.** Functional globals (an uninitialized shift register keeps its value between loop runs and calls),
  a Feedback Node, subprogram reentrancy settings (non-reentrant, preallocated, shared), conditional and
  concatenating output tunnels, a stop terminal on the For Loop, an error-cluster Case selector, and a
  case-insensitive text Case.
- **Numbers and analysis.** i8, u64, single, extended and complex single types, a representation picker on numeric
  controls, waveform attributes, complex FFT, inverse FFT, amplitude and phase spectrum, cross and auto
  correlation, convolution and deconvolution, linear algebra (matrix multiply, inverse, determinant, solve, dot
  product), a Bessel filter, Flatten To String, Unflatten From String and Type Cast. The Formula node takes lists,
  if and else, and for, while and do loops.
- **Panel controls.** Tab control, ring and menu ring, listbox, multicolumn listbox, tree, decorations (frame,
  rectangle, rounded rectangle, ellipse, line), vertical slider, progress bar, tank and knob, bring to front and
  send to back, and panel resize by anchoring or scaling.
- **Graphs and charts.** Axis settings (manual range, log scale, labels, units, grid), multi-plot graphs with a
  legend, two cursors with a readout, intensity graph and chart, digital waveform graph, strip, scope and sweep
  chart modes, and right-click export to CSV or an image, and Copy Image.
- **Instruments.** GPIB, PXI and VXI resources through any installed VISA library (not tested with a real
  library), full serial settings and `COM` and `ASRL` names, an Open Serial Instrument node, Write Bytes, Read
  Bytes and Read Binary Block nodes, raw TCP and UDP nodes, and an instrument scan that lists Windows and Linux
  serial ports and hides Bluetooth ports.
- **Files and reports.** TDMS read and write, XML parse, query and build, a Call Python node with
  Settings > Python, and Report Image and Report Graph blocks that work in HTML, PDF, Word and Excel reports.
- **DAQ.** An experimental NI-DAQmx pack (Windows and Linux, not tested on a real driver or device). See
  [docs/DAQ.md](docs/DAQ.md).
- **Diagram editor.** Drag a node into or out of a structure and the file follows. Quick Add and the Node Palette
  find structures and constants. Right-click inside a structure, and Create Constant, Create Control and Create
  Indicator on a port. A refused wire says why.
- **File format.** A migration layer for saved files, and [docs/file-format.md](docs/file-format.md).
- **Examples.** Five new examples (36 in all): functional global, stored value, TDMS log, XML station file, and a
  report with a graph.

### Changed

- **LabVIEW import.** 246 of 1,536 public VIs now compile (16.0%, was 58). Case selectors, disable structures, typedefs, class private data, variant attribute functions, Type Cast, error-driven Cases, concatenating and conditional tunnels and the new number types are read, wrong-result translations are fixed, and importing in the app follows subVI links.

- Save As renames the program in the tab, the sidebar, the window title and the file. Older files saved as
  "Untitled" open under their file name.
- New programs are non-reentrant by default. Files without a reentrancy setting keep the earlier behavior.
- An uninitialized shift register now keeps its value between runs of the same loop inside one program run. This
  changes programs that relied on it restarting from the type default.
- The Errors dock folds to its tab strip when there are no errors.
- The floating palettes sit below the run bar and the panel toolbar.
- Tile Left and Right is hidden in the LabFlow layout and shown in Classic.
- Charts and graphs draw on one LabFlow canvas instead of uPlot.
- Lists larger than 16,777,216 elements fail with an error instead of exhausting memory.

### Fixed

- **Stop.** Stop now ends a stuck program. If a node blocks the engine, LabFlow restarts the engine after a short
  wait and says so. A program that runs out of memory ends with a message and the engine restarts.
- **Stop button in a loop.** A control terminal dragged into a While Loop now lives in the loop, so a Stop
  button read on every pass ends it. Clicks on a panel control during a run no longer get lost to a focus scroll.
- Analyze Project no longer fails when the project contains a class.
- Windows and Linux serial ports are now listed in the Instruments window, and serial writes no longer re-encode bytes above 0x7F.
- An enum shows captions that a program set at run time.

### Known limits

- Installers are not signed or notarized. Updates are checked against the checksums in the release feed, not
  against a code signature.
- No real instrument, VISA library, DAQ device or NI-DAQmx driver was tested. Hardware paths are verified on
  simulators, fakes and local sockets.
- Splitter panes, a subpanel, fixed-point numbers, dynamic data and data value references are not built.
- Elliptic filters are not built.

## [0.1.0] - 2026-12-14

First public pre-release.

### Added

- **Editor.** Panel and Diagram editors in Split, panel-only and diagram-only views, with Quick Add (Cmd+K), a
  Node Palette and a Control Palette, an Inspector, Find, Clean Up Diagram, and undo and redo for every edit.
- **Engine.** A dataflow compiler and scheduler that runs in its own utility process, with Run, Run
  Continuously, Pause and Abort, and a crash-loop breaker that restarts the engine.
- **Nodes.** 340 built-in nodes in the `core` pack: math, logic, compare, text, lists, records, errors, timing,
  files, dialogs, instruments, signals, reports, program and structure nodes. See `docs/node-reference.md`.
- **Structures.** For Loop, While Loop and Timed Loop with shift registers and tunnels, Case, Sequence, Event
  Structure, In Place Element, and Disable and Conditional Disable structures.
- **Types and reuse.** Typedefs (`.lftype`), classes with methods and dynamic dispatch (`.lfclass`), polymorphic
  programs, subprograms, packed libraries (`.lfpack-lib`), and three project templates (state machine, message
  handler, worker).
- **Concurrency.** Queues, notifiers, semaphores, user events and asynchronous jobs.
- **Debugging.** Highlight Flow, probes, breakpoints, Step Over, Step Into, Step Out, an Errors list, and a run
  log.
- **Instrument I/O.** VISA-style resource strings over raw socket, VXI-11, HiSLIP, USBTMC and serial, Modbus,
  instrument discovery, a driver library, and simulated `SIM::DMM`, `SIM::PSU` and `SIM::SCOPE` instruments.
- **DAQ packs.** LabJack (T4, T7, T8) and Measurement Computing packs, each with a simulated device. Tested on
  simulators and fake vendor libraries only.
- **Data and reports.** SQLite and Postgres, CSV and text files, data logs (`.lflog`) with a viewer, Excel
  workbooks, Word and PDF reports, images, and config files.
- **Packs.** A node and panel-control SDK with a manifest, declared permissions and a trust card before install.
- **Standalone apps.** A builder that turns a project's `builds` entry into a Mac app. There is no menu item for
  it yet.
- **Git.** Compare Programs, a Source Control panel, and a merge driver (`lf merge-driver`) that merges programs
  node by node. The `lf` command line runs the analyzer and test programs (`*.test.lfp`).
- **TestFlow Agent.** The TestFlow Agent is TestFlow's hosted product. It is not in this repository. The TestFlow
  Agent button in the toolbar opens it in your browser.
- **LabVIEW import.** File > Import from LabVIEW reads `.vi`, `.ctl`, `.lvproj`, `.lvlib` and `.lvclass` files
  and others into a new project. Early: 58 of 1,536 translated public VIs compile. See
  `docs/interop/PUBLIC-RESULTS.md`.
- **Localization.** English and Arabic with right-to-left layout. The Arabic translation is machine-made.
- **Classic layout.** Separate panel and diagram windows, palettes at the cursor and a Tools palette.
- **Examples and docs.** 31 example programs, ten help pages, and a generated node reference.
- **Installers.** A Mac `.dmg` for Apple Silicon and a Windows x64 `.exe`, both unsigned.

### Known limits

- The Windows build has not been installed or run on a Windows PC.
- Installers are not signed or notarized.
- Hardware paths are verified on simulators and fake libraries, not on real instruments.
- NI DAQ devices are not supported.

[Unreleased]: https://github.com/AKamaly/LabFlow/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/AKamaly/LabFlow/compare/v0.1.0...v1.1.0
[0.1.0]: https://github.com/AKamaly/LabFlow/releases/tag/v0.1.0
