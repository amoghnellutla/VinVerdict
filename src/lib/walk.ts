/**
 * The walk-around (At the car): this car's checklist (lib/inspection: its model's known issues, what owners of its
 * model year report to NHTSA, and the checks for every used car), each item marked OK or Problem by the buyer at the
 * car, with a note and a photo kept on the phone (lib/walk-photos). A problem becomes a finding in the verdict;
 * nothing marked OK ever clears a record (it's the buyer's own look, not a mechanic's).
 */
import type { RuleHit } from "@/lib/scam/rules";
import type { Checklist } from "@/lib/inspection";

export type WalkGroup = "known" | "breaks" | "complaints" | "general";
export type WalkItem = { id: string; title: string; check: string; group: WalkGroup };
/** OK, a problem, couldn't check it there (no lift, rain, the seller wouldn't), or it doesn't apply to this car. */
export type WalkState = "ok" | "problem" | "unsure" | "na";
const STATES: readonly WalkState[] = ["ok", "problem", "unsure", "na"];
export type WalkMark = { state: WalkState; note: string; photo: boolean };
export type WalkMarks = Record<string, WalkMark>;

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

/** The items, in the order to do them: the model's known issues, the parts owners report, then every used car's. */
export function walkItems(c: Checklist): WalkItem[] {
  const out: WalkItem[] = [];
  const add = (group: WalkGroup, id: string, title: string, check: string) => {
    if (out.some((x) => x.id === id || x.title.toLowerCase() === title.toLowerCase())) return;
    out.push({ id, title, check, group });
  };
  for (const k of c.known) add("known", `known-${slug(k.title)}`, k.title, k.check);
  for (const b of c.breaks?.items ?? []) add("breaks", `breaks-${slug(b.key)}`, b.detail ? `${b.part} (${b.detail})` : b.part, b.check);
  for (const f of c.fromComplaints) add("complaints", `area-${slug(f.title)}`, f.title, f.check);
  // "VIN match" has its own place above the walk-around.
  for (const g of c.general) if (g.title !== "VIN match") add("general", `general-${slug(g.title)}`, g.title, g.check);
  return out;
}

/**
 * The walk-around's counts. "Couldn't check" and "Doesn't apply" are never a pass: `checked` is only what was looked at
 * (OK or a problem), `marked` adds "couldn't check", and "doesn't apply" leaves the list (`live`).
 */
export function walkCounts(items: WalkItem[], marks: WalkMarks): { live: number; marked: number; checked: number; ok: number; problems: number; unsure: number; na: number } {
  const st = (s: WalkState) => items.filter((i) => marks[i.id]?.state === s).length;
  const [ok, problems, unsure, na] = [st("ok"), st("problem"), st("unsure"), st("na")];
  return { live: items.length - na, marked: ok + problems + unsure, checked: ok + problems, ok, problems, unsure, na };
}

/** A problem the buyer marked is a finding to settle; all marked and none a problem is a note. */
export function walkHits(items: WalkItem[], marks: WalkMarks): RuleHit[] {
  const hits: RuleHit[] = [];
  for (const i of items) {
    const m = marks[i.id];
    if (m?.state !== "problem") continue;
    hits.push({
      id: `proof-walk-${i.id}`,
      action: "flag",
      title: `You marked a problem: ${i.title}`,
      reason: `${m.note.trim() ? `Your note: "${m.note.trim()}". ` : ""}What to check: ${i.check} Get it looked at or quoted before you agree a price (take the repair off the price), or walk away.`,
    });
  }
  // "Doesn't apply" leaves the list; "couldn't check" is done but never counted as OK.
  const n = walkCounts(items, marks);
  const unsure = items.filter((i) => marks[i.id]?.state === "unsure");
  if (n.live && n.marked === n.live && !hits.length) {
    hits.push(unsure.length
      ? {
          id: "proof-walk-done",
          action: "info",
          title: n.ok
            ? `Walk-around done: ${n.ok} of ${n.live} checks looked OK to you, ${unsure.length} you couldn't check`
            : `Walk-around: none of the ${n.live} checks could be done there`,
          reason: `Couldn't check: ${unsure.map((i) => i.title).join("; ")}. Ask the mechanic to look at ${unsure.length === 1 ? "it" : "those"} in the pre-purchase inspection.`,
        }
      : {
          id: "proof-walk-done",
          action: "info",
          title: `Walk-around done: all ${n.live} checks looked OK to you`,
          reason: "Your own look, not a mechanic's: a pre-purchase inspection still finds what a walk-around can't.",
        });
  }
  return hits;
}

