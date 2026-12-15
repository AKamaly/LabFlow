# Roadmap

What is next for LabFlow, in rough order of priority. There are no dates. Items move when someone does the work,
and this file records intent, not a promise. For what has already shipped, read the [changelog](CHANGELOG.md) and
the release notes. To argue for something here, open a thread in
[Discussions](https://github.com/AKamaly/LabFlow/discussions).

The list was last updated for v1.1.0. Everything that shipped since 0.1.0 is in the [changelog](CHANGELOG.md).

## Trust and distribution

- **Code signing.** Mac builds are ad-hoc signed and not notarized. Windows and Linux builds are unsigned. Mac
  and Windows need paid certificates (an Apple Developer ID and a Windows code-signing certificate). Updates are
  checked against release checksums until then.
- **Tested Windows and Linux builds.** The installers are built in CI and have not been run on real machines by
  the maintainers. Serial port names such as `COM3` and the Windows update path need checking on real Windows.
- **Package-manager installs** (Homebrew, winget, Scoop).
- **Build Application on Windows and Linux**, and a check of a Mac build made from a packaged LabFlow.

## Instruments and I/O

- **Real hardware verification.** Drivers, DAQ packs, VISA and serial transports and binary reads are tested on
  simulators, fakes and local sockets. Reports from real benches are the fastest way to move this.
- **NI-DAQmx** is experimental and has never run against a real driver. It reads a fixed sample count, has no
  triggers, no current or thermocouple channels and no counter frequency or period.
- **The LabVIEW bridge gateway** is specified (`bridge/labview-gateway/`) and not built.
- **TDMS** needs an index file, streaming reads for large files, and a cross-check against files from another
  writer. **XML** needs namespace matching and DOCTYPE entities.
- **Instrument drivers** should read IEEE 488.2 blocks through the new binary block reader.

## Language and editor

- **Feedback Node** placement inside a Case within a loop, and a pooled-clone model for shared reentrancy.
- **Data types:** fixed point, dynamic data and data value references.
- **Panel controls:** a subpanel and splitter panes, in-place page captions on tabs, per-column widths in the
  multicolumn listbox, and font scaling.
- **Graphs:** x0 and dx scaling on intensity graphs, a plot choice per cursor, and saving dragged cursors.
- **Analysis:** elliptic filters.

## LabVIEW import

- Raise the share of imported VIs that compile (16.0% on the public set, 246 of 1,536), which depends mostly on mapping more
  functions.
- Map LabVIEW conditional and concatenating tunnels directly. The importer still turns them into index tunnels
  with a warning.
- Read the LabVIEW 8.x layout.
- LabFlow cannot export back to `.vi`.

## Robustness and accessibility

- **Pack sandboxing.** Packs run with full Node today and rely on the permission trust card.
- **Keyboard and screen reader use** of the diagram.
- **A check of out-of-memory handling on Windows.** It was measured on macOS only.

## Community

- Labeled good first issues and a social preview image on the repository.
- More examples and templates. Contributions of programs that others can learn from are welcome.
