/**
 * The mechanic / trusted-friend brief (master brief §3D): one printable page from the current result, made on this
 * device. It says what the car is, what was found, what's still open, the key amounts and how old each piece of
 * evidence is: enough for a mechanic or a friend to help, nothing more.
 *
 * Left out unless the buyer ticks it: the full VIN (the last 6 only), where the car is, the listing link and the
 * seller's own words. Never in it: whole conversations, ID documents, contact details. Every line goes through
 * `redactPrivate` (emails, phone numbers, street addresses, links, file names and any full VIN), including what the
 * buyer typed. Values the buyer edited are labelled as theirs. Pure: no upload, no link, no server call.
 */

import { CITY_STATE_ZIP, STREET } from "@/lib/dealsheet/redact";
import { redact as redactContacts } from "./redact";

export type BriefInput = {
  /** The day the brief was made, as shown ("Dec 17, 2026"). */
  generated: string;
  car: {
    name: string;
    vin: string | null;
    miles: number | null;
    /** format.ts `disputeLine`: the ad's figure and the seller's kept apart. */
    milesDispute: string | null;
    /** "Not sure: the ad shows …" when the ad gives two readings. */
    milesNote: string | null;
    color: string | null;
    powertrain: string | null;
    sellerType: "dealer" | "private" | "unknown";
    /** City and state (opt-in only). */
    place: string | null;
    /** The listing's own link (opt-in only). */
    url: string | null;
  };
  /** Serious warnings and checks from the decision, worst first. `fromMessages`: read from what the seller wrote. */
  issues: { title: string; reason: string; severity: "stop" | "verify"; fromMessages: boolean }[];
  /** Problems owners report for this model year (not confirmed on this car), with their source. */
  known: { title: string; source: string }[];
  recalls: number | null;
  /** What's still unknown or unanswered. */
  questions: string[];
  amounts: { label: string; value: string }[];
  evidence: { what: string; date: string | null }[];
  /** What the seller wrote, as pasted or told (opt-in only, and still redacted). */
  sellerWords: string;
};

export type BriefOptions = {
  fullVin: boolean;
  place: boolean;
  listingLink: boolean;
  sellerWords: boolean;
  /** Values the buyer changed in the preview; each is labelled as theirs. */
  edits: { name?: string; miles?: string };
  /** The buyer's own note to the mechanic. */
  note: string;
};

export const BRIEF_DEFAULTS: BriefOptions = { fullVin: false, place: false, listingLink: false, sellerWords: false, edits: {}, note: "" };

export type BriefLine = { text: string; label?: string; edited?: boolean };
export type Brief = { title: string; generated: string; sections: { heading: string; lines: BriefLine[] }[]; removed: number };

const MAX_LINES = 8;
const MAX_WORDS_CHARS = 1_500;

