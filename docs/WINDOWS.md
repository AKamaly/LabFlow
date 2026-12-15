# LabFlow on Windows (x64)

Status: the installer builds on a Mac (cross-build, no wine). It has **not** been installed or run on a Windows PC
by hand. The CI job `windows` (`.github/workflows/ci.yml`) runs the unit tests on `windows-latest`, builds the
unpacked app there and drives it with `e2e/packaged-win.spec.ts`; until that job has passed on GitHub, treat
everything below that happens on Windows as NOT RUN.

## Install

1. Run `LabFlow-Setup-0.1.0-x64.exe`. It is an NSIS installer, **unsigned**, per user (no administrator rights),
   and you can choose the folder. Windows SmartScreen says "Windows protected your PC" because the file has no
   publisher signature: choose More info, then Run anyway.
2. LabFlow keeps its own files in `%APPDATA%\LabFlow` (settings, recovery, user packs). Uninstalling
   leaves that folder in place (`deleteAppDataOnUninstall: false`), so a reinstall keeps your settings.
3. Programs and examples live where you save them. The first-run examples go to `Documents\LabFlow\Examples`.

## Instruments

| Resource | How LabFlow reaches it on Windows |
| --- | --- |
| `TCPIP0::host::port::SOCKET`, `TCPIP0::host::INSTR` (VXI-11), `...::hislip0::INSTR` | LabFlow's own network transports. Nothing to install. |
| Serial ports: `COM3`, `ASRL3::INSTR`, `ASRLCOM3::INSTR` | The `serialport` package (its Windows prebuild ships in the app). All three name COM3. Open Serial Instrument sets baud rate, data bits, parity, stop bits and flow control. The instrument scan lists COM ports with USB or motherboard hardware behind them, and leaves out Bluetooth serial links (`BTHENUM` in the plug and play id). |
| `USB0::0xVID::0xPID::SERIAL::INSTR` (USBTMC) | libusb through the `usb` package. **libusb opens only devices bound to WinUSB.** When libusb cannot open it and a VISA library is installed, LabFlow opens it through VISA instead. |
| `GPIB0::5::INSTR`, `PXI...`, `VXI...`, `USB...::RAW` | The optional VISA backend. Without a VISA library the open fails with "GPIB0::5::INSTR needs a VISA library, and none is installed on this computer." |
| Anything, when the open node's backend is set to `visa` | The VISA backend, for every resource except the simulators. |

### USBTMC: bind the instrument to WinUSB (Zadig)

Windows binds most USB instruments to the vendor's driver or to NI-VISA's, and then libusb cannot open them.
LabFlow's error says so ("bind the instrument to WinUSB with Zadig, or install NI-VISA").

1. Get Zadig from zadig.akeo.ie (LabFlow does not ship or download it).
2. Options, List All Devices. Pick the instrument (check the USB ID matches the VID and PID in the resource).
3. Choose WinUSB as the driver and press Replace Driver.
4. Unplug and replug the instrument, then open it in LabFlow.

Binding to WinUSB takes the instrument away from NI-VISA and vendor tools. To give it back, use Device Manager,
Update driver, and pick the vendor's driver again. If you already use NI-VISA for that instrument, skip Zadig: the
NI-VISA backend below opens it instead.

### Optional VISA backend (`src/io/visa-ni.ts`)

LabFlow uses any vendor's installed VISA library: NI-VISA, Keysight IO Libraries Suite, R&S VISA or another one
that installs the shared `C:\Windows\System32\visa64.dll`. It loads that file at run time, in the native host
process (koffi), and calls only the VISA specification's functions: `viOpenDefaultRM`, `viOpen`, `viWrite`, `viRead`,
`viSetAttribute`, `viClear`, `viClose` and `viStatusDesc`. Set `LABFLOW_VISA` to use another library file
(`LABFLOW_NI_VISA`, the older name, still works).

