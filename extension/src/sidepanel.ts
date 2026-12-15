import { LENS_ORIGINS } from "@/lib/lens/sites";
import type { BreaksReport } from "@/lib/breaks/breaks";
import { getSettings, saveSettings, type Answer, type Badge, type ChatInfo, type FitLine, type Mode, type PageInfo, type Rating, type Settings } from "./shared";

/**
 * Lens's side panel (the toolbar button opens it). On a listing's own page: the car, its badges with their reasons,
 * each of his rules, and the buttons (VinVerdict's full free check, Open in VinVerdict, Not interested, Save to Auto
 * search). In a chat with a seller: what he's said, what doesn't add up and the next message (the chat copilot). On a
 * results page: the cars there that fit his rules, best first. Below: the settings.
 * Every word from a listing or the server is set as text, never as HTML.
 */

type Listing = Rating & { fit: FitLine[] };
type Item = { text: string; source: string; href: string | null };
type Check = {
  decision: "skip" | "closer-look" | "strong";
  decisionText: string;
  headlineText: string;
  by: "ai" | "code";
  reasons: string[];
  confirmed: Item[];
  assumptions: (Item & { why: string })[];
  todo: string[];
  changeMind: string[];
  corrected: string | null;
  note: string | null;
};

type ChatAnswer = {
  ad: { name: string | null; price: number | null; inSearch: boolean } | null;
  review: {
    facts: { label: string; value: string; from: "nhtsa" | "seller" | "missing" }[];
    flags: { tone: Badge["tone"]; text: string; quote: string | null }[];
    draft: string;
  };
  canSave: boolean;
  saved?: { status: string | null; quote: number | null; vin: boolean };
};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

/** A small element builder: children are elements or plain text (never HTML). */
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<Record<"class" | "href" | "type" | "role", string>> = {}, ...kids: (Node | string | null | false)[]) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (v != null) el.setAttribute(k, v);
  for (const k of kids) if (k) el.append(k);
  if (tag === "a") {
    el.setAttribute("target", "_blank");
    el.setAttribute("rel", "noopener noreferrer");
  }
  return el;
}

const safeHref = (u: string | null) => {
  try {
    return u && new URL(u).protocol === "https:" ? u : null;
  } catch {
    return null;
  }
};

const chip = (b: Pick<Badge, "tone" | "text">) => h("span", { class: `chip t-${b.tone}` }, b.text);

let settings: Settings;
let tabId: number | null = null;
let page: PageInfo | null = null;
let listing: Listing | null = null;
let tracked: string | null = null;
let inSearch = false;
type ModelPart = { group: string; words: string; usd: number };
type ModelAnswer = { price: number; low: number; high: number; base: number; parts: ModelPart[]; asIfMiles: number | null; metrics: { test: number; errorPct: number; hit: number; train: number }; trainedAt: string };
let priced: { answer: ModelAnswer | null; why: string | null } | null = null;
let breaks: BreaksReport | null = null;
let check: Check | null = null;
let busy: string | null = null;
let note: { bad: boolean; text: string } | null = null;
let chat: ChatAnswer | null = null;
type PhotoAnswer = { needsSql: boolean; read: number; skipped: number; failed: number; memory: number | null; compared: boolean; lines: { tone: Badge["tone"]; text: string; href: string | null }[] };
let photos: PhotoAnswer | "reading" | { error: string } | null = null;
type LookAnswer = { read: number; of: number; by: string; findings: { tone: Badge["tone"]; photo: number; title: string; text: string }[] };
let look: LookAnswer | "reading" | { error: string } | null = null;
let chatKey = "";

function ask<T>(op: "listing" | "check" | "track" | "photos" | "look", extra: { status?: string | null; photos?: string[] } = {}): Promise<Answer<T>> {
  return chrome.runtime.sendMessage({ type: "panel", op, u: page!.listing!.u, t: page!.listing!.t, ...extra });
}

