// Seeded pseudo-random numbers for runs. One generator per run gives every random node its numbers, so a
// fixed RunOptions.seed repeats a run's random values exactly.

/** FNV-1a hash of a string, as an unsigned 32-bit seed. */
export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** mulberry32: a small, fast generator of numbers in [0, 1). */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The random source for one run: the seed when given, else a hash of the run id. */
export function runRandomSource(runId: string, seed?: number): () => number {
  return mulberry32(seed === undefined ? hashString(runId) : Math.trunc(seed));
}
