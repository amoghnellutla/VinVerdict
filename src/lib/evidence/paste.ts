/**
 * Text the owner pastes about one found car (app/actions/searches `attachReportAction`): a Carfax or AutoCheck report,
 * or a listing's page copied from a site VinVerdict may not read itself (edmunds.com's robots.txt keeps automated
 * readers off its VIN pages). Only the facts come out, bound to the car's VIN; the text is never kept. Pure.
 */
import { feesIncluded } from "@/lib/deal/offer";
import { parseListing, thisCarPart } from "@/lib/listing/parse";
import type { AttachedReport } from "@/lib/searches/match";
import { vinsInText } from "@/lib/vin-read";
import { readHistoryFacts } from "./history-facts";

export type PasteRead =
  | { ok: true; report: AttachedReport; summary: string }
  | { ok: false; message: string; confirm?: true };

/** The page it was copied from: http(s) only, without its query or fragment (tracking codes). Null when not a link. */
export function sourceLink(raw: unknown): { url: string; site: string } | null {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 2_000) return null;
  try {
    const u = new URL(raw.trim());
    if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
    return { url: `${u.origin}${u.pathname}`.slice(0, 500), site: u.hostname.replace(/^www\./, "") };
  } catch {
    return null;
  }
}

/** A bot check or an error page pasted by mistake says nothing about the car. */
export const CHALLENGE = /\b(?:verify(?:ing)? (?:that )?(?:you are|you're) (?:a )?human|are you a robot|access (?:to this page has been )?denied|unusual traffic|press (?:&|and) hold|enable javascript and cookies|just a moment|captcha)\b/i;

export function readPaste(raw: string, o: { ownVin: string | null; from?: unknown; noVinOk?: boolean; now?: Date }): PasteRead {
  const now = o.now ?? new Date();
  const text = raw.replace(/\r/g, "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ");
  const src = sourceLink(o.from);
  if (typeof o.from === "string" && o.from.trim() && !src) return { ok: false, message: "That link isn't a web address. Paste the listing's link, or leave it empty." };
  // The other cars a listing page suggests are cut off first; a report's text has none.
  const own = src ? thisCarPart(text).raw : text;
  const facts = readHistoryFacts(own);
  const said = facts.accidents !== undefined || facts.damageReported || facts.title || facts.owners || facts.use;
  if (!said) return { ok: false, message: CHALLENGE.test(text) ? "That's the site's bot check, not the listing: it says nothing about the car. Nothing was saved." : "No accident, title, owner or use facts could be read from that text. Paste the report's summary section." };
  const vin = o.ownVin?.toUpperCase() ?? null;
  // The text's own VIN decides; its link's only when the text has none.
  const inText = vinsInText(own.toUpperCase());
  const named = inText.length ? inText : vinsInText((src?.url ?? "").toUpperCase().replace(/[/_-]/g, " "));
  if (vin && named.length && !named.includes(vin)) return { ok: false, message: `This is about VIN ${named[0]}, not this car's VIN ${vin}. Nothing was saved.` };
  if (vin && named.length > 1) return { ok: false, message: `This names ${named.length} cars (VIN ${named.slice(0, 2).join(", ")}). Paste only the part about VIN ${vin}. Nothing was saved.` };
  if (!named.length && !o.noVinOk) return { ok: false, confirm: true, message: "The text doesn't show a VIN. Save it only if you're sure it's this car's: it can add bad news, but never clear the car." };
  const bound = vin && named.includes(vin) ? vin : null;
  const l = src ? parseListing(own) : null;
  const price = l?.price != null && l.price >= 500 ? l.price : null;
  const at = now.toISOString();
  const report: AttachedReport = {
    facts: { ...facts, channel: src ? "listing-text" : bound ? "owner-paste" : "owner-paste-novin", vin: bound, seenAt: at },
    at,
    label: src ? `${facts.provider ? `${facts.provider} summary` : "the listing"} you pasted from ${src.site}` : `your attached ${facts.provider ?? "history report"}`,
    vin: bound,
    ...(src ? { offer: { url: src.url, site: src.site, price, miles: l?.miles ?? null, feesIncluded: feesIncluded(own) ? true : null } } : {}),
  };
  const s = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const parts = [
    facts.accidents === 0 ? "no accidents" : facts.accidents != null ? s(facts.accidents, "accident") : facts.accidents === null ? "at least one accident" : facts.damageReported ? "accident or damage reported" : null,
    facts.owners ? s(facts.owners, "owner") : null,
    facts.use?.length ? `${facts.use.join(", ")} use` : null,
    facts.title ? `${facts.title} title` : null,
    price != null ? `$${price.toLocaleString("en-US")}` : null,
  ].filter(Boolean).join(", ");
  // Said up front when its zero can't count (lib/searches/eligibility), and why.
  const cant = facts.accidents !== 0 ? null
    : src ? "a listing page can carry the seller's own words; paste the full report"
      : !bound ? "it names no VIN"
        : !facts.asOf ? "it shows no report date" : null;
  return { ok: true, report, summary: `Saved: ${parts}${facts.asOf ? ` (dated ${facts.asOf})` : ""}. The car's report and Best so far now use it.${cant ? ` Its "no accidents" can't clear the car: ${cant}.` : ""}` };
}
