import { LISTING_LINK } from "@/lib/deal/listing-link";

/**
 * The listing cards on the page, found the same way as the Collect bookmark and the PC collector
 * (lib/deal/collect.ts SOURCE): a listing is kept by its address without the query, and its card is the nearest box
 * around the link that has a price and holds no other listing. Lens also keeps the card's element, to put the badge on.
 */

export type FoundCard = { u: string; t: string; el: HTMLElement };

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
