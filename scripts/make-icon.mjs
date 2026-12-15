// Builds build/icon.png (1024 px) and build/icon.icns from build/icon.svg.
//
// Run with plain Node: `node scripts/make-icon.mjs`.
// It relaunches itself inside Electron, renders the SVG offscreen and captures a
// 1024 px PNG, then (back in Node) makes the iconset with `sips` and the .icns
// with `iconutil`. macOS only.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const svgPath = join(root, 'build', 'icon.svg');
const pngPath = join(root, 'build', 'icon.png');
const iconset = join(root, 'build', 'icon.iconset');
const icnsPath = join(root, 'build', 'icon.icns');
const SIZE = 1024;

async function renderInElectron(app, BrowserWindow) {
  const svg = readFileSync(svgPath, 'utf8');
  const html = `<!doctype html><html><head><style>html,body{margin:0;padding:0;background:transparent;overflow:hidden}svg{display:block;width:${SIZE}px;height:${SIZE}px}</style></head><body>${svg}</body></html>`;
  const win = new BrowserWindow({
    width: SIZE,
    height: SIZE,
    useContentSize: true,
    show: false,
    transparent: true,
    frame: false,
    webPreferences: { offscreen: true, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  await new Promise((r) => setTimeout(r, 300));
  let image = await win.webContents.capturePage({ x: 0, y: 0, width: SIZE, height: SIZE });
  if (image.getSize().width !== SIZE) image = image.resize({ width: SIZE, height: SIZE, quality: 'best' });
  writeFileSync(pngPath, image.toPNG());
  app.quit();
}

function buildIcns() {
  const require = createRequire(import.meta.url);
  const electronBin = require('electron');
  const r = spawnSync(electronBin, [fileURLToPath(import.meta.url)], { stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`Electron render failed with status ${r.status}`);

  rmSync(iconset, { recursive: true, force: true });
  mkdirSync(iconset, { recursive: true });
  const entries = [
    [16, 'icon_16x16.png'], [32, 'icon_16x16@2x.png'],
    [32, 'icon_32x32.png'], [64, 'icon_32x32@2x.png'],
    [128, 'icon_128x128.png'], [256, 'icon_128x128@2x.png'],
    [256, 'icon_256x256.png'], [512, 'icon_256x256@2x.png'],
    [512, 'icon_512x512.png'], [1024, 'icon_512x512@2x.png'],
  ];
  for (const [px, name] of entries) {
    execFileSync('sips', ['-z', String(px), String(px), pngPath, '--out', join(iconset, name)], { stdio: 'ignore' });
  }
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', icnsPath]);
  rmSync(iconset, { recursive: true, force: true });
  console.log(`Wrote ${pngPath} and ${icnsPath}`);
}

if (process.versions.electron) {
  // No top-level await here: in an ESM Electron entry it would hold back the ready event.
  const { app, BrowserWindow } = createRequire(import.meta.url)('electron');
  app.dock?.hide();
  app.whenReady().then(() => renderInElectron(app, BrowserWindow)).catch((err) => {
    console.error(err);
    app.exit(1);
  });
} else {
  buildIcns();
}
