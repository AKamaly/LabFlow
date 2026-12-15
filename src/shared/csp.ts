// The renderer's Content Security Policy (Global Constraints), set as a meta tag by electron.vite.config.ts.
//
// `lfpack:` is NOT in script-src. Pack control components are listed with a componentUrl, but the
// renderer never imports one (pack controls draw through the built-in composite renderer), so allowing lfpack: scripts
// would only let a pack folder, which is user-installed and unsigned, run code inside the privileged renderer next to
// window.lf. If pack components ever load as scripts, they belong in a sandboxed frame, not in script-src here.
// lfpack: stays in img-src and style-src, which cannot run code. base-uri, object-src and form-action are closed.
// (frame-ancestors is ignored in a meta tag; the windows deny navigation and new windows in main.)
export const PROD_CSP = [
  "default-src 'self'",
  "img-src 'self' data: lfpack:",
  "style-src 'self' lfpack:",
  "script-src 'self'",
  "connect-src 'none'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ');

/** Dev only: inline dev scripts by hash, inline styles, and the dev server's websocket for hot reload. */
export function devCsp(scriptHashes: string[]): string {
  return PROD_CSP
    .replace("style-src 'self'", "style-src 'self' 'unsafe-inline'")
    .replace("script-src 'self'", ["script-src 'self'", ...scriptHashes].join(' '))
    .replace("connect-src 'none'", "connect-src 'self' ws://localhost:* ws://127.0.0.1:*");
}
