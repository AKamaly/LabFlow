# Installing and building LabFlow

## Install the release

[LabFlow 1.1.0](https://github.com/AKamaly/LabFlow/releases/latest) has a Mac `.dmg` for Apple Silicon and one for
Intel, a Windows x64 `.exe` installer, and a Linux x64 `.AppImage` and `.deb`. Every build is unsigned. Each
release also lists `SHA256SUMS.txt`, so you can check a download with `shasum -a 256 -c SHA256SUMS.txt` (Mac) or
`sha256sum -c SHA256SUMS.txt` (Linux).

Coming from 0.1.0? That version has no updater, so download 1.1.0 once by hand. After that, LabFlow offers new
versions itself (see [Updates](#updates)).

- **macOS (Apple Silicon or Intel):** open the `.dmg` and drag LabFlow to Applications. Then open LabFlow once and
  dismiss the warning, then go to System Settings > Privacy & Security and choose Open Anyway. Keep LabFlow in
  Applications and not on the disk image, so it can update itself.
- **Windows:** SmartScreen may warn; choose More info, then Run anyway. The Windows build has not been tested on
  Windows yet by the maintainers. See [WINDOWS.md](WINDOWS.md).
- **Linux (x64):**
  - AppImage: `chmod +x LabFlow-1.1.0-*.AppImage`, then run the file. It updates itself in place.
  - deb: `sudo apt install ./LabFlow-1.1.0-*.deb` (or `sudo dpkg -i`). The exact file names are on the release
    page. A deb install does not update itself. Check for Updates opens the download page.
  - Neither Linux build has been tested on a real Linux computer by the maintainers.

## Updates

LabFlow reads the releases of `AKamaly/LabFlow` on GitHub. It offers a version only when it is newer than the one you
run, is not a draft, and carries the update file for your platform. A pre-release version is offered only to a copy
that already runs a pre-release. Every download must come from a `github.com/AKamaly/LabFlow/releases/download/`
address and must match the checksum in the release feed.

- **When it checks.** About a minute after start, then at most once every 24 hours. Turn that off in Settings >
  Updates. Check for Updates (LabFlow menu on the Mac, Help menu on Windows and Linux) checks right away and tells
  you if you are up to date, if the check failed, or if updates are off.
- **What you see.** A notice says "LabFlow X is available" with Download and Later. A progress bar shows the
  download, then Restart to Update. Later hides that version for automatic checks until you restart LabFlow.
  Nothing installs until you choose Restart to Update, and LabFlow's usual Save prompts still apply.
- **Windows.** The installer is downloaded and run as an update when LabFlow restarts. There is no code-signature
  check, because the installer is unsigned. The checksum is checked.
- **macOS.** LabFlow downloads the zip for your chip, checks its checksum and bundle identifier, removes the
  quarantine flag and verifies the app's signature. When LabFlow quits, a small helper script swaps the new app in
  for the old one, restores the old one if that fails, and relaunches. It logs to `update.log` in the log folder
  (Help > Show Log Folder). If LabFlow is running from the disk image, from a translocated location, or from a
  folder you cannot write to, the button becomes Open Download Page. Move LabFlow to Applications first.
- **Linux.** An AppImage updates itself. A deb and any other kind of install open the download page.
- **When it is off.** Copies run from source, test builds, and apps made with Build Application never check.

## Build from source on a Mac

Requirements: macOS 14 or later (Apple Silicon is the tested target), Node.js 24 (`.nvmrc`), Git.

```
npm ci
npm run build
npx electron .                          # run from source
npm run typecheck && npm test           # checks
```

## Package the Mac app

```
npm run build
npx electron-builder --config electron-builder.config.cjs --mac --arm64 --dir   # dist/mac-arm64/LabFlow.app
node scripts/make-dmg.mjs arm64        # dist/LabFlow-1.1.0-arm64.dmg (hdiutil)
npx playwright test e2e/packaged.spec.ts
```

`npm run dist:mac` runs the same steps and also writes `dist/LabFlow-1.1.0-arm64-mac.zip`.

Notes:
- When Electron 44.5.1 for darwin-arm64 is already in `~/Library/Caches/electron`, `scripts/electron-cache.cjs`
  points electron-builder at it and nothing is downloaded. Native modules are not rebuilt: koffi, usb, serialport
  and node-api-dotnet ship N-API prebuilds, and they are unpacked from app.asar.
- `scripts/make-dmg.mjs` makes the dmg with hdiutil because electron-builder's dmg target needs its dmgbuild
  toolset, a download. Where that is available (or in CI), `npx electron-builder --config electron-builder.config.cjs --mac`
  writes the arm64 and x64 dmgs and zips directly.
- The x64 build needs the darwin-x64 Electron zip. On an Intel Mac, run `npm run build`, then
  `npx electron-builder --config electron-builder.config.cjs --mac --x64 --publish never`.

## Package for Linux

On a Linux x64 computer, `npm run dist:linux` writes the AppImage and the deb to `dist/`. Windows is
`npm run dist:win` on Windows. The release workflow (`.github/workflows/release.yml`) builds all four targets
(Apple Silicon Mac, Intel Mac, Windows and Linux) when a `v*` tag is pushed, merges the two Mac update files, and
attaches everything plus `SHA256SUMS.txt` to a draft release. Cut a release from a real checkout, because a build
from a linked worktree may miss packages.

## Install a build on a Mac

1. Open `LabFlow-1.1.0-arm64.dmg` and drag LabFlow to Applications.
2. Builds are ad-hoc signed and not notarized. On the Mac that built it, LabFlow opens normally. On any other Mac,
   open LabFlow once and dismiss the warning, then go to System Settings > Privacy & Security and choose Open Anyway.
3. On first launch LabFlow copies its examples to `~/Documents/LabFlow/Examples` and opens
   `add-two-numbers.lfp`. Press Run: Sum shows 5.000. This happens once; the originals stay inside the app at
   `LabFlow.app/Contents/Resources/examples`.
4. macOS asks for permission the first time a program uses the camera (image grab) or the local network
   (instrument discovery, LXI, VXI-11, HiSLIP). Allow it for those features to work.

## The TestFlow Agent

The TestFlow Agent is TestFlow's hosted product. It is not in this repository. The TestFlow Agent button in the
toolbar opens it in your browser.

## The signed and notarized path

There are no signing secrets in this repository. To ship a build other Macs open without the Open Anyway step:

1. An Apple Developer ID Application certificate in the build Mac's keychain (or `CSC_LINK` and
   `CSC_KEY_PASSWORD` in CI).
2. In `electron-builder.config.cjs`, `mac`: remove `identity: '-'` (or set the certificate's name), set
   `hardenedRuntime: true`, and keep `entitlements` (`build/entitlements.mac.plist` already allows JIT, unsigned
   executable memory, user-installed libraries for native calls, camera, USB, serial and network).
3. Notarize: set `notarize: true` and provide `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`
   (or `APPLE_API_KEY`, `APPLE_API_KEY_ID`, `APPLE_API_ISSUER`) in the environment.
4. Check with `spctl -a -vv /Applications/LabFlow.app` (expect "source=Notarized Developer ID").

## Windows

See [WINDOWS.md](WINDOWS.md). The installer builds on a Mac; it has not been run on Windows yet.
