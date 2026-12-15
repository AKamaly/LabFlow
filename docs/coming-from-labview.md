# Coming from LabVIEW

If you have built a front panel and a block diagram, you already know most of LabFlow. This page maps the ideas you know to where they live here, and says plainly what is missing.

LabVIEW is a trademark of National Instruments (an Emerson company). LabFlow is not affiliated with or endorsed by National Instruments or Emerson. The names appear here only to describe compatibility. LabFlow ships no NI code, icons, fonts or artwork, and all of its artwork is its own. See [interop/LEGAL.md](interop/LEGAL.md).

## Concept map

| LabVIEW | LabFlow | Notes |
|---|---|---|
| VI | Program (`.lfp`) | One readable JSON file with a Panel and a Diagram. It diffs and merges in git. |
| Project (`.lvproj`) | Project (`.lfproj`) | Lists programs, named instruments, databases, libraries, globals, strings and builds. File > New Project, or Open Project in the project sidebar. |
| Front panel | Panel | Controls and indicators. View > Panel / Diagram (Cmd+E). |
| Block diagram | Diagram | Nodes and wires. Split View (Cmd+Shift+E) shows both. |
| Functions palette | Node Palette (Cmd+1) and Quick Add (Cmd+K) | Grouped by category, and searchable by name or alias. |
| Controls palette | Control Palette (Cmd+2) | Numerics, sliders, gauges, booleans, text, tables, arrays, records, charts and graphs. |
| Tools palette, palettes at the cursor | Settings > Layout > Classic | Separate panel and diagram windows, palettes at the cursor, a Tools palette, click-to-wire. |
| Terminals | Terminals | Every panel item gets a terminal on the Diagram. |
| Wire color and thickness | Wire color by type | Lists draw thicker than single values. A dot shows a numeric widening. A dashed wire is broken. |
| For Loop, While Loop | For Loop, While Loop | Right-click the border to add tunnels or shift registers. A While Loop always runs once. A For Loop can have a Stop Terminal (border menu or Inspector). |
| Shift register | Shift register | Wire a starting value outside the loop. Leave the outer input unwired and it keeps its value from the last run of the loop (a functional global). |
| Feedback node | Feedback Node | Sits directly inside a For, While or Timed Loop. Wire `init` for a starting value. |
| Auto-indexing tunnel | Tunnel with a mode | Out of a loop it keeps the last value, collects every pass into a list, collects only the passes where a condition is true (conditional), or joins lists (concatenating). Into a loop it can step through a list. |
| Case structure | Case | The selector can be true and false, a whole number or a list or range of them, text (optionally ignoring case), an enum or an error. Mark a default frame. |
| Flat sequence | Sequence | Frames run left to right and pass values through tunnels. |
| Event structure | Event Structure | Value change, mouse, key and user events, plus a timeout frame. See the example "Event Structure: a button and a timeout". |
| Timed loop | Timed Loop | Best effort timing on macOS. Treat priority as a hint. |
| Disable structure | Disable and Conditional Disable | |
| In Place Element structure | In Place Element | |
| subVI | Subprogram node | Edit > Create Subprogram from Selection (Cmd+Shift+M). The connector lists which controls become inputs and which indicators become outputs. |
| Connector pane and icon | Connector and icon | Set in the Inspector (Cmd+I) with nothing selected. |
| Polymorphic VI | Polymorphic Program (`.lfpoly`) | Picks the first program whose inputs take the wired types. |
| Reentrant execution | Inspector > Execution | Non-reentrant (one shared instance, calls queue), preallocated (one instance per call site) or shared (a fresh instance per call). New programs are non-reentrant. |
| Cluster | Record | Bundle and Unbundle nodes. A record type has named fields. |
| Array | List | Build List, Index List, and a 2D index node. |
| Type definition (`.ctl`) | Typedef (`.lftype`) | File > New Type…. An edit updates every open program that uses it. |
| Custom control | Control (File > New Control…) | |
| LabVIEW class (`.lvclass`) | Class (`.lfclass`) | Fields, methods, inheritance, dynamic dispatch. New Object, Get Field, Set Field, Call Method, Cast Object. |
| Library (`.lvlib`) | Packed library (`.lfpack-lib`) | Tools > Build Packed Library… and Project > Add Packed Library…. |
| Variant | Variant | With attribute nodes. |
| Waveform | Waveform | A start time, a step, a list of samples, and optional named attributes. |
| Numeric representation | Representation picker | i8 to u64, single, double, extended and complex single or double, in the Inspector of a numeric control. |
| Flatten To String, Type Cast | Flatten To String, Unflatten From String, Type Cast | In the Text and Math categories. |
| Formula Node | Formula node | Lists, if and else, and for, while and do loops with break and continue. |
| Graph, chart, XY graph | Graph, Chart, XY Graph | Axis range and log scale, several plots with a legend, two cursors, strip, scope and sweep modes, export to CSV or an image. |
| Intensity graph and chart, digital waveform graph | Intensity Graph, Intensity Chart, Digital Graph | In the Control Palette. |
| Tab control, ring, listbox, tree | Tab, Ring, Listbox, Multicolumn Listbox, Tree | Plus decorations (frame, rectangle, rounded rectangle, ellipse, line) and a panel resize option, anchor or scale. |
| TDMS, XML | TDMS nodes, XML nodes | TDMS Open, Write, Read, Set and Get Properties, List and Close. Parse, Query and Build XML, and Read and Write XML File. |
| Python node | Call Python | Runs your own Python 3. Set the interpreter in Settings > Python. |
| TCP and UDP | TCP and UDP nodes | Open, Listen, Wait, Read, Write and Close. |
| Queue, notifier, semaphore, user event | Same | The wire carries a reference for one run. |
| Asynchronous call by reference | Jobs | Start a program as an asynchronous job and wait for it. |
| Error cluster | Error value | See below. |
| VISA resource name | Resource text | See below. |
| Probe, breakpoint, highlight execution | Probe, Toggle Breakpoint, Highlight Flow | Plus Step Over (F6), Step Into (F7) and Step Out (F8). |
| Context help | Help > Context Help (Cmd+Shift+/) | |
| Application builder | Tools > Build Application… | Makes a standalone Mac app from the project's `builds` entry. Other platforms show a message. Only the Mac path is built. |
| Project open and close | File > Open Project…, Close Project | Cmd+Shift+O opens one. |
| Call Library Function node | Call Library Function (`native.call`) | Loads native libraries in a separate host process. |
| .NET nodes | .NET calls | Through the native host. |
| Test programs | `*.test.lfp` programs and the `lf` command line | Tools > Run Tests runs test programs. |

