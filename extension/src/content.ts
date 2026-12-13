import { LISTING_LINK } from "@/lib/deal/listing-link";
import { cardPhoto, findCards, listingPhotos, type FoundCard } from "./find-cards";
import { readChat } from "./read-chat";
import { getSettings, type Answer, type Badge, type PageInfo, type Rating, type RememberAsk, type Settings } from "./shared";

/**
 * Lens on a listing site: finds the cards on the page as it scrolls, asks VinVerdict about the new ones (through the
 * service worker) and puts a small badge on each. A car that breaks his rules is dimmed or hidden, as he chose.
 *
 * The badge lives in a closed Shadow DOM, so the site's styles can't change it and it can't change the site; every
 * word in it is set as text (textContent), never as HTML, so nothing from a listing can run here.
 */

const TONE: Record<Badge["tone"], [string, string]> = {
  good: ["#1d7a45", "#e2f3e8"],
  warn: ["#8a5a00", "#fbf0dc"],
  bad: ["#b3261e", "#fde8e6"],
  info: ["#1d4fa8", "#e3ecfb"],
};

// The badge row sits in the card's own flow, under its photo and words: sites lay their price tags, hearts and
// "Sponsored" labels over the top of the photo, so a row at the bottom covers none of them.
// The reasons open in a popover (the page's top layer), so a card's own clipping can't cut them off.
const CSS = `
:host{all:initial;display:block;position:relative;z-index:2147483000}
.box{display:flex;flex-wrap:wrap;gap:4px;padding:5px 6px 6px;font:700 12px/1.25 system-ui,-apple-system,"Segoe UI",sans-serif;cursor:help;outline:none}
.box:focus-visible{outline:2px solid #1d4fa8;outline-offset:-2px;border-radius:6px}
.chip{display:inline-flex;align-items:center;padding:3px 6px;border-radius:4px;white-space:nowrap}
.mark{background:#0b0f12;color:#fff;padding:3px 5px;letter-spacing:.02em}
.why{margin:0;inset:auto;position:fixed;width:max-content;max-width:min(320px,calc(100vw - 16px));background:#0b0f12;color:#fff;border:0;font:400 13px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif;padding:9px 11px;border-radius:6px;box-shadow:0 6px 18px rgba(0,0,0,.35)}
.why p{margin:0 0 6px}.why p:last-child{margin:0}.why b{font-weight:700}
`;

const HOST = "data-vv-lens";
const VEIL = "data-vv-veil";
const state = { settings: null as Settings | null, ratings: new Map<string, Rating>(), asked: new Set<string>(), problem: null as string | null };

function chip(b: Pick<Badge, "tone" | "text">): HTMLElement {
  const el = document.createElement("span");
  el.className = "chip";
  el.style.color = TONE[b.tone][0];
  el.style.background = TONE[b.tone][1];
  el.textContent = b.text;
  return el;
}

/** The page's background behind the card is dark (Facebook's dark mode): the veil darkens instead of whitening. */
function darkBehind(el: HTMLElement): boolean {
  for (let n: HTMLElement | null = el; n; n = n.parentElement) {
    const m = getComputedStyle(n).backgroundColor.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?/);
    if (m && (m[4] === undefined || Number(m[4]) > 0.5)) return 0.2126 * Number(m[1]) + 0.7152 * Number(m[2]) + 0.0722 * Number(m[3]) < 110;
  }
  return false;
}

function restore(card: HTMLElement) {
  card.querySelectorAll(`:scope > [${HOST}], :scope > [${VEIL}]`).forEach((n) => n.remove());
  if (card.dataset.vvStyle != null) {
    if (card.dataset.vvStyle) card.setAttribute("style", card.dataset.vvStyle);
    else card.removeAttribute("style");
    delete card.dataset.vvStyle;
  }
}