function render() {
  const main = $("main");
  main.replaceChildren();
  if (!page) {
    main.append(h("p", { class: "muted" }, "Open a listing or a search on Facebook Marketplace, Craigslist, Autotrader, CarGurus, Cars.com, AutoTempest, TrueCar, OfferUp, CarMax or Carvana."));
    return;
  }
  if (page.chat) {
    main.append(chatView(page.chat));
    return;
  }
  if (page.problem && !page.listing) main.append(h("p", { class: "bad" }, page.problem));
  if (page.listing) main.append(listingView());
  else main.append(resultsView());
}

function listingView(): HTMLElement {
  const box = h("section");
  if (!listing) {
    box.append(h("p", { class: note?.bad ? "bad" : "muted" }, note?.text ?? "Reading this listing…"));
    return box;
  }
  const l = listing;
  box.append(
    h("h2", {}, l.name ?? "This car"),
    h("p", { class: "muted nums" }, [usd(l.price), l.miles != null ? `${l.miles.toLocaleString("en-US")} mi` : null].filter(Boolean).join(" · ")),
  );
  if (tracked) box.append(h("p", {}, chip({ tone: tracked === "passed" ? "info" : "good", text: tracked === "passed" ? "You marked it Not interested" : `Tracker: ${tracked}` })));
  if (l.badges.length) {
    box.append(h("h3", {}, "What VinVerdict sees"));
    box.append(h("ul", { class: "reasons" }, ...l.badges.map((b) => h("li", {}, chip(b), b.why))));
  }
  if (l.fit.length) {
    box.append(h("h3", {}, "Your rules"));
    const mark = { met: "✓", unmet: "✗", unknown: "?" } as const;
    const said = { met: "Met", unmet: "Broken", unknown: "Not known yet" } as const;
    box.append(h("ul", { class: "rules" }, ...l.fit.map((f) => h("li", {}, h("span", { class: `mark ${f.status}`, role: "img" }, mark[f.status]), h("span", {}, `${f.rule}: ${f.detail}`, h("span", { class: "muted" }, ` (${said[f.status]})`))))));
  }

  if (priced) box.append(modelView(priced));
  if (breaks) box.append(breaksView(breaks));
  box.append(photosView());

  const actions = h("div", { class: "actions" });
  const btn = (text: string, run: () => void, primary = false, label?: string) => {
    const b = h("button", { type: "button", class: primary ? "primary" : "" }, busy === label ? "Working…" : text);
    b.disabled = busy != null;
    b.addEventListener("click", run);
    return b;
  };
  if (!check) actions.append(btn("Run the full check (free, about 30 s)", runCheck, true, "check"));
  actions.append(btn("Open in VinVerdict", openInSite));
  actions.append(btn(tracked === "passed" ? "Undo Not interested" : "Not interested", () => track(tracked === "passed" ? null : "passed"), false, "passed"));
  if (!inSearch) actions.append(btn("Save to Auto search", () => track(null), false, "save"));
  box.append(actions);
  if (note) box.append(h("p", { class: note.bad ? "bad small" : "muted small", role: "status" }, note.text));
  if (check) box.append(checkView(check));
  return box;
}