## Errors

An error value is a record with a status, a code and a source. Nodes that can fail, such as file and instrument nodes, have an optional error input and an error output. Wire them in a line so later steps skip when an earlier one fails, and show the result on an Error box indicator. The Errors category has Make Error, Merge Errors, Clear Error and Error Text.

An error value works as a Case selector. Name the frames Error and No Error. A warning counts as No Error.

## Instruments and VISA

LabFlow talks to instruments directly, with no vendor runtime. Resource text looks the way you expect.

- `TCPIP0::192.168.1.5::5025::SOCKET` raw socket
- `TCPIP0::192.168.1.5::INSTR` VXI-11
- `TCPIP0::192.168.1.5::hislip0::INSTR` HiSLIP
- `USB0::0x0957::0x1755::MY12345678::INSTR` USBTMC over libusb
- `ASRL/dev/cu.usbserial-1410::INSTR` serial, or `ASRL3::INSTR` and `COM3` on Windows
- `GPIB0::5::INSTR`, `PXI...` and `VXI...` through a VISA library you installed
- `SIM::DMM`, `SIM::PSU`, `SIM::SCOPE` simulated

The chain is Open Instrument, then Write, Read, Query and Query Number (the session wire carries the order), then Close Instrument.

For serial settings (baud rate, data bits, parity, stop bits, flow control) use the Open Serial Instrument node. For binary data use Write Bytes, Read Bytes and Read Binary Block, which reads an IEEE 488.2 block as numbers. TCP and UDP nodes handle sockets that are not instruments.

