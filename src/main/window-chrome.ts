// The main window's frame per platform. No Electron import, so it unit-tests anywhere.
//
// macOS: the title bar is hidden and the traffic lights sit inset over LabFlow's own title bar (header.lf-titlebar,
// which leaves 80 px for them at its left).
// Windows and Linux: 'hiddenInset' is a macOS style. Anywhere else any style but 'default' makes the window
// frameless, so it had no minimise, maximise or close buttons and no menu bar (every menu-only command was
// unreachable). There the window keeps the system frame: the system title bar with its buttons, the menu bar under
// it, then LabFlow's title bar (tabs, the TestFlow Agent button, Sign in and Sign up) with nothing over it.

export interface WindowChrome {
  titleBarStyle?: 'hiddenInset';
}

export function windowChrome(platform: NodeJS.Platform): WindowChrome {
  return platform === 'darwin' ? { titleBarStyle: 'hiddenInset' } : {};
}

/**
 * CSS main adds to the page where there are no traffic lights: the title bar's 80 px left gap closes up, and it no
 * longer drags the window (the system title bar above it does). null on macOS.
 * The selector is more specific than shell.css's `.lf-titlebar`: at equal specificity the page's own 80 px won over
 * the stylesheet added with insertCSS (seen on the Windows CI runner), so order must not decide it.
 */
export function titlebarCss(platform: NodeJS.Platform): string | null {
  return platform === 'darwin' ? null : ':root .lf-titlebar { padding-left: 8px; -webkit-app-region: no-drag; }';
}
