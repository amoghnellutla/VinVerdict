/**
 * Lens's seller chat copilot (plan step 3c). In a Messenger thread about a listing, Lens reads what the seller wrote
 * on screen and this turns it into:
 * - the facts the seller gave (VIN, title, accidents, owners, miles, the lowest price he named), each marked as the
 *   seller's word, except the VIN's year, make and model, which come from NHTSA's decode (the record);
 * - what doesn't add up: a VIN that fails its check digit or decodes as another car, a price that went up, a title or
 *   accident story that changes from the ad, and the scam patterns that only show in messages (lib/seller-replies);
 * - the next message to send, from what's still missing, in the order that protects him: scam replies first, then the
 *   VIN, the title, accidents, then seeing the car with a mechanic.
 * Pure: the route reads the listing and asks NHTSA; nothing here is sent anywhere.
 */

import type { MarketCar } from "@/lib/deal/market";
import { parseListing, type AccidentStatus, type ParsedListing, type TitleStatus } from "@/lib/listing/parse";
import { normalizeText } from "@/lib/listing/text";
import { sameName } from "@/lib/scam/rules";
import type { ReplyHit } from "@/lib/seller-replies";
import { checkVin } from "@/lib/vin";

/** What the ad says, from Auto search's row for the listing or the thread's own title. */
export type ChatAd = Pick<MarketCar, "year" | "make" | "model" | "hybrid" | "miles" | "cleanTitle" | "accident" | "seller"> & {
  price: number | null;
  titleBranded?: true;
};

export type ChatFacts = {
  /** A VIN that passes its check digit. */
  vin: string | null;
  /** 17 VIN characters that fail the check digit: a typo or a made-up VIN. */
  vinBad: string | null;
  title: TitleStatus;
  accident: AccidentStatus;
  owners: number | null;
  miles: number | null;
  /** Car prices he named (near the ad's price), in the order he wrote them. */
  prices: number[];
  lowest: number | null;
};

/** NHTSA's decode of the VIN he sent (the parts compared with the ad). */
export type ChatDecode = { year: number | null; make: string | null; model: string | null; electrification: string | null; fuel: string | null };

export type ChatFlag = { tone: "bad" | "warn" | "good" | "info"; text: string; quote: string | null };
export type ChatFact = { label: string; value: string; from: "nhtsa" | "seller" | "missing" };
export type ChatReview = {
  facts: ChatFact[];
  flags: ChatFlag[];
  /** The next message to send him (plain text). */
  draft: string;
  /** One line for the car's tracker note. */
  note: string;
  /** The VIN can go on Auto search's row: it passes its check digit and NHTSA decodes it as the ad's car. */
  vinFits: boolean;
};

const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
/** "2016 Toyota Camry" (NHTSA writes makes in capitals: "TOYOTA"). */
const nameOf = (year: number | null, make: string | null, model: string | null) =>
  [year, make && make === make.toUpperCase() ? make.toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase()) : make, model].filter(Boolean).join(" ");
const hybridIn = (d: ChatDecode) => /hybrid|hev|electric/i.test(`${d.electrification ?? ""} ${d.fuel ?? ""}`);
const BRANDED: TitleStatus[] = ["salvage", "rebuilt", "flood", "lemon", "branded"];