function apply(card: FoundCard, r: Rating, s: Settings) {
  const el = card.el;
  el.dataset.vvCard = card.u;
  restore(el);
  const dimmed = !!r.dim && s.mode !== "badges";
  // A broken rule already has its own red badge (over the limit, not on the list, branded title, accident); only a car
  // he passed on needs one added.
  const passed = dimmed && r.dim!.startsWith("You passed");
  const shown: Badge[] = passed ? [{ tone: "info", text: "Passed", why: r.dim! }, ...r.badges] : r.badges;
  if (!shown.length && !dimmed) return;
  el.dataset.vvStyle = el.getAttribute("style") ?? "";
  if (dimmed && s.mode === "hide") {
    el.style.display = "none";
    return;
  }
  const cs = getComputedStyle(el);
  if (cs.position === "static") el.style.position = "relative";

  if (dimmed) {
    // A veil over the card, under the badge row: the badge stays readable, the car steps back. Pointing at it lifts it.
    const veil = document.createElement("div");
    veil.setAttribute(VEIL, "");
    veil.style.cssText = `position:absolute;inset:0;z-index:2147482000;pointer-events:none;transition:opacity .15s;background:${darkBehind(el) ? "rgba(0,0,0,.62)" : "rgba(255,255,255,.66)"}`;
    el.append(veil);
    if (!el.dataset.vvHover) {
      el.dataset.vvHover = "1";
      el.addEventListener("mouseenter", () => el.querySelector<HTMLElement>(`:scope > [${VEIL}]`)?.style.setProperty("opacity", "0"));
      el.addEventListener("mouseleave", () => el.querySelector<HTMLElement>(`:scope > [${VEIL}]`)?.style.setProperty("opacity", "1"));
    }
  }

  const host = document.createElement("div");
  host.setAttribute(HOST, "");
  // In a card laid out as one row that can't wrap, a row of its own would squeeze the photo: the badge goes in the
  // bottom-right corner instead. Everywhere else it takes a full row under the card's content.
  const oneRow = cs.display.includes("flex") && cs.flexDirection.startsWith("row") && cs.flexWrap === "nowrap";
  host.style.cssText = oneRow ? "position:absolute;bottom:2px;right:2px" : "flex:0 0 100%;grid-column:1/-1;order:99;width:100%";
  const root = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = CSS;
  const box = document.createElement("div");
  box.className = "box";
  box.tabIndex = 0;
  box.setAttribute("role", "button");
  box.setAttribute("aria-label", `VinVerdict: ${shown.map((b) => b.text).join(", ")}. Show why.`);
  const mark = document.createElement("span");
  mark.className = "chip mark";
  mark.textContent = "VV";
  box.append(mark, ...shown.slice(0, 2).map(chip));
  if (shown.length > 2) box.append(chip({ tone: "info", text: `+${shown.length - 2}` }));

  const why = document.createElement("div");
  why.className = "why";
  why.setAttribute("popover", "manual");
  why.setAttribute("role", "tooltip");
  for (const b of [...(r.name ? [{ text: r.name, why: "" }] : []), ...shown]) {
    const p = document.createElement("p");
    if (b.why) {
      const t = document.createElement("b");
      t.textContent = `${b.text}: `;
      p.append(t, b.why);
    } else p.textContent = b.text;
    why.append(p);
  }
  const open = () => {
    if (!box.isConnected) return;
    why.showPopover();
    const at = box.getBoundingClientRect();
    const w = why.getBoundingClientRect();
    why.style.left = `${Math.max(8, Math.min(at.left, innerWidth - w.width - 8))}px`;
    why.style.top = `${at.bottom + w.height + 12 > innerHeight ? Math.max(8, at.top - w.height - 6) : at.bottom + 4}px`;
  };
  const close = () => why.matches(":popover-open") && why.hidePopover();
  box.addEventListener("mouseenter", open);
  box.addEventListener("mouseleave", close);
  box.addEventListener("focus", open);
  box.addEventListener("blur", close);
  box.addEventListener("keydown", (e) => e.key === "Escape" && close());
  // A click on the badge stays on the badge (the card around it is a link): it opens the reasons on a touch screen.
  box.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (why.matches(":popover-open")) close();
    else open();
  });
  root.append(style, box, why);
  el.append(host);
}

let timer: number | undefined;
function soon() {
  clearTimeout(timer);
  timer = window.setTimeout(scan, 700);
}

async function scan() {
  const s = state.settings;
  if (!s?.on) return;
  const cards = findCards(document, new Set(), 600);
  // Cards already answered: put the badge back if the site re-drew the card (Facebook does as it scrolls).
  for (const c of cards) {
    const r = state.ratings.get(c.u);
    if (r && !(c.el.dataset.vvCard === c.u && (c.el.querySelector(`:scope > [${HOST}]`) || c.el.style.display === "none"))) apply(c, r, s);
  }
  const fresh = cards.filter((c) => !state.asked.has(c.u)).slice(0, 80);
  if (!fresh.length) return;
  for (const c of fresh) state.asked.add(c.u);
  const answer = (await chrome.runtime.sendMessage({ type: "rate", from: location.hostname, items: fresh.map(({ u, t }) => ({ u, t })) })) as Answer<Rating[]> | undefined;
  if (!answer?.ok) {
    state.problem = answer?.error ?? "Lens couldn't get an answer.";
    // Asked again on the next change once the problem is fixed (logging in, the connection).
    for (const c of fresh) state.asked.delete(c.u);
    return;
  }
  state.problem = null;
  for (const r of answer.value) state.ratings.set(r.u, r);
  // The photo memory grows as he browses: the thumbnails of the cars VinVerdict could read (no answer needed).
  const items = fresh.flatMap((c) => {
    const i = state.ratings.get(c.u)?.name ? cardPhoto(c.el) : null;
    return i ? [{ u: c.u, t: c.t, i }] : [];
  });
  if (items.length) chrome.runtime.sendMessage({ type: "remember", from: location.hostname, items } satisfies RememberAsk).catch(() => {});
  for (const c of fresh) {
    const r = state.ratings.get(c.u);
    if (r) apply(c, r, s);
  }
}

function clearAll() {
  for (const el of document.querySelectorAll<HTMLElement>("[data-vv-card]")) {
    restore(el);
    delete el.dataset.vvCard;
  }
}

// The side panel asks what's on this page: the cars answered, the listing itself when this is a listing's own page
// (its whole text, as the collector reads an opened listing), and the messages when it's a chat with a seller.
const OWN = new RegExp(LISTING_LINK, "i");
chrome.runtime.onMessage.addListener((msg: { type?: string }, sender, send) => {
  if (sender.id !== chrome.runtime.id || msg?.type !== "page") return false;
  const info: PageInfo = {
    cards: [...state.ratings.values()],
    problem: state.problem,
    listing: OWN.test(location.href) ? { u: location.origin + location.pathname, t: (document.body.innerText || "").slice(0, 6_000), photos: listingPhotos(document, location.origin + location.pathname) } : null,
    chat: readChat(),
  };
  send(info);
  return false;
});

chrome.storage.onChanged.addListener(async () => {
  state.settings = await getSettings();
  clearAll();
  scan();
});

(async () => {
  state.settings = await getSettings();
  scan();
  new MutationObserver((list) => {
    // Our own badges going in don't count as the page changing.
    if (list.every((m) => [...m.addedNodes].every((n) => n instanceof Element && (n.hasAttribute(HOST) || n.hasAttribute(VEIL))))) return;
    soon();
  }).observe(document.body, { childList: true, subtree: true });
})();
