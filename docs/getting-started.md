# Getting started

This page takes you from install to a program with a loop, a Stop button and a live chart in about five minutes. No instrument and no account are needed. Everything here runs on your computer.

## 1. Install

Download the latest installer from the [releases page](https://github.com/AKamaly/LabFlow/releases).

- **macOS (Apple Silicon or Intel):** open the `.dmg` and drag LabFlow to Applications. The build is not notarized. Open LabFlow once and dismiss the warning, then go to System Settings > Privacy & Security and choose Open Anyway.
- **Windows (x64):** run the `.exe`. SmartScreen may warn. Choose More info, then Run anyway. The Windows build has not been tested on a Windows PC yet.
- **Linux (x64):** make the `.AppImage` executable and run it, or install the `.deb`. See [INSTALL.md](INSTALL.md).
- **From source:** see [INSTALL.md](INSTALL.md).

On first launch LabFlow copies its example programs to `~/Documents/LabFlow/Examples` and opens `add-two-numbers.lfp`. Press Run (Cmd+R) and the Sum indicator shows 5.000. That is the whole loop: edit, run, read the result.

With no program open, LabFlow shows a start screen. It has New Program, Open and Open Project buttons, your recent programs and projects, an Examples button that opens the examples browser, Templates for a new project, and a three-step Getting started card.

LabFlow checks for new versions about a minute after it starts, at most once a day. Use Check for Updates (LabFlow menu on the Mac, Help menu on Windows and Linux) to check now, and Settings > Updates to turn the automatic check off. See [INSTALL.md](INSTALL.md#updates).

## 2. How a program is laid out

A program is one file with two surfaces.

- The **Panel** is the user interface. It holds controls (inputs) and indicators (outputs).
- The **Diagram** is the code. It holds nodes joined by wires. Every panel item has a terminal on the Diagram.

A node runs when all its wired inputs have data. Nodes with no wire between them run at the same time.

Switch between the two with View > Panel / Diagram (Cmd+E), or show both with View > Split View (Cmd+Shift+E).

## 3. First program: add two numbers

1. File > New Program (Cmd+N).
2. View > Control Palette (Cmd+2). Add two Numeric controls and one Numeric indicator to the Panel.
3. View > Panel / Diagram (Cmd+E) to open the Diagram. Each panel item now has a terminal.
4. Edit > Quick Add (Cmd+K), type `add`, press Return. This places an **Add** node.
5. Drag from each control terminal to an input of Add. Drag from the Add output to the indicator terminal.
6. Run > Run (Cmd+R). Change the controls and run again.

If Run is disabled, open View > Errors (Cmd+L). Each line names the node and says what is wrong, for example a missing wire.

## 4. Second program: a While Loop with a Stop button and a chart

This is the classic first program for a bench: sample something over and over, plot it, and stop when you say so.

1. File > New Program, then open the Diagram (Cmd+E), or use View > Split View (Cmd+Shift+E) to see both.
2. Right-click an empty spot and choose **Add While Loop**. Drag a corner to make it large.
3. Press Cmd+K and add a **Button** (search `stop button`) and a **Chart**. Their terminals appear on the Diagram. Drag both into the loop. They now belong to the loop, so they are read on every pass.
4. Right-click inside the loop, choose Quick Add, and add a **Random Number** node and a **Wait** node. Both land inside the loop.
5. Right-click the **ms** input of Wait and choose **Create Constant**. Set it to 100. Wait takes milliseconds, so the loop runs about ten times a second.
6. Draw wires by dragging from an output to an input: the Button terminal to the loop's stop condition, and Random Number to the Chart terminal. If a wire is refused, a message says why, for example that the stop condition takes true or false and the wire brings a number.
7. Run > Run (Cmd+R). The chart fills as the loop runs. Click the Button on the Panel and the loop ends. Run > Abort (Cmd+.) also ends it, and if a node ever blocks the engine, LabFlow restarts the engine after a few seconds and tells you.

Run > Highlight Flow (Cmd+Shift+H) shows values moving along the wires. Right-click a wire and choose Probe to watch a value in the Probes tab.

You can also right-click a port and choose Create Control or Create Indicator to make a typed terminal already wired to it. The example **While Loop until a limit** shows the same stop condition with an input tunnel, and **Event Structure: a button and a timeout** shows a Stop button handled by an event.

## 5. Save

- File > Save (Cmd+S) writes a `.lfp` file. It is readable JSON, so it works with git.
- File > Save As… (Cmd+Shift+S) saves a copy under a new name.
- File > Save All (Cmd+Alt+S) saves every open program.
- LabFlow writes a recovery copy every 30 seconds. If it stops before you save, it offers Restore or Discard the next time you open it.
- A crash cannot leave a half-written file: saves go to a temporary file first and the previous version is kept as `.bak`.

To keep several programs, instruments and settings together, use File > New Project (Cmd+Shift+N). A project is a `.lfproj` file next to your programs. File > Open Project (Cmd+Shift+O) and Close Project open and close it, and File > Open takes a `.lfproj` too. File > Print to PDF saves the diagram or panel you are looking at.

## 6. Examples and templates

- **Tools > Examples…** opens the examples browser. There are 36 programs, from Add two numbers to a PID simulation. See the [gallery](examples.md).
- **Tools > Open Examples Folder** opens the folder in your file manager.
- **File > New from Template…** starts a project from a template: state machine, message handler or worker.

Copy an example and change it. It is the fastest way to learn a node.

## 7. Simulated instruments

Three simulated instruments need no hardware:

- `SIM::DMM`, a multimeter
- `SIM::PSU`, a power supply
- `SIM::SCOPE`, an oscilloscope

Use them as the resource text of an **Open Instrument** node, then chain **Write**, **Read**, **Query Number** and **Close Instrument**. Values from a `SIM::` session are labelled Simulated in reports and indicator summaries. The examples **Read a multimeter into a graph** and **Ramp a power supply and log to CSV** use them.

To use a real instrument, replace the resource text with its address, for example `TCPIP0::192.168.1.5::5025::SOCKET`. Tools > Instruments… lists what LabFlow can find over USB, serial and the network, and Identify sends `*IDN?`. See the [instruments guide](help/06-instruments.md). Hardware paths are tested on simulators, so report what you see on real benches.

## 8. Where to get help

- **Help > LabFlow Help** searches the guides and the [node reference](node-reference.md).
- **Help > Context Help** (Cmd+Shift+/) explains the node under your pointer and what its ports expect.
- **Tools > Node Reference** lists every built-in node.
- **TestFlow Agent** (View > TestFlow Agent, Cmd+J): TestFlow's hosted product. It is not in this repository; the toolbar button opens it in your browser.
- Questions and ideas: [GitHub Discussions](https://github.com/AKamaly/LabFlow/discussions).
- **Help > Keyboard Shortcuts** lists every shortcut and can be searched.
- Bugs: Help > Report a Bug opens a prefilled [GitHub issue](https://github.com/AKamaly/LabFlow/issues) with your version and OS, and copies the details to paste into it. Help > Copy Diagnostics copies the version, system details and the last log lines with secrets and your home folder removed. Add the program if you can. Help > Show Log Folder opens the log folder.

## Next

- [Panels](help/02-panels.md), [Diagrams](help/03-diagrams.md), [Structures](help/04-structures.md), [Debugging](help/05-debugging.md)
- [Coming from LabVIEW](coming-from-labview.md)
- [Architecture](architecture.md)