// A 17-character VIN (letters and digits, no I/O/Q, at least one of each).
const VIN = /\b(?=[A-HJ-NPR-Z0-9]*\d)(?=[A-HJ-NPR-Z0-9]*[A-HJ-NPR-Z])[A-HJ-NPR-Z0-9]{17}\b/gi;
const URL = /\b(?:https?:\/\/|www\.)[^\s<>"')\]]+/gi;
const FILE = /\b[\w-][\w.()-]{0,80}\.(?:jpe?g|png|gif|heic|heif|webp|bmp|tiff?|pdf|docx?|xlsx?|csv|txt|md|json|zip|mov|mp4|m4a)\b/gi;

/** The last 6 characters of a VIN, marked as partial ("…123456"). */
export const vinTail = (vin: string) => `…${vin.slice(-6).toUpperCase()}`;

/**
 * Removes what could identify or reach a person, or point back to a file or page: links, emails, phone numbers,
 * street addresses, city-state-ZIP lines, file names, and any full VIN (shortened to its last 6, or kept when `vin`
 * is the car's own VIN and the buyer chose to show it).
 */
export function redactPrivate(text: string, keepVin: string | null = null): { text: string; removed: number } {
  let n = 0;
  let out = text.replace(URL, () => (n++, "[link removed]"));
  const c = redactContacts(out);
  out = c.text;
  n += c.removed;
  out = out
    .replace(FILE, () => (n++, "[file name removed]"))
    .replace(STREET, () => (n++, "[address removed]"))
    .replace(CITY_STATE_ZIP, () => (n++, "[address removed]"))
    .replace(VIN, (v) => (keepVin && v.toUpperCase() === keepVin.toUpperCase() ? v.toUpperCase() : (n++, vinTail(v))));
  return { text: out, removed: n };
}

/** The seller's quoted words inside a finding ("First they wrote "…""), left out unless the buyer adds them. */
export const withoutQuotes = (text: string) => text.replace(/["“][^"“”]{3,}["”]/g, "[the seller's words, left out]");

export function buildBrief(i: BriefInput, o: BriefOptions = BRIEF_DEFAULTS): Brief {
  let removed = 0;
  const keepVin = o.fullVin ? i.car.vin : null;
  const clean = (s: string) => {
    const r = redactPrivate(s, keepVin);
    removed += r.removed;
    return r.text.replace(/\s+/g, " ").trim();
  };
  const name = o.edits.name?.trim();
  const miles = o.edits.miles?.trim();

  // ----- The car -----
  const car: BriefLine[] = [
    { label: "Car", text: clean(name || i.car.name), edited: !!name },
    i.car.vin ? { label: "VIN", text: o.fullVin ? i.car.vin.toUpperCase() : `${vinTail(i.car.vin)} (last 6 only)` } : { label: "VIN", text: "Not known yet" },
    miles
      ? { label: "Miles", text: clean(miles), edited: true }
      : i.car.milesDispute
        ? { label: "Miles", text: `Disputed: ${clean(i.car.milesDispute)}. Read the odometer yourself.` }
        : i.car.miles != null
          ? { label: "Miles", text: `${i.car.miles.toLocaleString("en-US")} (the ad's figure)` }
          : { label: "Miles", text: i.car.milesNote ? clean(i.car.milesNote) : "Not given" },
    ...(i.car.powertrain ? [{ label: "Type", text: i.car.powertrain }] : []),
    ...(i.car.color ? [{ label: "Color", text: clean(i.car.color) }] : []),
    { label: "Seller", text: i.car.sellerType === "dealer" ? "Dealer" : i.car.sellerType === "private" ? "Private seller" : "Not stated" },
    ...(o.place && i.car.place ? [{ label: "Where", text: clean(i.car.place) }] : []),
    // The link is the buyer's choice and is written out whole (the redaction would remove it).
    ...(o.listingLink && i.car.url && /^https:\/\//i.test(i.car.url) ? [{ label: "Listing", text: i.car.url.slice(0, 300) }] : []),
  ];

  // ----- What was found -----
  const issues: BriefLine[] = i.issues.slice(0, MAX_LINES).map((f) => {
    const reason = f.fromMessages && !o.sellerWords ? withoutQuotes(f.reason) : f.reason;
    return { label: f.severity === "stop" ? "Serious" : "Check", text: clean(`${f.title}. ${headOf(reason)}`) };
  });
  if (i.issues.length > MAX_LINES) issues.push({ text: `${i.issues.length - MAX_LINES} more in the full report.` });
  if (!issues.length) issues.push({ text: "No warning signs found so far. That isn't the same as checked clean: see the open questions." });
  const known: BriefLine[] = [
    ...i.known.slice(0, 5).map((k) => ({ label: "Model year", text: clean(`${k.title} (${k.source}; not confirmed on this car)`) })),
    ...(i.recalls ? [{ label: "Recalls", text: `${i.recalls} on record for the model year at NHTSA. Whether this car's were repaired isn't checked: look the VIN up.` }] : []),
  ];

  // ----- Still open -----
  const seen = new Set<string>();
  const questions: BriefLine[] = i.questions
    .map((q) => clean(q))
    .filter((q) => q && !seen.has(q) && (seen.add(q), true))
    .slice(0, MAX_LINES)
    .map((text) => ({ text }));

  const amounts: BriefLine[] = i.amounts.map((a) => ({ label: a.label, text: clean(a.value) }));
  const evidence: BriefLine[] = [
    ...i.evidence.map((e) => ({ label: e.date ?? "Date not shown", text: clean(e.what) })),
    { label: i.generated, text: "This brief made" },
  ];

  const sections: Brief["sections"] = [
    { heading: "The car", lines: car },
    { heading: "Reported issues", lines: [...issues, ...known] },
    { heading: "Still open", lines: questions.length ? questions : [{ text: "Nothing listed." }] },
    ...(amounts.length ? [{ heading: "Key amounts", lines: amounts }] : []),
    { heading: "Evidence and dates", lines: evidence },
  ];
  if (o.sellerWords && i.sellerWords.trim()) {
    const words = clean(i.sellerWords.slice(0, MAX_WORDS_CHARS));
    sections.push({ heading: "The seller's words (added by you)", lines: [{ text: `${words}${i.sellerWords.length > MAX_WORDS_CHARS ? " …" : ""}` }] });
  }
  if (o.note.trim()) sections.push({ heading: "Note from the buyer", lines: [{ text: clean(o.note.slice(0, 1_000)), edited: true }] });
  return { title: `Pre-purchase brief: ${clean(name || i.car.name)}`, generated: i.generated, sections, removed };
}

/** The first sentence or two of a reason, so each issue stays on a line or two. */
function headOf(s: string): string {
  const parts = s.split(/(?<=[.!?])\s+/).filter(Boolean);
  const out = parts.slice(0, 2).join(" ");
  return out.length > 320 ? `${out.slice(0, 317).replace(/\s+\S*$/, "")}…` : out;
}

/** The brief as plain text, for copying into a message. */
export function briefText(b: Brief): string {
  const lines = [b.title, `Made with VinVerdict on ${b.generated}. Made on the buyer's device; not a mechanic's opinion.`, ""];
  for (const s of b.sections) {
    lines.push(s.heading.toUpperCase());
    for (const l of s.lines) lines.push(`- ${l.label ? `${l.label}: ` : ""}${l.text}${l.edited ? " (edited by the buyer)" : ""}`);
    lines.push("");
  }
  return lines.join("\n").trim();
}
