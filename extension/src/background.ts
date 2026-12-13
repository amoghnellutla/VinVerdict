import { LENS_HEADER } from "@/lib/lens/sites";
import { getSettings, type Answer, type HelloAsk, type PanelAsk, type RateAsk, type Rating, type RememberAsk } from "./shared";

/**
 * Lens's service worker: the only part that talks to VinVerdict. Content scripts hand it the cards on a page; it asks
 * /api/lens with the owner's own VinVerdict login (Chrome sends the site's cookie for an extension that has the site
 * in its host permissions) and keeps each card's answer for 15 minutes, so scrolling back up asks nothing again.
 * Only this extension's own scripts are answered, and only VinVerdict's own addresses are ever called.
 */

const KEEP_MS = 15 * 60_000;
const cache = new Map<string, { at: number; r: Rating }>();

async function call<T>(body: unknown): Promise<Answer<T>> {
  const { base } = await getSettings();
  try {
    const res = await fetch(`${base}/api/lens`, {
      method: "POST",
      credentials: "include",
      headers: { "content-type": "application/json", [LENS_HEADER]: "1" },
      body: JSON.stringify(body),
    });
    if (res.status === 401) return { ok: false, error: "Log in to VinVerdict in this browser (with your authenticator code), then reload this page.", login: true };
    const j = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    if (!res.ok || !j) return { ok: false, error: j?.error ?? `VinVerdict answered ${res.status}.` };
    return { ok: true, value: j };
  } catch {
    return { ok: false, error: "VinVerdict couldn't be reached. Check the connection." };
  }
}

async function rate(ask: RateAsk): Promise<Answer<Rating[]>> {
  const now = Date.now();
  for (const [u, c] of cache) if (now - c.at > KEEP_MS) cache.delete(u);
  const have = ask.items.flatMap((i) => (cache.has(i.u) ? [cache.get(i.u)!.r] : []));
  const need = ask.items.filter((i) => !cache.has(i.u)).slice(0, 80);
  if (!need.length) return { ok: true, value: have };
  const r = await call<{ cards: Rating[] }>({ op: "rate", from: ask.from, items: need });
  if (!r.ok) return r;
  for (const card of r.value.cards) cache.set(card.u, { at: now, r: card });
  return { ok: true, value: [...have, ...r.value.cards] };
}

// Thumbnails already sent to the photo memory (this browser session): each listing's photo is sent once.
const remembered = new Set<string>();

chrome.runtime.onMessage.addListener((msg: RateAsk | HelloAsk | PanelAsk | RememberAsk, sender, send) => {
  if (sender.id !== chrome.runtime.id) return false;
  if (msg?.type === "rate" && typeof msg.from === "string" && Array.isArray(msg.items)) {
    rate(msg).then(send);
    return true;
  }
  if (msg?.type === "remember" && Array.isArray(msg.items)) {
    const items = msg.items.filter((x) => typeof x?.u === "string" && typeof x?.i === "string" && !remembered.has(x.u)).slice(0, 40);
    for (const x of items) remembered.add(x.u);
    if (items.length) call({ op: "remember", items }).then(send);
    else send({ ok: true });
    return true;
  }
  if (msg?.type === "hello") {
    call<{ email: string | null }>({ op: "hello" }).then(send);
    return true;
  }
  // The side panel's asks (a listing's answer, the full check, the tracker): only from Lens's own pages, never from a
  // content script running inside a site.
  if (msg?.type === "panel" && sender.url?.startsWith(chrome.runtime.getURL(""))) {
    if (msg.op === "chat") {
      call({ op: "chat", u: msg.u, t: msg.t, seller: msg.seller, mine: msg.mine, save: msg.save === true }).then(send);
      return true;
    }
    if (["listing", "check", "track", "photos", "look"].includes(msg.op)) {
      call({ op: msg.op, u: msg.u, t: msg.t, status: msg.status, photos: msg.photos }).then(send);
      return true;
    }
  }
  return false;
});

// The toolbar button opens the side panel (Lens's answers and its settings).
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});

// A new setting (address, mode) starts fresh.
chrome.storage.onChanged.addListener(() => cache.clear());
