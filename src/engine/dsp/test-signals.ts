// Deterministic test signals for the DSP tests.
export function tone(n: number, fs: number, parts: { f: number; a: number; phase?: number }[], dc = 0): number[] {
  return Array.from({ length: n }, (_, i) => dc + parts.reduce((s, p) => s + p.a * Math.sin(2 * Math.PI * p.f * (i / fs) + (p.phase ?? 0)), 0));
}

/** Seeded Gaussian noise (mulberry32 + Box-Muller). */
export function gaussian(n: number, sigma: number, seed = 1): number[] {
  let s = seed >>> 0;
  const rand = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const out: number[] = [];
  while (out.length < n) {
    const u = Math.max(rand(), 1e-300);
    const v = rand();
    const r = Math.sqrt(-2 * Math.log(u));
    out.push(sigma * r * Math.cos(2 * Math.PI * v), sigma * r * Math.sin(2 * Math.PI * v));
  }
  return out.slice(0, n);
}
