// electron-builder configuration for LabFlow.
//
//   npm run build
//   npx electron-builder --config electron-builder.config.cjs --mac --arm64 --dir   (the .app only)
//   npm run dist:mac                                                                 (the .app, zip and .dmg)
//   npx electron-builder --config electron-builder.config.cjs --win --x64            (NSIS installer; see docs/WINDOWS.md)
//   npm run dist:linux                                                               (AppImage and deb, x64)
//   LF_TEST_BUILD=1 npx electron-builder --config electron-builder.config.cjs --win --x64 --dir   (dist/win-unpacked, CI)
//
// Builds are unsigned (ad-hoc on the Mac). They are released on GitHub (AKamaly/LabFlow) by
// .github/workflows/release.yml, which builds with `--publish never` and attaches the files itself. The publish
// block below is what makes electron-builder write the update feeds (latest.yml, latest-mac.yml, latest-linux.yml),
// the blockmaps, and resources/app-update.yml, which LabFlow's updater reads (src/main/updater).
// docs/INSTALL.md has the signed path.
const { cachedElectronZip } = require('./scripts/electron-cache.cjs');

/** Native modules (a `.node` file or an executable) cannot load from inside app.asar, so they are unpacked. */
const ASAR_UNPACK = [
  // Instrument I/O.
  '**/node_modules/serialport/**',
  '**/node_modules/@serialport/**',
  '**/node_modules/usb/**',
  // Native and .NET calls, DAQ packs: the native host loads these by path.
  '**/node_modules/koffi/**',
  '**/node_modules/@koromix/**',
  '**/node_modules/node-api-dotnet/**',
];

/**
 * Electron fuses for the packaged app.
 * - runAsNode stays ON: the engine runs in a utilityProcess, which cannot start another utilityProcess, so the native
 *   host (src/engine/native/client.ts: native.call, .NET, DAQ packs) is forked from it as Electron's own binary with
 *   ELECTRON_RUN_AS_NODE=1. Turning the fuse off breaks every native call. The cost: anyone who can run the binary can
 *   run it as plain Node, and under the app's code signature (relevant to Keychain items once the app is signed).
 * - NODE_OPTIONS and --inspect are OFF, so the environment or a launcher cannot inject code into the signed app.
 *   LF_TEST_BUILD=1 keeps --inspect on for a packaged build that Playwright drives (it launches with --inspect=0).
 * - Only app.asar loads, and its embedded integrity hash is checked (macOS, Windows).
 * - Cookie encryption ON.
 * - grantFileProtocolExtraPrivileges stays ON: the renderer is loaded with loadFile (file://) as ES modules.
 */
/** LF_TEST_BUILD=1: a package for Playwright (keeps --inspect, updater off). */
function lfTestBuild(env) {
  return env.LF_TEST_BUILD === '1';
}

function electronFuses(env) {
  return {
    runAsNode: true,
    enableCookieEncryption: true,
    enableNodeOptionsEnvironmentVariable: false,
    enableNodeCliInspectArguments: lfTestBuild(env),
    enableEmbeddedAsarIntegrityValidation: true,
    onlyLoadAppFromAsar: true,
    grantFileProtocolExtraPrivileges: true,
  };
}

