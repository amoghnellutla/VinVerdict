/**
 * What a photo of the paper title says, beyond its VIN (At the car → Title): a brand (Salvage, Rebuilt, Flood…), a
 * lender, the owner's name, and whether it's a duplicate. The text comes from the on-device OCR (lib/ocr), so this
 * reads only what's clearly marked, never prose:
 *  - a brand counts only in a labelled box ("BRAND: REBUILT", "REMARKS" then "REBUILT SALVAGE") or a short line that
 *    is nothing but the brand ("*** FLOOD DAMAGE ***"); the back of a title explains salvage in sentences, which
 *    never count;
 *  - a lender only after a lienholder label (California's "LEGAL OWNER" is the lender), on its line or the next one
 *    when that looks like a lender;
 *  - the owner only after an owner label near the start of a line (not the back's "signature of owner" lines).
 * Nothing read is never "clean": the page says so and points to the paper and the VIN's title record.
 */
import type { RuleHit } from "@/lib/scam/rules";

export type TitleBrand = "salvage" | "rebuilt" | "junk" | "flood" | "fire" | "hail" | "lemon" | "odometer" | "theft";

export type TitleRead = {
  brands: TitleBrand[];
  /** The line the brand was read from, as read (for the person to compare with the paper). */
  brandLine: string | null;
  /** The brand box was read and says NONE. */
  brandsNone: boolean;
  lienHolder: string | null;
  /** The lienholder box was read and says NONE. */
  lienNone: boolean;
  owner: string | null;
  duplicate: boolean;
};

export const BRAND_NAME: Record<TitleBrand, string> = {
  salvage: "Salvage",
  rebuilt: "Rebuilt (once salvage)",
  junk: "Junk or non-repairable",
  flood: "Flood or water damage",
  fire: "Fire damage",
  hail: "Hail damage",
  lemon: "Lemon or manufacturer buyback",
  odometer: "Not the actual mileage",
  theft: "Recovered theft",
};

const BRAND_WORDS: [TitleBrand, RegExp][] = [
  ["rebuilt", /\b(REBUILT|RECONSTRUCTED|RESTORED|REVIVED|PRIOR SALVAGE|REBUILT SALVAGE)\b/],
  ["salvage", /\b(SALVAGE|REBUILDABLE|TOTAL LOSS)\b/],
  ["junk", /\b(JUNK|NON ?REPAIRABLE|CERTIFICATE OF DESTRUCTION|PARTS ONLY|DISMANTLED|SCRAP)\b/],
  ["flood", /\b(FLOOD|WATER DAMAGE[D]?)\b/],
  ["fire", /\bFIRE DAMAGE[D]?\b/],
  ["hail", /\bHAIL DAMAGE[D]?\b/],
  ["lemon", /\b(LEMON|BUY ?BACK|WARRANTY RETURN|MANUFACTURER REPURCHASE)\b/],
  ["odometer", /\b(NOT ACTUAL MILEAGE|EXCEEDS MECHANICAL LIMITS?|TRUE MILEAGE UNKNOWN|TMU|ODOMETER (DISCREPANCY|ROLLBACK))\b/],
  ["theft", /\b(RECOVERED THEFT|THEFT RECOVER(Y|ED))\b/],
];
/** Words that may stand beside a brand on its own short line. */
const BRAND_FILLER = /^(TITLE|CERTIFICATE|OF|DAMAGE|DAMAGED|VEHICLE|BRAND|BRANDED|BRANDS|LAW|ONLY|THE|AND|A|MILEAGE|ACTUAL|NOT|EXCEEDS|MECHANICAL|LIMITS?|TRUE|UNKNOWN|ODOMETER|MANUFACTURER|REPURCHASE|RETURN|WARRANTY|LOSS|TOTAL|PARTS|PRIOR|RECOVERED|RECOVERY|THEFT|DESTRUCTION|DISCREPANCY|ROLLBACK|REPAIRABLE|NON)$/;
const BRAND_LABEL = /^(?:TITLE\s+)?(?:BRANDS?|BRANDING|REMARKS?|LEGEND|TITLE TYPE|TITLE STATUS|COMMENTS?)\b\s*(?:\(S\))?\s*[:\-]?\s*(.*)$/;
const NONE = /^(NONE|N\s?\/?\s?A|NO BRANDS?|NO LIEN|-+|\*+NONE\*+)\b/;

