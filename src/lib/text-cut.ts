/**
 * Shorten text for the verdict without cutting a word in half: whole sentences when they fill at least half the
 * room, else whole words and "…". (The same rule as the "What breaks next" engine's summaries.)
 */
export function cutText(s: string, max: number): string {
  if (s.length <= max) return s;
  const room = s.slice(0, max);
  // The last sentence end that fits: ". ", "! " or "? " (or one right at the limit).
  const ends = [...`${room} `.matchAll(/[.!?](?=\s)/g)].map((m) => m.index! + 1).filter((i) => i <= max);
  const sentence = ends.length ? ends[ends.length - 1] : 0;
  if (sentence >= max / 2) return room.slice(0, sentence);
  const words = room.slice(0, max - 1);
  const space = words.lastIndexOf(" ");
  return `${(space >= max / 2 ? words.slice(0, space) : words).replace(/[\s,;:(-]+$/, "")}…`;
}
