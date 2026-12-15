// Prepares a window opened with window.open for React: copies the opener's stylesheets (and keeps
// copying them, since the dev server adds styles as modules load), marks the body for the Classic tokens, and
// returns the element to render into.
import type { Surface } from '../../shared/classic';

const MIRROR = 'data-lf-mirror';

function copyStyles(from: Document, to: Document): void {
  for (const el of [...to.head.querySelectorAll(`[${MIRROR}]`)]) el.remove();
  for (const el of from.head.querySelectorAll('style, link[rel="stylesheet"]')) {
    let copy: HTMLElement;
    if (el.tagName === 'LINK') {
      const link = to.createElement('link');
      link.rel = 'stylesheet';
      link.href = (el as HTMLLinkElement).href;   // absolute, so it resolves from about:blank too
      copy = link;
    } else {
      copy = to.createElement('style');
      copy.textContent = el.textContent;
    }
    copy.setAttribute(MIRROR, '');
    to.head.appendChild(copy);
  }
}

/** Sets up `win` and returns its root element and a cleanup that stops the style mirroring. */
export function prepareChildWindow(win: Window, surface: Surface, opener: Document = document): { root: HTMLElement; dispose(): void } {
  const d = win.document;
  d.documentElement.lang = opener.documentElement.lang || 'en';
  d.documentElement.dir = opener.documentElement.dir || 'ltr'; // A Classic window reads the same direction
  if (!d.head.querySelector('meta[charset]')) {
    const meta = d.createElement('meta');
    meta.setAttribute('charset', 'utf-8');
    d.head.appendChild(meta);
  }
  copyStyles(opener, d);
  const observer = new MutationObserver(() => copyStyles(opener, d));
  observer.observe(opener.head, { childList: true, subtree: true, characterData: true });
  d.body.className = `lf-classic lf-classic-${surface}`;
  let root = d.getElementById('root');
  if (!root) {
    root = d.createElement('div');
    root.id = 'root';
    d.body.appendChild(root);
  }
  return { root, dispose: () => observer.disconnect() };
}
