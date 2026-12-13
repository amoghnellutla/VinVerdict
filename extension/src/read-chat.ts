import { LISTING_LINK } from "@/lib/deal/listing-link";
import type { ChatInfo } from "./shared";

/**
 * A chat thread on a listing site (Facebook's Messenger and Marketplace inbox, OfferUp's inbox): the messages on
 * screen, split into the seller's and the owner's by side (chat apps put your own messages on the right), plus the
 * listing the thread is about (the link to it in the thread's header) and the header's words.
 *
 * Read only when the side panel asks, and only what's rendered on screen: nothing is scrolled, clicked or typed.
 */

const CHAT_PATH = /^\/(?:messages|marketplace\/t|marketplace\/inbox|inbox|messaging)(?:\/|$)/i;
const OWN = new RegExp(LISTING_LINK, "i");

export function readChat(doc: Document = document, loc: Location = location): ChatInfo | null {
  if (!CHAT_PATH.test(loc.pathname)) return null;
  const root = doc.querySelector<HTMLElement>('[role="main"]') ?? doc.body;
  const box = root.getBoundingClientRect();
  if (!box.width) return null;
  const mid = box.left + box.width / 2;
  // Centered lines are the site's own notes ("You started this chat", dates), not anyone's message.
  const dead = box.width * 0.06;
  // The listing the thread is about: the first link to a listing in it, and the header's words.
  const link = [...root.querySelectorAll<HTMLAnchorElement>("a[href]")].find((a) => OWN.test(a.href));
  let u: string | null = null;
  if (link) {
    try {
      const url = new URL(link.href);
      u = `${url.origin}${url.pathname}`;
    } catch {
      u = null;
    }
  }
  const heading = root.querySelector<HTMLElement>('h1, h2, [role="heading"]');
  const head = [link?.innerText, heading?.innerText].map((x) => (x ?? "").trim()).filter(Boolean).join("\n").slice(0, 400);

  const seller: string[] = [];
  const mine: string[] = [];
  const skip = '[contenteditable="true"], [role="textbox"], [role="navigation"], [role="banner"], [role="heading"], h1, h2, h3, a, button';
  for (const el of root.querySelectorAll<HTMLElement>('div[dir="auto"], span[dir="auto"]')) {
    if (el.querySelector('[dir="auto"]') || el.closest(skip)) continue;
    const t = (el.innerText || el.textContent || "").trim();
    if (!t || t.length > 2_000) continue;
    // The header's words repeated outside a link (the listing's title and price) are the ad, not his message.
    if (t.length > 3 && head.includes(t)) continue;
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) continue;
    const c = r.left + r.width / 2;
    if (Math.abs(c - mid) < dead) continue;
    (c > mid ? mine : seller).push(t);
  }
  // The newest messages matter most: the end is kept when a long thread is cut.
  const join = (xs: string[], max: number) => xs.join("\n").slice(-max);
  return { u, t: head, seller: join(seller, 8_000), mine: join(mine, 4_000) };
}
