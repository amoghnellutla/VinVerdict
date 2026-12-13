import { LISTING_LINK } from "@/lib/deal/listing-link";

/**
 * The listing cards on the page, found the same way as the Collect bookmark and the PC collector
 * (lib/deal/collect.ts SOURCE): a listing is kept by its address without the query, and its card is the nearest box
 * around the link that has a price and holds no other listing. Lens also keeps the card's element, to put the badge on.
 */

export type FoundCard = { u: string; t: string; el: HTMLElement };

/** A card's first photo (its thumbnail): an https picture at least 48 px across, or null. */
export function cardPhoto(el: HTMLElement): string | null {
  for (const img of el.querySelectorAll<HTMLImageElement>("img")) {
    const src = img.currentSrc || img.src;
    const r = img.getBoundingClientRect();
    if (src.startsWith("https://") && r.width >= 48 && r.height >= 48) return src;
  }
  return null;
}

/**
 * A listing page's own photos, in page order (the main photo first): https pictures at least 48 px across, not round
 * (a seller's avatar), not inside a link to another listing ("similar listings" further down) and not in the site's
 * header. At most 12.
 */
export function listingPhotos(doc: Document, own: string): string[] {
  const out: string[] = [];
  for (const img of doc.querySelectorAll<HTMLImageElement>("img")) {
    if (out.length >= 12) break;
    const src = img.currentSrc || img.src;
    if (!src.startsWith("https://") || out.includes(src)) continue;
    const r = img.getBoundingClientRect();
    if (r.width < 48 || r.height < 48) continue;
    if (img.closest('header, nav, [role="banner"], [role="navigation"]')) continue;
    if (parseFloat(getComputedStyle(img).borderRadius) >= Math.min(r.width, r.height) / 2 - 1) continue;
    const a = img.closest<HTMLAnchorElement>("a[href]");
    if (a && RE.test(a.href) && key(a) !== own) continue;
    out.push(src);
  }
  return out;
}

const RE = new RegExp(LISTING_LINK, "i");
const key = (a: { origin: string; pathname: string }) => a.origin + a.pathname;

function holdsAnother(el: Element, own: string): boolean {
  for (const a of el.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    if (RE.test(a.href) && key(a) !== own) return true;
  }
  return false;
}

/** Cards not seen before (`seen` holds addresses already sent), up to `max`. */
export function findCards(root: ParentNode, seen: Set<string>, max = 80): FoundCard[] {
  const out: FoundCard[] = [];
  const here = new Set<string>();
  for (const a of root.querySelectorAll<HTMLAnchorElement>("a[href]")) {
    if (out.length >= max) break;
    if (!RE.test(a.href)) continue;
    const u = key(a);
    if (seen.has(u) || here.has(u)) continue;
    let el: HTMLElement | null = a;
    let card: HTMLElement | null = null;
    let t = "";
    for (let up = 0; up < 8 && el; up++) {
      if (up > 0 && holdsAnother(el, u)) break;
      t = (el.innerText || "").replace(/\s+\n/g, "\n").trim();
      if (/\$\s?\d/.test(t) && t.length > 15) {
        card = el;
        break;
      }
      el = el.parentElement;
    }
    if (!card) continue;
    here.add(u);
    t = t.split("\n").filter((x) => /[A-Za-z0-9$]/.test(x)).join("\n");
    out.push({ u, t: t.slice(0, 400), el: card });
  }
  return out;
}