/** The price model (lib/value/gbm): what cars like this ask, its tested range, and what moved the price. */
function modelView(p: { answer: ModelAnswer | null; why: string | null }): HTMLElement {
  const box = h("div");
  box.append(h("h3", {}, "Price model"));
  const a = p.answer;
  if (!a) {
    box.append(h("p", { class: "muted small" }, `No price from the model: ${p.why ?? "it can't price this car"}.`));
    return box;
  }
  const asking = listing?.price ?? null;
  const where = asking == null ? null : asking < a.low ? "under its range" : asking > a.high ? "over its range" : "inside its range";
  box.append(
    h("p", {}, h("b", { class: "nums" }, `${usd(a.low)}–${usd(a.high)}`), ` is what cars like this ask (middle ${usd(a.price)})${where ? `; this one asks ${usd(asking!)}, ${where}` : ""}.`),
  );
  if (a.parts.length) {
    box.append(h("ul", { class: "parts nums" }, ...a.parts.map((x) => h("li", {}, h("span", {}, `${x.group}: ${x.words}`), h("span", {}, `${x.usd >= 0 ? "+" : "−"}${usd(Math.abs(x.usd))}`)))));
    box.append(h("p", { class: "muted small" }, `Each line is what that fact moved the price from a typical listing (${usd(a.base)}).`));
  }
  if (a.asIfMiles != null && asking != null && listing?.miles != null && Math.abs(a.asIfMiles - listing.miles) >= 15_000) {
    box.append(h("p", { class: "small" }, `Its price fits a car like this with about ${a.asIfMiles.toLocaleString("en-US")} miles.`));
  }
  box.append(h("p", { class: "muted small" }, `Asking prices of clean-title listings, not sales. Learned from ${a.metrics.train.toLocaleString("en-US")} listings; on ${a.metrics.test} it never saw, it was off by ${a.metrics.errorPct.toFixed(1)}% in the middle case and ${Math.round(a.metrics.hit * 10)} in 10 asked inside their range. Trained ${a.trainedAt.slice(0, 10)}.`));
  return box;
}

/** What breaks next (lib/breaks): what owners of this hybrid's model year report to NHTSA, against its miles. */
function breaksView(r: BreaksReport): HTMLElement {
  const box = h("div");
  box.append(h("h3", {}, "What breaks next"));
  const tag = { now: "At its miles", ahead: "Coming up", past: "Behind it", unknown: null } as const;
  box.append(
    h("ul", { class: "breaks" }, ...r.items.slice(0, 3).map((i) => {
      const fix = i.bulletins.find((b) => b.fix) ?? i.bulletins[0];
      return h(
        "li",
        {},
        h("b", {}, i.part), i.detail ? ` (mostly ${i.detail})` : "", `: ${i.complaints} ${i.complaints === 1 ? "report" : "reports"}. `,
        tag[i.where] ? chip({ tone: i.where === "now" ? "warn" : "info", text: tag[i.where]! }) : null,
        h("span", { class: "small" }, ` ${i.whenText}`),
        fix ? h("span", { class: "small block" }, `${r.maker} ${fix.warranty ? "warranty extension" : "bulletin"} ${fix.id}${fix.date ? ` (${fix.date})` : ""}: ${fix.summary} ${fix.fix ? "Ask whether it was done." : "Ask the mechanic about it."}`) : null,
      );
    })),
  );
  box.append(h("p", { class: "muted small" }, `Owner complaints to NHTSA about the ${r.name} (hybrids only): counts of reports, not failure rates. Updated ${r.built}. `, h("a", { href: "https://www.nhtsa.gov/nhtsa-datasets-and-apis" }, "NHTSA's data")));
  return box;
}

/** The listing's photos against every photo VinVerdict has seen (lib/photos). */
function photosView(): HTMLElement {
  const box = h("div");
  box.append(h("h3", {}, "Photos"));
  const n = page?.listing?.photos.length ?? 0;
  if (!n) {
    box.append(h("p", { class: "muted small" }, "No photos found on this page yet (scroll through the gallery, then reopen the panel)."));
    return box;
  }
  if (photos == null || photos === "reading") {
    box.append(h("p", { class: "muted small" }, `Reading ${n} photo${n === 1 ? "" : "s"}…`));
    return box;
  }
  if ("error" in photos) {
    box.append(h("p", { class: "bad small" }, photos.error), lookView());
    return box;
  }
  const r = photos;
  const label = { bad: "Stop", warn: "Careful", good: "Good", info: "Note" } as const;
  if (r.lines.length) {
    box.append(h("ul", { class: "reasons" }, ...r.lines.map((l) => {
      const href = safeHref(l.href);
      return h("li", {}, chip({ tone: l.tone, text: label[l.tone] }), l.text, href ? h("span", { class: "small" }, " ", h("a", { href }, "Open that listing")) : null);
    })));
  } else if (r.compared && r.read) {
    box.append(h("p", { class: "small" }, `No other listing has these photos, among ${r.memory != null ? `the ${r.memory.toLocaleString("en-US")} ` : "the "}photos VinVerdict has seen.`));
  }
  if (r.needsSql) box.append(h("p", { class: "muted small" }, "The photo memory starts once supabase/migrations/20261216_photos.sql is run in Supabase (one time). Until then photos are read but not compared."));
  const notRead = r.skipped + r.failed;
  box.append(h("p", { class: "muted small" }, `${r.read} photo${r.read === 1 ? "" : "s"} fingerprinted${notRead ? `; ${notRead} not read (${r.skipped ? `${r.skipped} from a host Lens doesn't read` : ""}${r.skipped && r.failed ? ", " : ""}${r.failed ? `${r.failed} didn't load` : ""})` : ""}. Only fingerprints are kept, never the photos.`));
  box.append(lookView());
  return box;
}

