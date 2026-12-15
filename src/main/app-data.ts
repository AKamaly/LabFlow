// Where LabFlow keeps its own files: ~/Library/Application Support/LabFlow on the Mac,
// %APPDATA%\LabFlow on Windows (the roaming profile, as Electron's userData), ~/.config/LabFlow elsewhere.
import { homedir } from 'node:os';
import path from 'node:path';

export function appDataDir(o: { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; home?: string } = {}): string {
  const platform = o.platform ?? process.platform;
  const home = o.home ?? homedir();
  if (platform === 'win32') {
    const appData = (o.env ?? process.env).APPDATA?.trim();
    return path.win32.join(appData || path.win32.join(home, 'AppData', 'Roaming'), 'LabFlow');
  }
  if (platform === 'darwin') return path.posix.join(home, 'Library', 'Application Support', 'LabFlow');
  const config = (o.env ?? process.env).XDG_CONFIG_HOME?.trim();
  return path.posix.join(config || path.posix.join(home, '.config'), 'LabFlow');
}
