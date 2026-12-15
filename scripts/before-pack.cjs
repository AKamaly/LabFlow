// electron-builder beforePack hook: a Windows build stages its native packages first (scripts/win-natives.cjs),
// so win.extraResources finds build/win-natives/node_modules. Other platforms need nothing here.
const { stageWinNatives } = require('./win-natives.cjs');

// builder-util's Arch enum: ia32 0, x64 1, armv7l 2, arm64 3, universal 4.
const X64 = 1;

exports.default = async function beforePack(context) {
  if (context.electronPlatformName !== 'win32') return;
  if (context.arch !== X64) throw new Error('LabFlow builds for Windows x64 only (the staged native packages are win32-x64).');
  stageWinNatives();
};