/** "Look for damage in the photos": the free vision AI's read, limited to a fixed list of signs (lib/ai/photo-read). */
function lookView(): HTMLElement {
  const box = h("div", { class: "look" });
  if (look == null || (typeof look === "object" && "error" in look)) {
    const b = h("button", { type: "button" }, "Look for damage in the photos (free AI, about 20 s)");
    b.disabled = busy != null;
    b.addEventListener("click", runLook);
    box.append(b);
    if (look) box.append(h("p", { class: "bad small", role: "status" }, look.error));
    return box;
  }
  if (look === "reading") {
    box.append(h("p", { class: "muted small", role: "status" }, "The free AI is looking at the photos…"));
    return box;
  }
  const r = look;
  const label = { bad: "Stop", warn: "Look closer", good: "Good", info: "Note" } as const;
  if (r.findings.length) {
    box.append(h("ul", { class: "reasons" }, ...r.findings.map((f) => h("li", {}, chip({ tone: f.tone, text: label[f.tone] }), h("b", {}, f.title), " ", f.text))));
  } else {
    box.append(h("p", { class: "small" }, `No signs of repair, damage or water seen in ${r.read} photo${r.read === 1 ? "" : "s"}. Photos hide a lot: still look the car over in daylight and have a mechanic inspect it.`));
  }
  box.append(h("p", { class: "muted small" }, `Read by ${r.by} from ${r.read} of the listing's ${r.of} photo${r.of === 1 ? "" : "s"}; the photos weren't kept. What it sees is a reason to look, never proof.`));
  return box;
}

async function runLook() {
  const list = page?.listing?.photos ?? [];
  if (!list.length || busy) return;
  look = "reading";
  render();
  const r = await ask<LookAnswer>("look", { photos: list });
  look = r?.ok ? r.value : { error: r?.error ?? "The photos weren't read. Try again." };
  render();
}

async function readPhotos() {
  const list = page?.listing?.photos ?? [];
  if (!list.length) return;
  photos = "reading";
  render();
  const r = await ask<PhotoAnswer>("photos", { photos: list });
  photos = r?.ok ? r.value : { error: r?.error ?? "The photos weren't read. Reopen the panel to try again." };
  render();
}

