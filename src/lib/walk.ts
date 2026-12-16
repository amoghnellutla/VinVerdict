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
export type WalkMark = { state: "ok" | "problem"; note: string; photo: boolean };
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
  const done = items.filter((i) => marks[i.id]).length;
  if (items.length && done === items.length && !hits.length) {
    hits.push({
      id: "proof-walk-done",
      action: "info",
      title: `Walk-around done: all ${items.length} checks looked OK to you`,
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
    if (x.state !== "ok" && x.state !== "problem") continue;
    out[id] = { state: x.state, note: typeof x.note === "string" ? x.note.slice(0, 200) : "", photo: x.photo === true };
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

export function saveWalk(key: string, marks: WalkMarks, now = Date.now()): void {
  try {
    if (!Object.keys(marks).length) globalThis.localStorage?.removeItem(`${key}:walk`);
    else globalThis.localStorage?.setItem(`${key}:walk`, JSON.stringify({ at: now, marks }));
  } catch {
    // Storage blocked: the marks just aren't kept.
  }
}

/** Plain text of the results, for the mechanic or a note to self. */
export function walkText(carName: string, items: WalkItem[], marks: WalkMarks): string {
  const line = (i: WalkItem) => {
    const m = marks[i.id];
    const state = m ? (m.state === "ok" ? "OK" : "PROBLEM") : "not checked";
    return `- ${i.title}: ${state}${m?.note.trim() ? ` (${m.note.trim()})` : ""}`;
  };
  return [`Walk-around: ${carName}`, "", ...items.map(line)].join("\n");
}