/** @type {import('electron-builder').Configuration} */
const config = {
  appId: 'com.testflowinc.labflow',
  productName: 'LabFlow',
  copyright: '© 2026 TestFlow Technologies Inc.',
  directories: { output: 'dist', buildResources: 'build' },
  // Only the built app goes in app.asar. The production dependencies are added by electron-builder.
  files: ['out/**', 'package.json', '!**/*.map'],
  asar: true,
  asarUnpack: ASAR_UNPACK,
  extraResources: [
    { from: 'examples', to: 'examples' },
    // File > New from Template reads <resources>/templates (builtInTemplatesDir).
    { from: 'templates', to: 'templates' },
    { from: 'docs/help', to: 'docs/help' },
    { from: 'docs/node-reference.md', to: 'docs/node-reference.md' },
    // Help > Third-Party Notices (src/main/updater/index.ts noticesPath) and the project's own licence.
    { from: 'THIRD-PARTY-NOTICES.md', to: 'THIRD-PARTY-NOTICES.md' },
    { from: 'LICENSE', to: 'LICENSE' },
  ],
  // Every native dependency ships N-API prebuilds, so nothing is rebuilt against Electron's headers.
  npmRebuild: false,
  nodeGypRebuild: false,
  buildDependenciesFromSource: false,
  // Use the cached Electron zip when there is one (no download); otherwise electron-builder's default.
  electronDist: (opts) => cachedElectronZip(opts.platformName, opts.arch),
  // Windows: stages koffi's win32 build at the lockfile's version (scripts/win-natives.cjs).
  beforePack: './scripts/before-pack.cjs',
  afterPack: './scripts/after-pack.cjs',
  // Electron fuses, flipped in the binary at package time (@electron/fuses through electron-builder).
  electronFuses: electronFuses(process.env),
  // GitHub Releases of AKamaly/LabFlow. The release workflow creates a draft and the maintainer
  // publishes it (as latest or as a pre-release; LabFlow's updater reads the releases list and offers either).
  // Every version writes the "latest" feed files, a pre-release version too, so one feed name serves all.
  publish: { provider: 'github', owner: 'AKamaly', repo: 'LabFlow', releaseType: 'draft' },
  detectUpdateChannel: false,
  generateUpdatesFilesForAllChannels: false,
  // A test build (LF_TEST_BUILD=1) is marked in its package.json, so its updater stays off (src/main/updater).
  ...(lfTestBuild(process.env) ? { extraMetadata: { lfTestBuild: true } } : {}),

  mac: {
    // No arch here: the --arm64 or --x64 flag picks it. Each release job builds one Mac, so a fixed arch list made
    // both jobs build both, and the two arm64 zips collided.
    target: ['dmg', 'zip'],
    category: 'public.app-category.developer-tools',
    icon: 'build/icon.icns',
    // Ad-hoc signature ("Signature=adhoc"): runs on this Mac; other Macs need the quarantine flag cleared.
    identity: '-',
    hardenedRuntime: false,
    entitlements: 'build/entitlements.mac.plist',
    entitlementsInherit: 'build/entitlements.mac.plist',
    notarize: false,
    minimumSystemVersion: '14.0',
    extendInfo: {
      NSCameraUsageDescription: 'LabFlow uses the camera when a program grabs an image.',
      NSLocalNetworkUsageDescription: 'LabFlow finds and talks to instruments on your local network.',
      NSBonjourServices: ['_lxi._tcp', '_scpi-raw._tcp', '_hislip._tcp', '_vxi-11._tcp'],
      NSHumanReadableCopyright: '© 2026 TestFlow Technologies Inc.',
      LSApplicationCategoryType: 'public.app-category.developer-tools',
    },
    fileAssociations: [
      { ext: 'lfp', name: 'LabFlow Program', role: 'Editor', rank: 'Owner' },
      { ext: 'lfproj', name: 'LabFlow Project', role: 'Editor', rank: 'Owner' },
    ],
  },
  // Default names, kept stable (the update feed and the docs name them): LabFlow-<version>-arm64-mac.zip and
  // LabFlow-<version>-mac.zip (x64) for updates, LabFlow-<version>-arm64.dmg and LabFlow-<version>.dmg (x64) to install.
  dmg: {
    sign: false,
    contents: [
      { x: 130, y: 220 },
      { x: 410, y: 220, type: 'link', path: '/Applications' },
    ],
  },

  // Windows x64, NSIS, unsigned.
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    // A prebuilt .ico (sips, 256 px), so electron-builder does not fetch its icon converter.
    icon: 'build/icon.ico',
    // koffi's platform packages never go in app.asar on Windows: the Mac ones are no use there, and the Windows one
    // is staged at the lockfile's version (beforePack, scripts/win-natives.cjs) and ships beside app.asar as
    // resources\node_modules, so a Windows build made on a Mac carries it too.
    files: ['!**/node_modules/@koromix/koffi-*/**'],
    extraResources: [{ from: 'build/win-natives/node_modules', to: 'node_modules' }],
    // Double-clicking a program or project opens it (main reads the path from argv, src/main/open-files.ts).
    fileAssociations: [
      { ext: 'lfp', name: 'LabFlow Program', description: 'LabFlow Program', role: 'Editor' },
      { ext: 'lfproj', name: 'LabFlow Project', description: 'LabFlow Project', role: 'Editor' },
    ],
    signAndEditExecutable: false,
    // No publisherName in app-update.yml, so electron-updater does not check the (absent) Authenticode
    // signature of a downloaded installer; the sha512 in latest.yml is still checked.
    verifyUpdateCodeSignature: false,
    executableName: 'LabFlow',
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    artifactName: '${productName}-Setup-${version}-${arch}.${ext}',
    shortcutName: 'LabFlow',
    uninstallDisplayName: 'LabFlow',
    deleteAppDataOnUninstall: false,
  },

  // Linux x64: AppImage (updates itself) and deb (updates through the release page).
  linux: {
    target: [
      { target: 'AppImage', arch: ['x64'] },
      { target: 'deb', arch: ['x64'] },
    ],
    icon: 'build/icon.png',
    category: 'Development',
    executableName: 'labflow',
    synopsis: 'Graphical dataflow programming for test and measurement',
    // deb needs a maintainer; package.json's author has no email, so the company name alone is given.
    maintainer: 'TestFlow Technologies Inc.',
    vendor: 'TestFlow Technologies Inc.',
  },
  appImage: { artifactName: '${productName}-${version}-${arch}.${ext}' },
  deb: { artifactName: '${productName}-${version}-${arch}.${ext}' },
};

module.exports = config;