function checkView(c: Check): HTMLElement {
  const box = h("div");
  box.append(h("div", { class: `decision ${c.decision}` }, h("b", {}, c.decisionText), c.headlineText));
  if (c.corrected) box.append(h("p", { class: "muted small" }, c.corrected));
  if (c.reasons.length) box.append(h("h3", {}, "Why"), h("ul", { class: "list" }, ...c.reasons.map((r) => h("li", {}, r))));
  const item = (i: Item, why?: string) => {
    const href = safeHref(i.href);
    return h("li", {}, i.text, h("span", { class: "muted small" }, " — ", href ? h("a", { href }, i.source) : i.source, why ? `. Assumed: ${why}` : ""));
  };
  if (c.confirmed.length) box.append(h("h3", {}, "Confirmed"), h("ul", { class: "list" }, ...c.confirmed.map((i) => item(i))));
  if (c.assumptions.length) box.append(h("h3", {}, "Assumed, not confirmed"), h("ul", { class: "list" }, ...c.assumptions.map((i) => item(i, i.why))));
  if (c.todo.length) box.append(h("h3", {}, "Still to do"), h("ul", { class: "list" }, ...c.todo.map((t) => h("li", {}, t))));
  if (c.changeMind.length) box.append(h("h3", {}, "What would change it"), h("ul", { class: "list" }, ...c.changeMind.map((t) => h("li", {}, t))));
  box.append(h("p", { class: "muted small" }, c.by === "ai" ? "Written by a free AI model from these facts; VinVerdict's code checked every claim and holds the decision to fixed limits." : "Built by VinVerdict's code from these facts (the free AI analyst didn't answer in time)."));
  if (c.note) box.append(h("p", { class: "muted small" }, c.note));
  return box;
}

/** The seller chat copilot: what he's said, what doesn't add up, the next message, Save to tracker. */
function chatView(info: ChatInfo): HTMLElement {
  const box = h("section");
  if (!info.seller.trim() && !info.mine.trim()) {
    box.append(h("p", { class: "muted" }, "Open a chat with a seller: Lens reads the messages on screen and drafts your next one."));
    return box;
  }
  if (!chat) {
    box.append(h("p", { class: note?.bad ? "bad" : "muted" }, note?.text ?? "Reading this chat…"));
    return box;
  }
  const c = chat;
  box.append(h("h2", {}, c.ad?.name ?? "Chat with a seller"));
  if (c.ad?.price != null) box.append(h("p", { class: "muted nums" }, `The ad asks ${usd(c.ad.price)}`));
  if (!c.ad) box.append(h("p", { class: "muted small" }, "VinVerdict can't tell which car this chat is about (no link to the listing on screen), so nothing is compared with the ad."));

  box.append(h("h3", {}, "What he's told you"));
  const from = { nhtsa: "NHTSA record", seller: "his word", missing: "" } as const;
  box.append(h("ul", { class: "list" }, ...c.review.facts.map((f) => h("li", { class: f.from === "missing" ? "muted" : "" }, h("b", {}, `${f.label}: `), f.value, f.from === "nhtsa" ? h("span", { class: "muted small" }, ` (${from.nhtsa})`) : null))));

  if (c.review.flags.length) {
    box.append(h("h3", {}, "What VinVerdict sees"));
    const label = { bad: "Stop", warn: "Careful", good: "Good", info: "Note" } as const;
    box.append(h("ul", { class: "reasons" }, ...c.review.flags.map((f) => h("li", {}, chip({ tone: f.tone, text: label[f.tone] }), f.text, f.quote ? h("span", { class: "quote" }, `“${f.quote}”`) : null))));
  }

  box.append(h("h3", {}, "Your next message"));
  const draft = h("p", { class: "draft" }, c.review.draft);
  box.append(draft);
  const actions = h("div", { class: "actions" });
  const copy = h("button", { type: "button", class: "primary" }, "Copy message");
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(c.review.draft);
      note = { bad: false, text: "Copied. Paste it into the chat and send it yourself." };
    } catch {
      note = { bad: true, text: "Couldn't copy: select the message and copy it." };
    }
    render();
  });
  actions.append(copy);
  if (c.canSave) {
    const save = h("button", { type: "button" }, busy === "chat-save" ? "Saving…" : "Save to tracker");
    save.disabled = busy != null;
    save.addEventListener("click", saveChat);
    actions.append(save);
  }
  box.append(actions);
  if (note) box.append(h("p", { class: note.bad ? "bad small" : "muted small", role: "status" }, note.text));
  box.append(h("p", { class: "muted small" }, "Read from the messages on screen. What he says stays his word until the title in your hands and a history report confirm it. Lens never sends a message for you."));
  return box;
}

