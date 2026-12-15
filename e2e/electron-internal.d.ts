// getLastWebPreferences exists at runtime but is missing from Electron's published types.
// The smoke test reads it to prove the window's security preferences.
declare namespace Electron {
  interface WebContents {
    getLastWebPreferences(): WebPreferences | null;
  }
}
