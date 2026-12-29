/**
 * Answers worked out from the same input once, not on every look: one request reviews the same listings several times, and
 * the nationwide search holds up to 6,000 (lib/profile/intake). Only for pure work whose key holds everything it reads.
 * The oldest go first. Pure.
 */
export const KEEP = 8_000;
export function remember<T>(work: () => T, key: string, known: Map<string, T>): T {
  if (known.has(key)) return known.get(key)!;
  const answer = work();
  if (known.size >= KEEP) known.delete(known.keys().next().value!);
  known.set(key, answer);
  return answer;
}