async function askChat(save: boolean): Promise<Answer<ChatAnswer>> {
  const c = page!.chat!;
  return chrome.runtime.sendMessage({ type: "panel", op: "chat", u: c.u, t: c.t, seller: c.seller, mine: c.mine, save });
}

async function saveChat() {
  busy = "chat-save";
  render();
  const r = await askChat(true);
  busy = null;
  if (r?.ok) {
    chat = r.value;
    const s = r.value.saved;
    note = { bad: false, text: `Saved to the car's tracker${s?.status ? ` (${s.status === "replied" ? "Replied" : s.status})` : ""}${s?.quote ? `, his price ${usd(s.quote)}` : ""}${s?.vin ? ", and the VIN he sent is now on the car in Auto search" : ""}.` };
  } else note = { bad: true, text: r?.error ?? "Couldn't save it. Try again." };
  render();
}

function resultsView(): HTMLElement {
  const box = h("section");
  const cards = page!.cards.filter((c) => c.name);
  if (!cards.length) {
    box.append(h("p", { class: "muted" }, "No car listings checked on this page yet. Scroll the results, or open one listing."));
    return box;
  }
  const fits = cards.filter((c) => !c.dim);
  const rank = (c: Rating) => (c.badges.some((b) => b.tone === "bad") ? 3 : c.badges.some((b) => b.tone === "warn") ? 2 : c.badges.some((b) => b.tone === "good") ? 0 : 1);
  fits.sort((a, b) => rank(a) - rank(b) || a.price - b.price);
  box.append(h("p", { class: "muted" }, `${cards.length} car${cards.length === 1 ? "" : "s"} checked on this page; ${cards.length - fits.length} break your rules${settings.mode === "hide" ? " (hidden)" : settings.mode === "dim" ? " (dimmed)" : ""}.`));
  if (!fits.length) return box;
  box.append(h("h3", {}, "The ones that fit your rules, best first"));
  box.append(
    h("ul", { class: "cars" }, ...fits.slice(0, 25).map((c) => {
      const href = safeHref(c.u);
      return h("li", {}, href ? h("a", { href }, c.name!) : c.name!, h("div", { class: "muted small nums" }, [usd(c.price), c.miles != null ? `${c.miles.toLocaleString("en-US")} mi` : null].filter(Boolean).join(" · ")), h("div", {}, ...c.badges.slice(0, 2).map(chip)));
    })),
  );
  return box;
}

async function runCheck() {
  busy = "check";
  note = { bad: false, text: "VinVerdict is reading the VIN with NHTSA and asking its free AI analyst…" };
  render();
  const r = await ask<{ check: Check }>("check");
  busy = null;
  if (r?.ok) {
    check = r.value.check;
    note = null;
  } else note = { bad: true, text: r?.error ?? "The check didn't answer. Try again." };
  render();
}

async function track(status: "passed" | null) {
  busy = status ?? "save";
  render();
  const r = await ask<{ tracked: string | null; inSearch: boolean }>("track", { status });
  busy = null;
  if (r?.ok) {
    tracked = r.value.tracked;
    inSearch = r.value.inSearch;
    note = { bad: false, text: status === "passed" ? "Marked Not interested: it won't show in Auto search's picks or alerts, and Lens dims it." : "Saved to Auto search." };
  } else note = { bad: true, text: r?.error ?? "Couldn't save it. Try again." };
  render();
}

function openInSite() {
  if (!page?.listing) return;
  chrome.tabs.create({ url: `${settings.base}/#check=${encodeURIComponent(page.listing.t.slice(0, 3_000))}` });
}