/** Car prices in a seller's messages: "$12,500", "12.5k", "I can do 12500", "lowest is 12,000". */
export function pricesIn(text: string, adPrice: number | null): number[] {
  const t = text.toLowerCase();
  const found: { at: number; n: number }[] = [];
  const miles = /^\s*(?:k\b)?\s*(?:mi\b|miles\b|on it\b)/;
  for (const m of t.matchAll(/\$\s?(\d{1,3}(?:,\d{3})+|\d{3,6})(?![\d,]|\.\d|\s?k\b)/g)) found.push({ at: m.index, n: Number(m[1].replace(/,/g, "")) });
  for (const m of t.matchAll(/\$?\b(\d{1,3}(?:\.\d{1,2})?)\s?k\b/g)) {
    if (!miles.test(t.slice(m.index + m[0].length))) found.push({ at: m.index, n: Math.round(Number(m[1]) * 1000) });
  }
  // "I can do 12500", "lowest I can do is 12,000", "price is 13,000 firm": a bare 4-digit number that could be a model
  // year ("for 2016") isn't read as a price.
  for (const m of t.matchAll(/\b(?:take|do|for|at|firm|lowest|price|asking|go)\b[^.\d$\n]{0,20}?\s(\d{1,3},\d{3}|\d{4,6})\b/g)) {
    const year = /^\d{4}$/.test(m[1]) && Number(m[1]) >= 1980 && Number(m[1]) <= 2035;
    if (!year && !miles.test(t.slice(m.index + m[0].length))) found.push({ at: m.index + m[0].length - m[1].length, n: Number(m[1].replace(/,/g, "")) });
  }
  const near = (n: number) => n >= 1_000 && n <= 300_000 && (adPrice == null || (n >= adPrice * 0.5 && n <= adPrice * 1.5));
  const seen = new Set<number>();
  return found
    .sort((a, b) => a.at - b.at)
    .map((f) => f.n)
    .filter((n) => near(n) && !seen.has(n) && (seen.add(n), true));
}

/** The facts in what the seller wrote (his messages only, never the buyer's). */
export function readChat(seller: string, adPrice: number | null): ChatFacts {
  const p = parseListing(seller);
  const ok = p.vin ? checkVin(p.vin).ok : false;
  const prices = pricesIn(seller, adPrice);
  // Miles only when he says them in words about the car ("it has 98k miles"), never a price read as miles.
  const miles = p.miles != null && !prices.includes(p.miles) ? p.miles : null;
  return {
    vin: ok ? p.vin : null,
    vinBad: p.vin && !ok ? p.vin : null,
    title: p.titleStatus,
    accident: p.accident,
    owners: p.ownerCount,
    miles,
    prices,
    lowest: prices.length ? Math.min(...prices) : null,
  };
}

/** The ad as a parsed listing, for the message checks that compare a story with the ad. */
export function adAsListing(ad: ChatAd | null): ParsedListing {
  const words = ad
    ? [
        ad.year, ad.make, ad.model, ad.hybrid ? "Hybrid" : null, ad.price != null ? usd(ad.price) : null,
        ad.miles != null ? `${ad.miles.toLocaleString("en-US")} miles` : null,
        ad.titleBranded ? "branded title" : ad.cleanTitle ? "clean title" : null,
        ad.accident === "none" ? "no accidents" : ad.accident === "reported" ? "accident reported" : null,
        ad.seller === "dealer" ? "dealer" : ad.seller === "private" ? "private seller" : null,
      ]
    : [];
  return parseListing(words.filter((w) => w != null).join(" "));
}

const quoteOf = (text: string, re: RegExp): string | null =>
  text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).find((s) => re.test(normalizeText(s)))?.slice(0, 200) ?? null;

/**
 * The review of a thread. `ad` is null when the listing isn't known (only the facts and the next message then);
 * `decoded` is NHTSA's decode of facts.vin (null when there's none or NHTSA didn't answer); `hits` are
 * checkReplies(seller, adAsListing(ad)); `mine` is what the buyer already wrote (so a question isn't asked twice).
 */