- No vendor file ships in the installer and LabFlow downloads nothing. Install the VISA library yourself.
- It opens GPIB, PXI, VXI and USB raw resources, which LabFlow has no transport of its own for.
- Open Instrument and Open Serial Instrument have a `backend` setting. `auto` (the default) uses LabFlow's own
  transports where it has one. `visa` opens every resource but the simulators through the VISA library (for example
  `ASRL3::INSTR` or a USB instrument already bound to the vendor's driver).
- On an `ASRL` session through VISA, LabFlow sets the baud rate, data bits, parity, stop bits and flow control
  (`VI_ATTR_ASRL_*`) and the termination character (`VI_ATTR_TERMCHAR`, `VI_ATTR_TERMCHAR_EN`).
- Writes go as raw bytes (`uint8_t *`), so bytes over 0x7F and binary data are sent unchanged.
- The same backend works on macOS (`/Library/Frameworks/VISA.framework/VISA`, `/Library/Frameworks/RsVisa.framework/RsVisa`)
  and Linux (`libvisa.so` in the usual library folders, `librsvisa.so`). **NOT RUN** with a real VISA library on any
  system: it is tested against a fake library only. A VISA library built only for Intel Macs cannot load into
  LabFlow on Apple silicon (not verified).

## How the Windows app differs from the Mac one

- **Frame and menu bar.** Windows keeps the system frame (minimise, maximise, close) and the menu bar
  (`src/main/window-chrome.ts`). The Mac's LabFlow menu is folded in: Settings and Exit (Ctrl+Q) at the end of File,
  About in Help, after Check for Updates and Third-Party Notices (`src/main/menu.ts`, `src/main/updater/config.ts`).
- **Files.** The installer registers `.lfp` and `.lfproj` (`win.fileAssociations`). A double-clicked file arrives on
  the command line; while LabFlow runs, a second launch hands its files to the running one and quits
  (`src/main/open-files.ts`, `src/main/single-instance.ts`).
- **Saving.** Saves write a temp file, keep a `.bak`, and rename over the file. Windows refuses a rename while a
  virus scanner or indexer holds the file, so the rename is retried briefly (`renameRetry` in `src/main/files.ts`).
- **Paths.** Program paths are kept in the platform's own form (`C:\Bench\main.lfp`). Subprogram paths inside a
  saved program stay relative with `/`, so a program saved on Windows opens on the Mac and the other way round
  (`src/shared/model/paths.ts`).
- **Build Application.** Copies the running LabFlow folder (the folder of `LabFlow.exe`), adds the program as
  `resources\lf-app`, renames the exe to the app's name, and leaves out the examples. The
  icon is LabFlow's: changing an exe icon needs a resource editor, which LabFlow does not ship.

## Build the installer

On Windows (complete, what CI does):

```
npm ci
npm run dist:win            # dist/LabFlow-Setup-0.1.0-x64.exe and dist/win-unpacked/
```

On a Mac:

```
export PATH=/opt/homebrew/opt/node@24/bin:$PATH
npm run dist:win
```

- Uses the cached Electron `win32-x64` zip (`scripts/electron-cache.cjs`) and the cached NSIS. No wine: the
  executable is not edited (`signAndEditExecutable: false`) and not signed.
- The icon is the prebuilt `build/icon.ico` (made from `build/icon.png` with
  `sips -z 256 256 build/icon.png --out i.png && sips -s format ico i.png --out build/icon.ico`), so electron-builder
  does not fetch its icon converter.

### The Windows-only packages

`npm install` installs only the host's platform packages, so a Mac has no Windows koffi.
`scripts/before-pack.cjs` stages it for every Windows build into `build/win-natives` (`scripts/win-natives.cjs`):

- `@koromix/koffi-win32-x64`, at the exact version in `package-lock.json`.
- Taken from `node_modules` when it is there (a Windows checkout), otherwise fetched with `npm pack` and checked
  against the lockfile's sha512 integrity. A Mac build therefore downloads the tarball from the npm registry.
- It ships as `resources\node_modules\...`, outside `app.asar`; koffi finds its Windows build there.
- `scripts/after-pack.cjs` fails the build if the file is missing, so an installer without native calls cannot be
  produced by accident.

`serialport` and `usb` ship Windows prebuilds inside their packages (unpacked from the asar), and `node-api-dotnet`
carries its `win-x64` host.

## Signed path (needs secrets this repo does not hold)

Set `win.signAndEditExecutable: true` and give electron-builder a code-signing certificate (`CSC_LINK` and
`CSC_KEY_PASSWORD`, or Azure Trusted Signing via `win.azureSignOptions`). Signing the executable on a Mac needs
`osslsigncode` or a Windows signing service. With a signed, reputable publisher SmartScreen stops warning.