/** What's on the active tab, asked of its content script (none: not a listing site). */
async function load() {
  // sidepanel.html?tab=<id> shows one given tab (the browser tests open the panel as a page of its own).
  const pinned = Number(new URLSearchParams(location.search).get("tab"));
  const [tab] = Number.isInteger(pinned) && pinned > 0 ? [{ id: pinned }] : await chrome.tabs.query({ active: true, currentWindow: true });
  const id = tab?.id ?? null;
  let info: PageInfo | null = null;
  if (id != null) {
    try {
      info = (await chrome.tabs.sendMessage(id, { type: "page" })) as PageInfo;
    } catch {
      info = null;
    }
  }
  const same = id === tabId && info?.listing?.u === page?.listing?.u && info?.chat?.u === page?.chat?.u;
  tabId = id;
  page = info;
  if (!same) {
    listing = null;
    check = null;
    note = null;
    tracked = null;
    inSearch = false;
    chat = null;
    chatKey = "";
    photos = null;
    look = null;
    priced = null;
    breaks = null;
  }
  // A chat is read again when its messages change (a new reply), never more.
  const key = page?.chat ? `${page.chat.u}|${page.chat.seller}|${page.chat.mine}` : "";
  if (page?.chat && key !== chatKey && (page.chat.seller.trim() || page.chat.mine.trim())) {
    chatKey = key;
    render();
    const r = await askChat(false);
    if (r?.ok) chat = r.value;
    else note = { bad: true, text: r?.error ?? "VinVerdict didn't answer." };
  }
  render();
  if (page?.listing && !same) {
    const r = await ask<{ rating: Listing; tracked: string | null; inSearch: boolean; model: { answer: ModelAnswer | null; why: string | null } | null; breaks?: BreaksReport | null }>("listing");
    if (r?.ok) {
      listing = r.value.rating;
      priced = r.value.model;
      breaks = r.value.breaks ?? null;
      tracked = r.value.tracked;
      inSearch = r.value.inSearch;
    } else note = { bad: true, text: r?.error ?? "VinVerdict didn't answer." };
    render();
    if (r?.ok) readPhotos();
  }
}

async function hello() {
  const who = $("who");
  const r = (await chrome.runtime.sendMessage({ type: "hello" })) as Answer<{ email: string | null }>;
  who.replaceChildren();
  if (r?.ok) {
    who.className = "muted small";
    who.textContent = `Logged in to VinVerdict${r.value.email ? ` as ${r.value.email}` : ""}.`;
  } else {
    who.className = "bad small";
    who.append(r?.login ? "Not logged in to VinVerdict in this browser. " : `${r?.error ?? "VinVerdict didn't answer."} `);
    if (r?.login) who.append(h("a", { href: `${settings.base}/login` }, "Log in"), " (with your authenticator code), then reload the listing.");
  }
}

async function main() {
  settings = await getSettings();
  const on = $<HTMLInputElement>("on");
  on.checked = settings.on;
  for (const r of document.querySelectorAll<HTMLInputElement>("input[name=mode]")) r.checked = r.value === settings.mode;
  const base = $<HTMLSelectElement>("base");
  for (const o of LENS_ORIGINS) {
    const opt = h("option", {}, o === LENS_ORIGINS[0] ? "VinVerdict (vinverdict.vercel.app)" : "This PC, for testing (localhost:3000)");
    opt.value = o;
    opt.selected = o === settings.base;
    base.append(opt);
  }
  const save = async (patch: Partial<Settings>) => {
    settings = { ...settings, ...patch };
    await saveSettings(settings);
  };
  on.addEventListener("change", () => save({ on: on.checked }));
  for (const r of document.querySelectorAll<HTMLInputElement>("input[name=mode]")) r.addEventListener("change", () => r.checked && save({ mode: r.value as Mode }).then(() => setTimeout(load, 900)));
  base.addEventListener("change", () => save({ base: base.value as Settings["base"] }).then(hello));

  hello();
  load();
  chrome.tabs.onActivated.addListener(() => load());
  chrome.tabs.onUpdated.addListener((id, change) => id === tabId && change.status === "complete" && setTimeout(load, 1_500));
  // A results page keeps finding cars as it scrolls, and a chat gets new messages: refreshed while the panel is open.
  setInterval(() => page && !page.listing && busy == null && load(), 4_000);
}

main();
