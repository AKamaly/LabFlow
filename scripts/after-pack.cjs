// electron-builder afterPack hook: runs after the app folder is laid out and before it is signed.
// A custom electronDist zip is not cleaned by electron-builder, so Electron's own default_app.asar is removed here.
// A Windows build must carry koffi's win32 build (scripts/win-natives.cjs); one without them fails here.
const fs = require('node:fs');
const path = require('node:path');
const { requiredWinFiles } = require('./win-natives.cjs');

exports.default = async function afterPack(context) {
  const { appOutDir, electronPlatformName, packager } = context;
  const resources = electronPlatformName === 'darwin'
    ? path.join(appOutDir, `${packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
    : path.join(appOutDir, 'resources');
  fs.rmSync(path.join(resources, 'default_app.asar'), { force: true });
  if (electronPlatformName === 'win32') {
    const missing = requiredWinFiles(resources).filter((f) => !fs.existsSync(f));
    if (missing.length) throw new Error(`The Windows build is missing ${missing.join(', ')}. See scripts/win-natives.cjs.`);
  }
};
