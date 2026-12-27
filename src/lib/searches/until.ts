/** Times on a page that stays open (Dec 26, 2026): how long a "best" lasts, and "12 min ago" said again later. Pure. */

export function agoWords(iso: string, now: Date): string {
  const min = Math.max(0, Math.floor((now.getTime() - Date.parse(iso)) / 60_000));
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h} hour${h === 1 ? "" : "s"} ago`;
  return `${Math.floor(h / 24)} days ago`;
}

/**
 * The last moment (to the minute, rounded down) something true now stays true if nothing new is read. Asked of the
 * decision itself, so every time limit it has (the offer, the history, the deep check) is in the answer and none is
 * copied here. Evidence only gets older, so what has stopped holding doesn't hold again. Never more than `hours`.
 */
export function holdsUntil(now: Date, holds: (at: Date) => boolean, hours: number): string {
  let yes = now.getTime();
  let no = yes + hours * 3_600_000;
  if (holds(new Date(no))) return new Date(no).toISOString();
  while (no - yes > 60_000) {
    const mid = Math.floor((yes + no) / 2);
    if (holds(new Date(mid))) yes = mid;
    else no = mid;
  }
  return new Date(yes).toISOString();
}
