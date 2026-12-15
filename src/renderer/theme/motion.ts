// The system's reduced-motion setting. Animated view changes (zoom, fit, centring on a node) take no time
// and the Highlight Flow dot stands still when the user asked for less motion. CSS follows the same media query in
// tokens.css.
import { useEffect, useState } from 'react';

const QUERY = '(prefers-reduced-motion: reduce)';

interface MediaWindow { matchMedia?(q: string): { matches: boolean; addEventListener?(t: 'change', l: () => void): void; removeEventListener?(t: 'change', l: () => void): void } }

/** True when the system asks for reduced motion. */
export function prefersReducedMotion(win: MediaWindow | undefined = typeof window === 'undefined' ? undefined : window): boolean {
  return !!win?.matchMedia?.(QUERY).matches;
}

/** An animation length: `ms`, or 0 with reduced motion. */
export function motionMs(ms: number, win?: MediaWindow): number {
  return prefersReducedMotion(win ?? (typeof window === 'undefined' ? undefined : window)) ? 0 : ms;
}

/** The reduced-motion setting, following changes while the app runs. */
export function useReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() => prefersReducedMotion());
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia(QUERY);
    const on = () => setReduced(mq.matches);
    mq.addEventListener?.('change', on);
    return () => mq.removeEventListener?.('change', on);
  }, []);
  return reduced;
}
