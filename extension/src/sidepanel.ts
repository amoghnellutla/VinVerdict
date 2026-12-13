import { LENS_ORIGINS } from "@/lib/lens/sites";
import { getSettings, saveSettings, type Answer, type Badge, type FitLine, type Mode, type PageInfo, type Rating, type Settings } from "./shared";

/**
 * Lens's side panel (the toolbar button opens it). On a listing's own page: the car, its badges with their reasons,
 * each of his rules, and the buttons (VinVerdict's full free check, Open in VinVerdict, Not interested, Save to Auto
 * search). On a results page: the cars there that fit his rules, best first. Below: the settings.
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
let check: Check | null = null;
let busy: string | null = null;
let note: { bad: boolean; text: string } | null = null;

function ask<T>(op: "listing" | "check" | "track", extra: { status?: string | null } = {}): Promise<Answer<T>> {
  return chrome.runtime.sendMessage({ type: "panel", op, u: page!.listing!.u, t: page!.listing!.t, ...extra });
}

function render() {
  const main = $("main");
  main.replaceChildren();
  if (!page) {
    main.append(h("p", { class: "muted" }, "Open a listing or a search on Facebook Marketplace, Craigslist, Autotrader, CarGurus, Cars.com, AutoTempest, TrueCar, OfferUp, CarMax or Carvana."));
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
  const same = id === tabId && info?.listing?.u === page?.listing?.u;
  tabId = id;
  page = info;
  if (!same) {
    listing = null;
    check = null;
    note = null;
    tracked = null;
    inSearch = false;
  }
  render();
  if (page?.listing && !same) {
    const r = await ask<{ rating: Listing; tracked: string | null; inSearch: boolean }>("listing");
    if (r?.ok) {
      listing = r.value.rating;
      tracked = r.value.tracked;
      inSearch = r.value.inSearch;
    } else note = { bad: true, text: r?.error ?? "VinVerdict didn't answer." };
    render();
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
  // A results page keeps finding cars as it scrolls: its list is refreshed while the panel is open.
  setInterval(() => page && !page.listing && load(), 4_000);
}

main();
