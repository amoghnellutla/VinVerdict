/**
 * What an alert says about its car now (Phase 4, 2026-12-31). The alert itself never changes; this is the car's state today, from
 * the board's own decision and the PC's record of what's being done about it (lib/searches/recover): one status, one reason,
 * what was looked at last and what comes next. It never says a check is coming when the PC's newest list has none, never calls a
 * car recovered that wasn't held after the alert, and never says more about a title than what's on record. Pure.
 */
import { usd } from "@/lib/format";
import type { Grouped } from "@/lib/searches/best";
import { GROUP_NAME } from "@/lib/searches/look";
import type { Group, Section } from "@/lib/searches/place";
import { lacksOf, words, type RecoverRow } from "@/lib/searches/recover";
import { titleOpen } from "@/lib/searches/review";

export type AlertState = {
  /** Which of the page's filters it's under. */
  filter: "rechecking" | "recovered" | null;
  tag: string;
  tone: "good" | "warn" | "bad" | "plain";
  /** The one reason, in a sentence or two. */
  line: string;
  /** The newest look at its page or its deep check (ISO). */
  last: string | null;
  /** What happens next by itself; null when nothing is in line. */
  next: string | null;
  /** The site that refused its page can be asked again from then (ISO). */
  retry: string | null;
  /** Held since (ISO), when that began after the alert. */
  since: string | null;
  /** Back on the board since (ISO). */
  back: string | null;
  checks: { label: string; text: string; ok: boolean }[];
  /** Only the seller or a report can settle it now: the message for the seller is worth sending. */
  ask: boolean;
};

const sentence = (s: string) => `${s.replace(/[.\s]+$/, "")}.`;
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * `why`: why the alert was taken back or held, as the page works it out. `x`: the board's row for its listing, `section` its
 * place there. `row`: the PC's record for that same listing. `was`: the price the alert gave. `made`: when it was written.
 */
export function alertState(o: { why: string | null; x: Pick<Grouped, "r" | "decision"> | null; section: Section | null; /** The small group it's shown in under "Have a look" (lib/searches/place `Place.group`). */ group?: Group | null; row: RecoverRow | null; was: number | null; made: string; now: Date }): AlertState | null {
  const { why, x, section, row, was, now } = o;
  const later = (t: string | undefined) => (t && Date.parse(t) > Date.parse(o.made) ? t : null);
  // A car held before this alert and good since has nothing to recover from here: the alert is its good news.
  const back = later(row?.since) && later(row?.back);
  if (!why && !back) return null;
  const d = x?.decision ?? null;
  const retry = row?.retry && Date.parse(row.retry) > now.getTime() ? row.retry : null;
  const base = { last: row?.last ?? null, retry: null, since: later(row?.since), back: null, next: null, ask: false, filter: null, checks: (d?.checks ?? []).filter((c) => c.status !== "na").map((c) => ({ label: c.label, text: c.text, ok: c.status === "ok" })) };
  const moved = x && was != null && x.r.price !== was ? ` Asking ${usd(x.r.price)} now.` : "";
  const say = (tag: string, tone: AlertState["tone"], line: string, more: Partial<AlertState> = {}): AlertState => ({ ...base, tag, tone, line: `${sentence(line)}${moved}`, ...more });
  if (!x || !d) return say("Not in your searches now", "plain", why ?? "Your searches don't hold this car any more");
  const lacks = lacksOf(d);

  if (section === "best" || section === "look") {
    const where = section === "best" ? "On Best so far" : "In Have a look";
    const tone = section === "best" ? "good" : "plain";
    if (!back) return say(where, tone, why!);
    // Only what the board has now counts as settled.
    const settled = row!.lacks.filter((l) => !lacks.includes(l));
    const open = lacks.length ? ` Still open: ${words(lacks)}` : "";
    return say(where, tone, `${settled.length ? `It was held for want of ${words(settled)}: settled now` : "It was held, and is back on your board"}.${open}`, { filter: "recovered", back });
  }
  if (d.code === "gone") return say("No longer listed", "plain", d.reason);
  if (d.outcome === "unavailable") return say("Not seen lately", "plain", d.reason);
  if (d.code === "passed") return say("You passed on it", "plain", d.reason);
  if (d.code === "overpriced") return say("Asks too much now", "plain", d.reason);
  if (d.outcome === "excluded") return say("Ruled out", "bad", d.reason);

  // Two sellers' disagreement, an odometer in doubt, a branded copy...: someone has to explain it, no check settles it.
  const title = d.code === "title-risk";
  if (d.outcome === "review" && !(title && titleOpen(x.r))) return say("Needs review", "warn", d.reason);
  const missing = !title && lacks.length ? `Still missing ${words(lacks)}` : d.reason;
  if (row && !row.back && (row.state === "queued" || row.state === "running")) {
    return say(title ? "Checking title" : "Checking", "warn", missing, { filter: "rechecking", next: row.state === "running" ? "A check of it is running" : "In line for another check when your PC next runs" });
  }
  if (retry) return say("Page not readable", "warn", `${missing}. Its page couldn't be read last time: the site refused it or didn't answer`, { retry, ask: true });
  // On the PC's list with nothing in line: its own words for what stands in the way.
  if (row && !row.back && row.state === "blocked") return say("Waiting for evidence", "warn", row.why === d.reason ? missing : `${missing}. ${upper(row.why)}`, { ask: title || lacks.length > 0 });
  return say(title ? "Title in question" : o.group ? GROUP_NAME[o.group] : "Not on Best so far now", "warn", missing, { ask: title || lacks.length > 0 });
}

/**
 * The record for a listing, by its own address or the same seller's ad elsewhere; never by VIN, which another seller can share.
 * `newest`: the newest run's records. `older`: earlier runs', newest first: they still say when it was first held, but what was in
 * line then says nothing about now.
 */
export function recordFor(newest: RecoverRow[], keys: string[], older: RecoverRow[] = []): RecoverRow | null {
  const mine = (x: RecoverRow) => keys.includes(x.key);
  const then = older.find(mine);
  return newest.find(mine) ?? (then ? { ...then, state: "done", retry: undefined } : null);
}