GPIB, PXI and VXI resources go through whatever VISA library is installed on the computer, from any vendor (the shared `visa64.dll` on Windows, a VISA framework on the Mac, `libvisa.so` on Linux). LabFlow loads it as is and ships none.

Differences to know:

- No VISA library was loaded for real in testing, and no real GPIB, serial or binary-capable instrument was attached. Everything is verified on simulators, fakes and local sockets.
- On a Mac, LabFlow numbers `ASRLn` ports in its own order (USB adapters first). The error message lists the ports. This is a LabFlow convention and does not reproduce VISA's numbering.
- The driver-file runtime still joins text for IEEE 488.2 blocks. The generic nodes above read them properly.

## Opening files made in LabVIEW

File > Import from LabVIEW… translates your own files into a new LabFlow project. The picker takes `.lvproj`, `.lvlib`, `.lvclass`, `.ctl`, `.vi`, `.llb`, `.vip` and `.ogp`. Nothing is written back to the originals. VISA resource strings found in the files become project instrument aliases. Password-protected files are detected and never opened. An import report lists what mapped and what became a Not Translated node.

Honest limits, measured on 1,704 files from 24 public open-source repositories (see [interop/PUBLIC-RESULTS.md](interop/PUBLIC-RESULTS.md)):

- 1,703 of 1,704 files parse, and 1,536 VIs become LabFlow programs.
- 59.6% of function and subVI uses map to a LabFlow node, and 96.3% of wires carry over.
- 246 of the 1,536 translated public VIs (16.0%) compile with no error, up from 58 in 0.1.0. One unmapped node stops a program.
- Reading is much further along than running. Treat an import as a head start, not a finished port.
- The LabVIEW 8.x file layout is not read.
- There is no export back to `.vi`.
- Anything that needs NI software, such as toolkits or `vi.lib`, can only run through the bridge to your own licensed LabVIEW on a Windows PC. The LabFlow side of the bridge is built. The gateway that runs inside LabVIEW is specified and not built. See [interop/BRIDGE.md](interop/BRIDGE.md).

## Not supported yet

- **NI DAQmx is experimental.** An NI-DAQmx pack (Windows and Linux) is bundled, and it has never run against a real driver or device. The LabJack and Measurement Computing packs are tested on fake vendor libraries. See [DAQ.md](DAQ.md).
- **Some data types.** No fixed point, dynamic data or data value references.
- **Some panel controls.** No subpanel and no splitter panes. Panel scaling and anchoring exist, and fonts do not scale. Tab page captions are edited in the Inspector, and multicolumn listbox columns have equal widths.
- **Graph limits.** An intensity graph's axes are cell indices (no x0 and dx scaling), and cursors read the first plot only. Cursors you drag are not saved, only ones set in the Inspector.
- **Structure limits.** A Feedback Node must sit directly inside a loop, not inside a Case within it. A tunnel cannot be conditional and concatenating at once. There is no "initialize on first call" option, and a shared clone is a fresh instance per call, not a pooled one.
- **Analysis.** There are Butterworth, Chebyshev and Bessel filters. There are no elliptic filters.
- **File formats.** TDMS read loads the whole file, DAQmx raw data and fixed-point channels are refused, no index file is written, and TDMS was checked against the public spec only, not against files from another writer. XML has no namespace matching and does not expand DOCTYPE entities. The Python node loses integers above 2^53.
- **Hardware.** Nothing has been tested on a real instrument, VISA library or DAQ device.
- **Builds.** Installers are unsigned. Build Application makes Mac apps only, and a build from a real packaged LabFlow was not verified. Windows and Linux builds have not been installed on real machines by the maintainers.

The [roadmap](../ROADMAP.md) lists what comes next.

## A short orientation

1. Open Tools > Examples… and run **Add two numbers**.
2. Open **While Loop until a limit** and **State machine** for the loop patterns you know.
3. Press Cmd+K and type the LabVIEW name of a node. Most nodes carry aliases, so Quick Add finds "plus" for Add.
4. Open Help > Context Help (Cmd+Shift+/) and hover a node.
5. Read [Getting started](getting-started.md) for the first program.
6. Use the Help > Keyboard Shortcuts sheet to find the keys you know.
