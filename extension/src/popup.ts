import { LENS_ORIGINS } from "@/lib/lens/sites";
import { getSettings, saveSettings, type Answer, type Mode, type Settings } from "./shared";

/** The toolbar popup: is he logged in to VinVerdict, what Lens did on this page, and its three settings. */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

function say(el: HTMLElement, text: string, link?: { href: string; text: string }, bad = false) {
  el.textContent = text;
  el.className = bad ? "bad" : "muted";
  if (link) {
    const a = document.createElement("a");
    a.href = link.href;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = link.text;
    el.append(" ", a);
  }
}

async function main() {
  let s: Settings = await getSettings();
  const on = $<HTMLInputElement>("on");
  on.checked = s.on;
  for (const r of document.querySelectorAll<HTMLInputElement>("input[name=mode]")) r.checked = r.value === s.mode;
  const base = $<HTMLSelectElement>("base");
  for (const o of LENS_ORIGINS) {
    const opt = document.createElement("option");
    opt.value = o;
    opt.textContent = o === LENS_ORIGINS[0] ? "VinVerdict (vinverdict.vercel.app)" : "This PC, for testing (localhost:3000)";
    opt.selected = o === s.base;
    base.append(opt);
  }

  const save = async (patch: Partial<Settings>) => {
    s = { ...s, ...patch };
    await saveSettings(s);
  };
  on.addEventListener("change", () => save({ on: on.checked }));
  for (const r of document.querySelectorAll<HTMLInputElement>("input[name=mode]")) r.addEventListener("change", () => r.checked && save({ mode: r.value as Mode }));
  base.addEventListener("change", () => save({ base: base.value as Settings["base"] }).then(hello));

  async function hello() {
    const who = $("who");
    const r = (await chrome.runtime.sendMessage({ type: "hello" })) as Answer<{ email: string | null }>;
    if (r?.ok) say(who, `Logged in to VinVerdict${r.value.email ? ` as ${r.value.email}` : ""}.`);
    else say(who, r?.login ? "Not logged in to VinVerdict in this browser." : r?.error ?? "VinVerdict didn't answer.", r?.login ? { href: `${s.base}/login`, text: "Log in" } : undefined, true);
  }
  hello();

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id != null) {
    try {
      const p = (await chrome.tabs.sendMessage(tab.id, { type: "page" })) as { cards: number; hidden: number; dimmed: number; problem: string | null } | undefined;
      if (p?.problem) say($("page"), p.problem, undefined, true);
      else if (p) say($("page"), p.cards ? `${p.cards} car${p.cards === 1 ? "" : "s"} checked on this page${p.dimmed ? `; ${p.dimmed} break${p.dimmed === 1 ? "s" : ""} your rules${s.mode === "hide" ? " (hidden)" : s.mode === "dim" ? " (dimmed)" : ""}` : ""}.` : "No car listings found on this page yet.");
    } catch {
      say($("page"), "Lens works on Facebook Marketplace, Craigslist, Autotrader, CarGurus, Cars.com, AutoTempest, TrueCar, OfferUp, CarMax and Carvana.");
    }
  }
}

main();