export function reviewChat(ad: ChatAd | null, f: ChatFacts, decoded: ChatDecode | null, hits: ReplyHit[], seller: string, mine: string): ChatReview {
  const flags: ChatFlag[] = [];
  const has = (id: string) => hits.some((x) => x.id === id);
  for (const x of hits) flags.push({ tone: x.action === "hide" ? "bad" : x.action === "flag" ? "warn" : "info", text: `${x.title}. ${x.reason}`, quote: x.quote });

  // The VIN he sent, against its check digit and the ad.
  let mismatch = false;
  let saidAs = "";
  let adSays = "";
  if (f.vinBad) {
    flags.push({ tone: "bad", text: `The VIN he sent (${f.vinBad}) fails the check digit every real VIN has: a typo, or not a real VIN.`, quote: quoteOf(seller, new RegExp(f.vinBad, "i")) });
  } else if (f.vin && decoded && ad) {
    mismatch =
      (!!ad.year && !!decoded.year && ad.year !== decoded.year) ||
      (!!ad.make && !!decoded.make && !sameName(ad.make, decoded.make)) ||
      (!!ad.model && !!decoded.model && !sameName(ad.model, decoded.model));
    saidAs = nameOf(decoded.year, decoded.make, decoded.model);
    adSays = nameOf(ad.year, ad.make, ad.model);
    if (mismatch) {
      flags.push({ tone: "bad", text: `The VIN he sent decodes (NHTSA) as a ${saidAs}; the ad says ${adSays}. It may be another car's VIN.`, quote: null });
    } else if (ad.hybrid === true && !hybridIn(decoded)) {
      flags.push({ tone: "warn", text: "The ad says hybrid, but NHTSA's decode of this VIN doesn't list a hybrid system. Check the badge and the engine bay when you see it.", quote: null });
    } else {
      flags.push({ tone: "good", text: `The VIN matches the ad: NHTSA decodes it as a ${saidAs}${hybridIn(decoded) ? " hybrid" : ""}.`, quote: null });
    }
  }

  // Stories the ad-comparing checks didn't already cover.
  if (BRANDED.includes(f.title) && !has("msg-story-title")) {
    flags.push({ tone: "bad", text: `He says the title is ${f.title}. A branded title means major past damage, a lower value and harder insurance.`, quote: quoteOf(seller, /salvage|rebuilt|reconstructed|flood|lemon|branded/) });
  }
  if (f.accident === "reported" && !has("msg-story-accident")) {
    flags.push({ tone: "warn", text: "He mentions an accident. Ask what was hit and for the repair invoice, and get the history report.", quote: quoteOf(seller, /accident|hit|rear[- ]ended|body ?work|damage/) });
  }
  if (ad?.price != null && f.prices.length) {
    const last = f.prices[f.prices.length - 1];
    if (f.lowest != null && f.lowest < ad.price) flags.push({ tone: "good", text: `He named ${usd(f.lowest)}, ${usd(ad.price - f.lowest)} under the ad's ${usd(ad.price)} (his word: get it in writing here).`, quote: quoteOf(seller, new RegExp(String(f.lowest).replace(/(\d)(?=(\d{3})+$)/, "$1,?"))) });
    else if (last > ad.price * 1.02) flags.push({ tone: "warn", text: `He now asks ${usd(last)}; the ad says ${usd(ad.price)}. A price that goes up once you write is a bait sign: ask why.`, quote: null });
  }

  // What he's said, each marked by where it comes from.
  const facts: ChatFact[] = [];
  const said = (v: string) => `${v} (he says)`;
  facts.push(
    f.vin
      ? { label: "VIN", value: decoded ? `${f.vin}, decodes as a ${nameOf(decoded.year, decoded.make, decoded.model)}${hybridIn(decoded) ? " hybrid" : ""}` : `${f.vin} (passes the check digit; NHTSA didn't answer)`, from: decoded ? "nhtsa" : "seller" }
      : f.vinBad
        ? { label: "VIN", value: `${f.vinBad}: not a valid VIN`, from: "seller" }
        : { label: "VIN", value: "Not sent yet", from: "missing" },
  );
  facts.push(f.title !== "unknown" ? { label: "Title", value: said(f.title === "clean" ? "Clean" : f.title[0].toUpperCase() + f.title.slice(1)), from: "seller" } : { label: "Title", value: "Not said yet", from: "missing" });
  facts.push(f.accident !== "unknown" ? { label: "Accidents", value: said(f.accident === "none" ? "None" : "One mentioned"), from: "seller" } : { label: "Accidents", value: "Not said yet", from: "missing" });
  if (f.owners != null) facts.push({ label: "Owners", value: said(String(f.owners)), from: "seller" });
  if (f.miles != null) facts.push({ label: "Miles", value: said(f.miles.toLocaleString("en-US")), from: "seller" });
  if (f.lowest != null) facts.push({ label: "Lowest price he named", value: said(usd(f.lowest)), from: "seller" });

  // The next message: one scam reply on its own, else up to two questions, most protective first.
  const scam = hits.find((x) => x.action === "hide" && x.suggest) ?? hits.find((x) => x.suggest && x.id !== "msg-story-miles");
  const asked = (re: RegExp) => re.test(mine.toLowerCase());
  const asks: string[] = [];
  if (f.vinBad) asks.push(`The VIN you sent (${f.vinBad}) doesn't look complete. Could you send a photo of the VIN plate at the bottom of the windshield?`);
  else if (mismatch) asks.push(`The VIN you sent comes up as a ${saidAs}, but the ad says ${adSays}. Could you send a photo of the VIN plate at the bottom of the windshield, and the sticker in the driver's door?`);
  else if (!f.vin) asks.push(asked(/\bvin\b/) ? "Just checking: could you send the VIN when you get a chance? I'd like to run the history before I come out." : "Could you send me the VIN? I'd like to run the history before I come see it.");
  if (f.title === "unknown") asks.push(asked(/\btitle\b/) ? "And is the title clean and in your name? A photo of the front of the title would be great." : "Is the title clean and in your name? A photo of the front of the title would be great.");
  else if (BRANDED.includes(f.title)) asks.push("Since the title is branded, could you send the repair invoices and photos from before the repair?");
  if (f.accident === "unknown") asks.push("Has it been in any accidents?");
  if (!asks.length) asks.push("Do you have the service records? And when could I see it with my mechanic? If it all checks out I can pay at a bank the same day.");
  const thanks = seller.trim() ? "Thanks! " : "";
  const draft = scam?.suggest ?? `${thanks}${asks.slice(0, 2).join(" ")}`;

  // The tracker line: the record first, then his word.
  const day = new Date().toISOString().slice(0, 10);
  const bits = [
    f.vin ? `VIN ${f.vin}${decoded ? ` (NHTSA: ${nameOf(decoded.year, decoded.make, decoded.model)})` : ""}` : f.vinBad ? `bad VIN ${f.vinBad}` : null,
    f.title !== "unknown" ? `title ${f.title} (his word)` : null,
    f.accident !== "unknown" ? `${f.accident === "none" ? "no accidents" : "an accident"} (his word)` : null,
    f.owners != null ? `${f.owners} owner${f.owners === 1 ? "" : "s"} (his word)` : null,
    f.lowest != null ? `lowest ${usd(f.lowest)} (his word)` : null,
    flags.some((x) => x.tone === "bad") ? `warning: ${flags.find((x) => x.tone === "bad")!.text.split(". ")[0]}` : null,
  ].filter(Boolean);
  const note = `Chat ${day}: ${bits.length ? bits.join("; ") : "nothing new yet"}`.slice(0, 240);

  return { facts, flags, draft, note, vinFits: !!f.vin && !!decoded && !!ad && !mismatch };
}

/** The tracker note with this chat's line: an older chat line is replaced, the owner's own words kept (500 max). */
export function noteWithChat(old: string, line: string): string {
  const own = old.split("\n").filter((l) => !/^Chat \d{4}-\d{2}-\d{2}:/.test(l)).join("\n").trim();
  const room = 500 - line.length - 1;
  return (own ? `${own.slice(0, Math.max(0, room))}\n${line}` : line).slice(0, 500);
}