/** Saved marks (localStorage), checked: known items only, short notes. */
export function checkMarks(v: unknown): WalkMarks {
  const out: WalkMarks = {};
  if (!v || typeof v !== "object") return out;
  for (const [id, m] of Object.entries(v as Record<string, unknown>).slice(0, 60)) {
    if (!/^[a-z]+-[a-z0-9-]{1,40}$/.test(id) || !m || typeof m !== "object") continue;
    const x = m as Record<string, unknown>;
    if (!STATES.includes(x.state as WalkState)) continue;
    out[id] = { state: x.state as WalkState, note: typeof x.note === "string" ? x.note.slice(0, 200) : "", photo: x.photo === true };
  }
  return out;
}

const KEEP_MS = 7 * 86_400_000;

export function loadWalk(key: string, now = Date.now()): WalkMarks {
  try {
    const raw = globalThis.localStorage?.getItem(`${key}:walk`);
    if (!raw) return {};
    const v = JSON.parse(raw) as { at?: unknown; marks?: unknown };
    if (typeof v.at !== "number" || now - v.at > KEEP_MS) return {};
    return checkMarks(v.marks);
  } catch {
    return {};
  }
}

/** The car's name and checklist kept with the marks, so the offline page (app/offline) can show them without the check. */
export type WalkMeta = { name: string; items: WalkItem[] };

export function saveWalk(key: string, marks: WalkMarks, meta?: WalkMeta | null, now = Date.now()): void {
  try {
    if (!Object.keys(marks).length) globalThis.localStorage?.removeItem(`${key}:walk`);
    else globalThis.localStorage?.setItem(`${key}:walk`, JSON.stringify({ at: now, marks, ...(meta ? { name: meta.name.slice(0, 80), items: meta.items.slice(0, 40) } : {}) }));
  } catch {
    // Storage blocked: the marks just aren't kept.
  }
}

const GROUPS: WalkGroup[] = ["known", "breaks", "complaints", "general"];

/** A kept checklist, checked item by item (it's shown again on the offline page). */
export function checkItems(v: unknown): WalkItem[] {
  if (!Array.isArray(v)) return [];
  const out: WalkItem[] = [];
  for (const x of v.slice(0, 40)) {
    if (!x || typeof x !== "object") continue;
    const i = x as Record<string, unknown>;
    if (typeof i.id !== "string" || !/^[a-z]+-[a-z0-9-]{1,40}$/.test(i.id) || typeof i.title !== "string" || typeof i.check !== "string") continue;
    if (!GROUPS.includes(i.group as WalkGroup)) continue;
    out.push({ id: i.id, title: i.title.slice(0, 120), check: i.check.slice(0, 600), group: i.group as WalkGroup });
  }
  return out;
}

/** Every car with a walk-around kept on this device (for the offline page), newest first. */
export function keptWalks(now = Date.now()): { key: string; name: string; items: WalkItem[]; marks: WalkMarks; at: number }[] {
  const out: { key: string; name: string; items: WalkItem[]; marks: WalkMarks; at: number }[] = [];
  try {
    const ls = globalThis.localStorage;
    if (!ls) return out;
    for (let n = 0; n < ls.length; n++) {
      const k = ls.key(n);
      if (!k?.endsWith(":walk")) continue;
      const v = JSON.parse(ls.getItem(k) ?? "null") as { at?: unknown; marks?: unknown; name?: unknown; items?: unknown } | null;
      if (!v || typeof v.at !== "number" || now - v.at > KEEP_MS) continue;
      const items = checkItems(v.items);
      if (!items.length) continue;
      out.push({ key: k.slice(0, -":walk".length), name: typeof v.name === "string" ? v.name.slice(0, 80) : "A car", items, marks: checkMarks(v.marks), at: v.at });
    }
  } catch {
    // Storage blocked: nothing to show.
  }
  return out.sort((a, b) => b.at - a.at);
}

/** Plain text of the results, for the mechanic or a note to self. */
export function walkText(carName: string, items: WalkItem[], marks: WalkMarks): string {
  const line = (i: WalkItem) => {
    const m = marks[i.id];
    const state = m ? { ok: "OK", problem: "PROBLEM", unsure: "COULDN'T CHECK", na: "doesn't apply" }[m.state] : "not checked";
    return `- ${i.title}: ${state}${m?.note.trim() ? ` (${m.note.trim()})` : ""}`;
  };
  return [`Walk-around: ${carName}`, "", ...items.map(line)].join("\n");
}