const LIEN_LABEL = /^(?:(?:1ST|FIRST|2ND|SECOND)\s+)?(?:LIEN\s?HOLDER|LIENHOLDER|LEGAL OWNER|SECURED PARTY|LIENOR)S?\s*(?:\(S\))?\s*(?:NAME)?\s*[:\-]?\s*(.*)$/;
const LENDER = /\b(BANK|AUTO|CREDIT|UNION|FCU|FINANCIAL|FINANCE|CAPITAL|LENDING|LOANS?|ACCEPTANCE|SAVINGS|CORP|CORPORATION|INC|LLC|N\s?A|TRUST|SERVICES)\b/;
/** Text after a label that is another field, not a value. */
const FIELD_WORD = /\b(DATE|ADDRESS|SIGNATURE|RELEASED?|AUTHORIZED|AGENT|PRINTED|SIGN|STAMP|SEAL)\b/;

const OWNER_LABEL = /^(?:REGISTERED\s+)?OWNER(?:\(S\)|S)?(?:'?S)?\s*(?:NAMES?)?\s*(?:AND ADDRESS)?\s*[:\-]?\s*(.*)$/;
const NOT_OWNER_LINE = /\b(SIGNATURE|BUYER|SELLER|PURCHASER|TRANSFER|ASSIGN|ODOMETER|PREVIOUS|NEW OWNER|LEGAL OWNER)\b/;

/** OCR text to plain upper-case lines (letters, digits, a few marks). */
function lines(text: string): string[] {
  return text
    .toUpperCase()
    .split(/\r?\n/)
    .map((l) => l.replace(/[^A-Z0-9 &'.,:\/()\-*]/g, " ").replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

const words = (s: string) => s.replace(/[^A-Z ]/g, " ").split(" ").filter(Boolean);
const tidy = (s: string) => s.replace(/^[\s:*\-.,]+|[\s:*\-.,]+$/g, "").replace(/\s+/g, " ").slice(0, 80);

function brandsIn(s: string): TitleBrand[] {
  const found = BRAND_WORDS.filter(([, re]) => re.test(s)).map(([b]) => b);
  // "REBUILT SALVAGE" / "PRIOR SALVAGE" is a rebuilt title, not a salvage one.
  return found.includes("rebuilt") ? found.filter((b) => b !== "salvage") : found;
}

/**
 * A short line made only of brand words ("REBUILT", "*** FLOOD DAMAGE ***", "SALVAGE TITLE"). Never the odometer
 * brand: the odometer statement lists "NOT ACTUAL MILEAGE" as one of its checkboxes, so it counts only in a brand box.
 */
function brandOnlyLine(l: string): TitleBrand[] {
  const w = words(l);
  if (!w.length || w.length > 5) return [];
  const found = brandsIn(l);
  if (!found.length) return [];
  // "NOT" is a filler only for the odometer's "NOT ACTUAL MILEAGE" (never counted here): beside any other brand it
  // denies it ("NOT SALVAGE", "NON-REBUILT"), so the line isn't a brand.
  if (/\bNOT\b|\bNON[- ]?(?=REBUILT|SALVAGE|FLOOD)/.test(l.toUpperCase())) return [];
  const leftover = w.filter((x) => !BRAND_FILLER.test(x) && !brandsIn(x).length && !["REBUILT", "SALVAGE", "FLOOD", "JUNK", "LEMON", "TMU", "RECONSTRUCTED", "RESTORED", "REVIVED", "REBUILDABLE", "NONREPAIRABLE", "SCRAP", "DISMANTLED", "BUYBACK", "HAIL", "FIRE", "WATER"].includes(x));
  return leftover.length ? [] : found.filter((b) => b !== "odometer");
}

/** A person's or company's name, as a title prints it: 1–6 words of letters, no digits. */
function nameLike(s: string): boolean {
  const t = tidy(s);
  if (!t || /\d/.test(t) || FIELD_WORD.test(t) || NONE.test(t)) return false;
  const w = words(t);
  return w.length >= 1 && w.length <= 6 && w.join("").length >= 3;
}

/** A lender's name: lender words ("CREDIT UNION", "FINANCIAL"), digits allowed ("GOLDEN 1"), but not an address line. */
function lenderLike(s: string): boolean {
  const t = tidy(s);
  return !!t && LENDER.test(t) && !FIELD_WORD.test(t) && !NONE.test(t) && !/^\d/.test(t) && !/\b(P ?O BOX|STREET|ST|AVE|AVENUE|RD|ROAD|BLVD|DRIVE|DR|SUITE)\b/.test(t) && words(t).length <= 7;
}

export function readTitlePaper(text: string): TitleRead {
  const out: TitleRead = { brands: [], brandLine: null, brandsNone: false, lienHolder: null, lienNone: false, owner: null, duplicate: false };
  const ls = lines(text);
  const addBrands = (found: TitleBrand[], line: string) => {
    if (!found.length) return;
    for (const b of found) if (!out.brands.includes(b)) out.brands.push(b);
    out.brandLine ??= tidy(line);
  };
  // Brands on lines of their own, kept aside: three or more different ones is a printed list of choices (a form's
  // checkboxes), not this car's brand.
  const alone: { found: TitleBrand[]; line: string }[] = [];
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i];
    const next = ls[i + 1] ?? "";

    const bl = BRAND_LABEL.exec(l);
    if (bl) {
      const rest = tidy(bl[1]);
      const value = rest || (words(next).length <= 5 ? tidy(next) : "");
      if (NONE.test(value)) out.brandsNone = true;
      else if (value && words(value).length <= 6) addBrands(brandsIn(value), value);
    } else {
      const found = brandOnlyLine(l);
      if (found.length) alone.push({ found, line: l });
    }

    if (/^\**\s*DUPLICATE(\s+(TITLE|CERTIFICATE( OF TITLE)?))?\s*\**$/.test(l) || /^(TITLE\s+)?(TYPE|STATUS)\s*[:\-]?\s*DUPLICATE\b/.test(l)) out.duplicate = true;

    const ll = LIEN_LABEL.exec(l);
    if (ll && !out.lienHolder) {
      const rest = tidy(ll[1]);
      if (NONE.test(rest)) out.lienNone = true;
      // California's "LEGAL OWNER" can repeat the owner's own name when there's no loan: there it must read as a lender.
      else if (rest && (lenderLike(rest) || (nameLike(rest) && !/LEGAL OWNER/.test(l)))) out.lienHolder = rest;
      else if (!rest && NONE.test(tidy(next))) out.lienNone = true;
      else if (!rest && lenderLike(next)) out.lienHolder = tidy(next);
      continue;
    }

    const ol = OWNER_LABEL.exec(l);
    if (ol && !out.owner && !NOT_OWNER_LINE.test(l)) {
      const rest = tidy(ol[1]);
      if (rest && nameLike(rest)) out.owner = rest;
      else if (!rest && nameLike(next) && !LIEN_LABEL.test(next) && !BRAND_LABEL.test(next)) out.owner = tidy(next);
    }
  }
  if (new Set(alone.flatMap((a) => a.found)).size < 3) for (const a of alone) addBrands(a.found, a.line);
  // A "lienholder" that is the owner (a box repeating the owner's name) isn't a lender.
  if (out.lienHolder && out.owner && namesMatch(out.owner, out.lienHolder)) out.lienHolder = null;
  if (out.brands.length) out.brandsNone = false;
  return out;
}

/** Whether the seller's name (from their ID) is the owner's on the title: a shared name word, one misread letter allowed. */
export function namesMatch(owner: string, seller: string): boolean {
  const own = words(owner.toUpperCase()).filter((w) => w.length >= 3 && !["AND", "THE", "TOD", "JTWROS"].includes(w));
  const sel = words(seller.toUpperCase()).filter((w) => w.length >= 3);
  return sel.some((s) => own.some((o) => o === s || (s.length >= 4 && o.length >= 4 && editsAtMostOne(o, s))));
}

function editsAtMostOne(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else { i++; j++; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

const BRAND_WHY: Record<TitleBrand, string> = {
  salvage: "An insurer declared it a total loss; in most states it can't be driven or registered until it's repaired and inspected",
  rebuilt: "It was a total loss (salvage) once and was repaired",
  junk: "It may only be used for parts; it can't be registered for the road again",
  flood: "It was in a flood: water damage to wiring, the hybrid battery and electronics can show up months later",
  fire: "It was in a fire",
  hail: "It was damaged by hail",
  lemon: "The maker bought it back for a defect it couldn't fix",
  odometer: "The miles shown aren't the real miles",
  theft: "It was stolen and recovered; check what was damaged or replaced",
};

/** Findings for the verdict (decision.ts): a brand stops the deal; a lender, a duplicate or another owner's name are to check. */
export function titleHits(read: TitleRead | null, sellerName = "", adSaysClean = false): RuleHit[] {
  if (!read) return [];
  const hits: RuleHit[] = [];
  if (read.brands.length) {
    hits.push({
      id: "proof-title-paper-brand",
      action: "hide",
      title: `The title photo reads ${read.brands.map((b) => BRAND_NAME[b]).join(", ")}`,
      reason: `Read on the title: "${read.brandLine}". ${read.brands.map((b) => BRAND_WHY[b]).join(". ")}. ${adSaysClean ? "The ad said the title is clean: the paper says otherwise. " : ""}Check it on the paper itself (this phone read the photo and can misread). A branded title is worth much less, and many lenders and insurers won't cover the car.`,
    });
  }
  if (read.lienHolder) {
    hits.push({
      id: "proof-title-paper-lien",
      action: "flag",
      title: "A lender is on the title",
      reason: `The title lists ${read.lienHolder} as the lienholder. Until that loan is paid off the lender has a claim on the car, and the title can't be transferred cleanly. Get the lender's signed lien release (or its release on the title), or pay off the loan at the lender together with the seller.`,
    });
  }
  if (read.duplicate) {
    hits.push({
      id: "proof-title-paper-duplicate",
      action: "flag",
      title: "It's a duplicate title",
      reason: "Ask why and when it was issued. A lost title is common, but a duplicate issued recently can hide a loan still on the car (the lender may hold the original). Check the lienholder box and the VIN's title record.",
    });
  }
  const seller = sellerName.trim();
  if (read.owner && seller) {
    hits.push(namesMatch(read.owner, seller)
      ? { id: "proof-title-paper-owner-ok", action: "info", title: "The seller's name is the owner's on the title", reason: `The title reads "${read.owner}"; you entered "${seller}". Check it against their photo ID too.` }
      : {
        id: "proof-title-paper-owner",
        action: "flag",
        title: "The seller's name isn't the owner's on the title",
        reason: `The title reads "${read.owner}"; you entered "${seller}". Check both on the paper and on the seller's photo ID. If the seller isn't the owner, they're reselling without putting it in their name ("title jumping", illegal in most states) and you may not be able to register it. Buy only from the owner on the title.`,
      });
  }
  return hits;
}

/** A saved title read (localStorage), checked field by field. */
export function checkTitleRead(v: unknown): TitleRead | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  const str = (x: unknown) => (typeof x === "string" && x.length <= 80 ? x : null);
  const known = Object.keys(BRAND_NAME);
  return {
    brands: Array.isArray(o.brands) ? (o.brands.filter((b) => typeof b === "string" && known.includes(b)) as TitleBrand[]) : [],
    brandLine: str(o.brandLine),
    brandsNone: o.brandsNone === true,
    lienHolder: str(o.lienHolder),
    lienNone: o.lienNone === true,
    owner: str(o.owner),
    duplicate: o.duplicate === true,
  };
}
