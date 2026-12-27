"use client";

import { useEffect, useId, useRef, useState } from "react";
import { counts, proofMatch } from "@/lib/evidence/combine";
import { loadThread, saveThread, toldKey } from "@/lib/assistant/store";
import { goToSection, openAround } from "./reveal";
import { analyzeCarAction, askCarAction, readHistoryAction } from "@/app/actions/ai";
import { ExternalLink } from "@/components/ExternalLink";
import { Turnstile } from "@/components/Turnstile";
import type { AskAction } from "@/lib/ai/ask";
import { answerIntent, factsForQuestion, followUps, SMALL_TALK, smallTalk, starters, type Action, type PageContext, type Reply } from "@/lib/assistant/answers";
import { usableGuide, type Told } from "@/lib/assistant/apply";
import { factText, type Fact } from "@/lib/assistant/facts";
import { TERMS } from "@/lib/assistant/glossary";
import { isChat, sellerSide } from "@/lib/assistant/chat";
import { routeMessage, screenshotFit } from "@/lib/assistant/route";
import { paymentAsk } from "@/lib/seller-demand";
import { milesReadings } from "@/lib/seller-replies";
import { buyerMessageReply, SELL_STARTERS, sellAnswer, sellFollowUps } from "@/lib/assistant/sell";
import { parseListing } from "@/lib/listing/parse";
import type { OcrProgress } from "@/lib/ocr";
import { FILE_ACCEPT, pickFiles, readFiles } from "@/lib/read-files";
import { shrink } from "./AiHistoryRead";
import { aiReadAttached, proofFromText, type Attached } from "./CheckYourself";
import { ATTACH_EVENT, TELL_EVENT } from "./KnowsPanel";
import { DEAL_EVENT } from "./DealSheet";

/** `read`: a history report waiting for the person's tap (and "I'm human" check) to be read closely. */
type Msg = { id: string; who: "you" | "vv"; text: string; points?: string[]; actions?: Action[]; note?: string; by?: string; vin?: string; read?: { text: string; label: string; thumb: string | null }; quote?: string; next?: string[] };

/** Quick starts shown before the first message. */

/** How a pasted check is named in the reply. */
const PROOF_NAME: Partial<Record<string, string>> = {
  carfax: "a Carfax report", autocheck: "an AutoCheck report", nicb: "an NICB theft and total-loss check",
  nhtsa: "an NHTSA recall check", maker: "the maker's recall check", nmvtis: "an NMVTIS title check",
};

const $ = (n: number) => `$${n.toLocaleString("en-US")}`;
const uid = () => crypto.randomUUID();

/** The sections a change shows up in, so they can light up. */
function changedSections(before: PageContext, after: PageContext): string[] {
  const s = new Set<string>();
  if (before.verdict.title !== after.verdict.title || before.stops.join() !== after.stops.join() || before.checks.join() !== after.checks.join()) s.add("#verdict");
  if (before.price !== after.price || before.auctionSold !== after.auctionSold || before.estimate?.low !== after.estimate?.low || !!before.priceHold !== !!after.priceHold) s.add("#price-check");
  if (before.price !== after.price || before.otd?.total !== after.otd?.total) s.add("#costs");
  if (before.historyRead !== after.historyRead) s.add("#history-report");
  if (s.size) s.add("#knows");
  return [...s];
}

/** Briefly light up the sections that just changed (a steady outline with reduced motion). */
function flash(targets: string[]) {
  for (const t of targets) {
    const el = document.querySelector(t);
    if (!el) continue;
    el.classList.remove("vv-flash");
    void (el as HTMLElement).offsetWidth; // restart the animation
    el.classList.add("vv-flash");
    setTimeout(() => el.classList.remove("vv-flash"), 2_400);
  }
}

/** What changed on the page between two moments, in plain words. */
function changes(before: PageContext, after: PageContext): string[] {
  const out: string[] = [];
  if (before.verdict.title !== after.verdict.title) out.push(`verdict: ${before.verdict.title} → ${after.verdict.title}`);
  if (before.price !== after.price && after.price) out.push(`asking price: ${$(after.price)}`);
  if (before.auctionSold !== after.auctionSold && after.auctionSold) out.push(`auction sale: ${$(after.auctionSold)} (shown with the price)`);
  const added = (a: string[], b: string[]) => b.filter((x) => !a.includes(x));
  const newStops = added(before.stops, after.stops);
  const newChecks = added(before.checks, after.checks);
  if (newStops.length) out.push(`new serious warning: ${newStops.join("; ")}`);
  if (newChecks.length) out.push(`new to check: ${newChecks.join("; ")}`);
  const gone = [...added(after.stops, before.stops), ...added(after.checks, before.checks)];
  if (gone.length) out.push(`no longer flagged: ${gone.join("; ")}`);
  if (!before.priceHold && after.priceHold) out.push("price figures on hold until the miles are proven (the asking price stays)");
  if (before.priceHold && !after.priceHold) out.push("price figures back (the miles are no longer disputed)");
  if (!before.historyRead && after.historyRead) out.push("history report answers filled in");
  if (after.otd && (before.otd?.total !== after.otd.total || before.otd?.state !== after.otd.state)) out.push(`out the door: about ${$(Math.round(after.otd.total))} in ${after.otd.state}`);
  if (after.sell) {
    // Selling: what changed is what a private buyer would pay.
    const b = before.sell?.private;
    const a = after.sell.private;
    if (a && (b?.fair !== a.fair || b?.low !== a.low)) out.push(`worth to a private buyer: ${$(a.low)}–${$(a.high)}, list at about ${$(a.listAt)}`);
  } else if (!after.priceHold && (before.estimate?.low !== after.estimate?.low || before.estimate?.high !== after.estimate?.high)) {
    if (after.estimate) out.push(`price estimate: ${$(after.estimate.low)}–${$(after.estimate.high)}`);
  }
  return out;
}

function aiActions(keys: AskAction[], c: PageContext): Action[] {
  const out: Action[] = [];
  for (const k of keys) {
    // Never suggest a step that's already done.
    if ((k === "price-check" && c.priced) || (k === "add-history" && c.historyRead)) continue;
    if (k === "price-check") out.push({ kind: "go", label: "Run the price check", target: "#price-check" });
    else if (k === "add-history") out.push({ kind: "attach", label: "Add a history report (PDF, Word or screenshot)" });
    else if (k === "recall-lookup" && c.recallLookup) out.push({ kind: "link", label: "Open the recall lookup", href: c.recallLookup });
    else if (k === "check-dealers") out.push({ kind: "go", label: "See where it's been listed", target: "#listing-history" });
    else if (k === "seller-questions" || k === "inspection") out.push({ kind: "go", label: k === "inspection" ? "See the inspection list" : "See the questions to ask", target: "#before-you-buy" });
  }
  return out;
}

/**
 * "Tell VinVerdict or ask": one box for messages, pasted pages and screenshots. Most
 * messages are handled on this device with no AI (lib/assistant/route.ts): facts and pasted
 * pages update the whole result at once, with Undo; known questions are answered from the
 * page. A free AI model is used only for open questions and a close read of a history report.
 */
export function Assistant(props: {
  ctx: PageContext;
  told: Told[];
  onTell: (t: Told) => void;
  onUndo: (id: string) => void;
  onClear: () => void;
  /** Adds the card; false when the same one is already attached (it's counted once). */
  onProof: (p: Attached) => boolean;
  onCheckVin: ((vin: string) => void) | null;
  /** The short report, for AI questions (built when asked). */
  build: () => string;
  guest: boolean;
  ai: boolean;
  /** Where this car's conversation is kept on the device (null: not kept). */
  storeKey?: string | null;
  /** This ad's store key for a VIN (the VIN and the seller), for carrying the conversation when the VIN is added. */
  keyFor?: (vin: string) => string;
  /** The ad had no VIN and the person gave one: check the same ad again with it. */
  onAddVin?: ((vin: string) => void) | null;
}) {
  const { ctx, told, onTell, onUndo, onClear, onProof, onCheckVin, build, guest, ai, storeKey, keyFor, onAddVin } = props;
  // The owner with free AI on: questions go to the AI analyst (lib/verdict/analyst.ts), fact-checked; visitors get the page's answers.
  const analyst = !!ai && !guest;
  const id = useId();
  // The conversation is kept on this device for this car (lib/assistant/store.ts), like the facts.
  const [thread, setThread] = useState<Msg[]>(() => (storeKey ? loadThread<Msg>(storeKey) : []));
  useEffect(() => {
    if (storeKey) saveThread(storeKey, thread);
  }, [storeKey, thread]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // A question waiting for the "I'm human" check (guests), asked as soon as a token arrives.
  const waiting = useRef<{ ask: string } | { read: { text: string; label: string; thumb: string | null } } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  // After a file is attached, keep the newest message in view (its progress, then what was read).
  const follow = useRef(false);
  useEffect(() => {
    if (!follow.current) return;
    const last = listRef.current?.lastElementChild ?? boxRef.current;
    last?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [thread.length, busy]);

  // The "What VinVerdict knows" panel asks for a fact ("They're asking $") or a report.
  useEffect(() => {
    const tell = (e: Event) => {
      const prefill = (e as CustomEvent<string>).detail ?? "";
      setInput(prefill);
      // The box sits in the folded "Tell VinVerdict what you learn" panel: open it first.
      openAround(boxRef.current)?.scrollIntoView({ behavior: "smooth", block: "center" });
      requestAnimationFrame(() => {
        const el = boxRef.current;
        if (!el) return;
        el.focus();
        // Put the cursor where the number goes ("It has | miles" or after "$").
        const at = prefill.indexOf("  ");
        el.setSelectionRange(at >= 0 ? at + 1 : prefill.length, at >= 0 ? at + 1 : prefill.length);
      });
    };
    const attachReport = () => openAround(fileRef.current)?.click();
    // A report, screenshot or PDF dropped anywhere on the result (not on a box that takes its own drops) is added
    // here, instead of the browser leaving the page to open the file.
    const hasFiles = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes("Files");
    const over = (e: DragEvent) => {
      if (!hasFiles(e) || e.defaultPrevented) return;
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
    };
    const drop = (e: DragEvent) => {
      if (!hasFiles(e) || e.defaultPrevented) return;
      e.preventDefault();
      openAround(boxRef.current);
      void attachRef.current(e.dataTransfer?.files ?? null);
    };
    window.addEventListener(TELL_EVENT, tell);
    window.addEventListener(ATTACH_EVENT, attachReport);
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener(TELL_EVENT, tell);
      window.removeEventListener(ATTACH_EVENT, attachReport);
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, []);
  // After something is applied, say what changed once the page has re-rendered.
  const pending = useRef<{ msgId: string; before: PageContext; said?: boolean } | null>(null);

  useEffect(() => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    const list = changes(p.before, ctx);
    flash(changedSections(p.before, ctx));
    // What the seller said: the safe reply to the first new warning, ready to copy.
    const tip = p.said ? ctx.replyTips.find((x) => x.suggest && !p.before.replyTips.some((b) => b.title === x.title)) : undefined;
    setThread((t) => t.map((m) => (m.id === p.msgId
      ? {
          ...m,
          note: list.length ? `Updated on this page: ${list.join("; ")}.` : ctx.priceHold ? "Applied. The verdict didn't change, and the price figures stay paused until the miles are proven." : "Applied. The verdict and price didn't change.",
          ...(tip?.suggest ? { quote: tip.suggest, actions: [{ kind: "copy" as const, label: "Copy this reply", text: tip.suggest }, ...(m.actions ?? [])] } : {}),
        }
      : m)));
  }, [ctx]);

  const say = (m: Omit<Msg, "id" | "who">, before?: PageContext, said = false) => {
    const msg: Msg = { id: uid(), who: "vv", ...m };
    if (before) pending.current = { msgId: msg.id, before, said };
    setThread((t) => [...t, msg]);
  };
  const reply = (r: Reply, by?: string) => say({ text: r.text, points: r.points, actions: r.actions, by, quote: r.quote, next: r.next });
  const [copied, setCopied] = useState<string | null>(null);
  // Follow-up questions not already asked in this conversation.
  const unasked = (next: string[] | undefined) => (next ?? []).filter((q) => !thread.some((x) => x.who === "you" && x.text.trim().toLowerCase() === q.toLowerCase()));

  function takeToken(): string | null {
    const t = token;
    setToken(null);
    setAttempt((n) => n + 1);
    return t;
  }

  async function askAi(question: string) {
    if (!ai) return reply({ ...answerIntent("overview", ctx), text: `Free AI isn't switched on here. From the page: ${answerIntent("overview", ctx).text}` });
    if (guest && !token) {
      // Answered as soon as Cloudflare's "I'm human" pass arrives: no need to send it again.
      waiting.current = { ask: question };
      return say({ text: "That one needs the free AI. Confirming you're not a bot (Cloudflare) first, then it's answered straight away. If a box appears below, tick it." });
    }
    setBusy("Thinking…");
    const r = await askCarAction({ report: build(), question, earlier: [], token: takeToken() }).catch(() => null);
    setBusy(null);
    if (!r || r.status === "error") {
      // No AI right now: still answer from the page, and hand over the report for the person's own AI.
      const page = answerIntent("overview", ctx);
      return say({
        text: r?.message ?? "Couldn't reach VinVerdict. Try again.",
        points: [`Meanwhile, from this page: ${page.text}`],
        actions: [{ kind: "copy", label: "Copy the report for your own AI", text: build() }, ...page.actions.slice(0, 2)],
      });
    }
    // Facts the AI found in the question (each quoted from it) update the page too.
    if (r.facts.length) {
      const facts = r.facts as Fact[];
      onTell({ id: uid(), label: facts.map(factText).join(", "), facts });
    }
    say({ text: r.answer, points: [...r.claims.map((c) => `${c.text} (${c.section === "At a glance" ? "At a glance" : `section ${c.section}`})`), ...(r.unknowns.length ? [`Not in the report: ${r.unknowns.join("; ")}`] : []), ...(r.next ? [`Next: ${r.next}`] : [])], actions: aiActions(r.actions, ctx), by: r.provider }, r.facts.length ? ctx : undefined);
  }

  /**
   * The owner's question, answered by the AI analyst from the evidence pack (with any conditions the question states),
   * fact-checked on the server. A broken rule always leads (the page's own answer says it first). When the analyst
   * can't answer, the page's own answer (`code`), or for a question the page has no answer for, the report-based AI.
   */
  async function askAnalyst(question: string, intent: string | null) {
    const code = intent ? answerIntent(intent, ctx, question) : null;
    const facts = factsForQuestion(ctx, question);
    if (!facts.length) return code ? reply({ ...code, next: followUps(intent!, ctx) }) : askAi(question);
    setBusy("Thinking it through…");
    const r = await analyzeCarAction({ facts, question, token: null }).catch(() => null);
    setBusy(null);
    if (!r || r.status === "error" || !r.verdict.answer) return code ? reply({ ...code, next: followUps(intent!, ctx) }) : askAi(question);
    const v = r.verdict;
    const broken = facts.filter((f) => f.id.startsWith("rule:") && f.weight === "bad");
    // The rule lead, worded by the page (the same words every time), then the analyst's answer.
    const lead = broken.length ? answerIntent("price", ctx, question).text : null;
    const byId = new Map(facts.map((f) => [f.id, f]));
    say({
      text: lead ?? v.answer!,
      points: [
        ...(lead ? [v.answer!] : []),
        // The reasons, each with its sources. The decision itself stays the one in the verdict box (one per page).
        ...v.reasons.slice(0, 4).map((x) => `${x.text} (${[...new Set(x.cites.map((c) => byId.get(c)?.source).filter(Boolean))].join("; ")})`),
      ],
      actions: [{ kind: "go", label: "See the verdict", target: "#verdict" }, ...(code?.actions ?? []).filter((x) => !(x.kind === "go" && x.target === "#verdict"))],
      by: `${r.provider}, checked by VinVerdict`,
      next: intent ? followUps(intent, ctx) : undefined,
    });
  }

  useEffect(() => {
    if (!token || !waiting.current || busy) return;
    const w = waiting.current;
    waiting.current = null;
    if ("ask" in w) void askAi(w.ask);
    else {
      setThread((t) => t.map((x) => (x.read ? { ...x, read: undefined } : x)));
      void closeRead(w.read.text, w.read.label, w.read.thumb);
    }
    // askAi reads the latest token itself; only a new token should trigger this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  async function closeRead(text: string, label: string, thumb: string | null) {
    if (!ai) return;
    if (guest && !token) {
      waiting.current = { read: { text, label, thumb } };
      return say({ text: "Want every accident and damage date, the owners and the service work? It's read straight away once Cloudflare confirms you're not a bot (if a box appears below, tick it), or use the button:", read: { text, label, thumb } });
    }
    setBusy("Reading the report closely…");
    const before = ctx;
    const image = thumb ? await shrink(thumb).catch(() => null) : null;
    const r = await readHistoryAction({ text, image, token: takeToken() }).catch(() => null);
    setBusy(null);
    if (!r || r.status === "error") return say({ text: r?.message ?? "Couldn't read it closely right now." });
    const card = aiReadAttached(label, r);
    if (!onProof(card)) return say({ text: "That report's close reading is already attached, so it's counted once.", actions: [{ kind: "go", label: "See it in Check it yourself", target: "#check-yourself" }] }, before);
    say({ text: `Read closely by ${r.provider}:`, points: card.read.findings.map((f) => f.label), actions: [{ kind: "go", label: "See it in Check it yourself", target: "#check-yourself" }] }, before);
  }

  async function handle(text: string, label: string, thumb: string | null) {
    // A request for money from the last few things told, not yet tied to anything ("Zelle me $75."): the next message
    // may finish it. Undoing that message clears it.
    const pendingPay = told.slice(-3).map((t) => t.reply).filter((r): r is string => !!r && !!paymentAsk(r)).pop() ?? null;
    const route = routeMessage(text, ctx.vin, { pending: pendingPay });
    const before = ctx;
    // Selling: questions get the seller's answers, and a buyer's message or chat is checked for the
    // scams that target sellers (it says nothing about the car, so the result doesn't change).
    if (ctx.sell) {
      const sell = ctx.sell;
      if (route.kind === "said" || route.kind === "chat") {
        return reply({ ...buyerMessageReply(route.kind === "chat" ? route.seller || text : text), next: ["How do I sell it safely?", "What's it worth?"] });
      }
      // Plain facts about the car (crash stars, fuel) are the same for a seller: the page answer.
      if (route.kind === "intent" && (route.intent === "safety" || route.intent === "fuel")) return reply({ ...answerIntent(route.intent, ctx, text), next: sellFollowUps(route.intent) });
      if (route.kind === "intent") return reply({ ...sellAnswer(route.intent, sell), next: sellFollowUps(route.intent) });
      if (route.kind === "intents") {
        route.intents.forEach((i, n) => reply({ ...sellAnswer(i, sell), next: n === route.intents.length - 1 ? sellFollowUps(i) : undefined }));
        return;
      }
    }
    switch (route.kind) {
      case "proof": {
        const card = proofFromText(text, null, label, thumb);
        if (!card) return reply(SMALL_TALK);
        if (!onProof(card)) return say({ text: "That's already attached, so it's counted once (nothing changed).", actions: [{ kind: "go", label: "See it", target: "#check-yourself" }] }, before);
        // Another car's record (or one whose VIN is only partly shown) is set aside on the page: say so, and list none of its findings as this car's.
        const whose = proofMatch(card, ctx.vin, ctx.fitCar ? { year: ctx.fitCar.year, make: ctx.fitCar.make, model: ctx.fitCar.model } : null);
        if (!counts(whose.match)) {
          return say({ text: `Added to Check it yourself, but not counted for this car. ${whose.why ?? ""}`.trim(), actions: [{ kind: "go", label: "See it", target: "#check-yourself" }] }, before);
        }
        say({ text: `Added to Check it yourself as ${PROOF_NAME[route.source] ?? "proof"}:`, points: card.read.findings.map((f) => f.label), actions: [{ kind: "go", label: "See it", target: "#check-yourself" }] }, before);
        if ((route.source === "carfax" || route.source === "autocheck") && card.text) await closeRead(card.text, label, thumb);
        return;
      }
      case "auction": {
        const r = route.record;
        const sold = route.facts[0]?.kind === "auctionSold" ? route.facts[0].value : r.soldPrice;
        onTell({ id: uid(), label: `Auction record${r.house ? ` (${r.house})` : ""}${sold ? `, sold for ${$(sold)}` : ""}`, auction: { ...r, soldPrice: sold ?? null }, text });
        return say({
          text: "Added the auction record. It's a wholesale dealer auction, which is normal for trade-ins and unsold cars, not a salvage auction.",
          points: [
            r.run && `Run ${r.run}`, r.odometer && `Odometer ${r.odometer.toLocaleString("en-US")}${r.odometerActual ? " (declared actual)" : ""}`,
            r.consignor && `Consignor: ${r.consignor}`, `Condition report grade: ${r.crGrade ?? "not given"}`, r.announcements && `Announcements: ${r.announcements}`,
            sold ? `Sold for ${$(sold)}` : "No sold price on it: tell VinVerdict what it sold for, if you know",
          ].filter((x): x is string => !!x),
        }, before);
      }
      case "deal-sheet": {
        // The dealer's numbers are checked in their own section, line by line, on this device.
        window.dispatchEvent(new CustomEvent(DEAL_EVENT, { detail: text }));
        return say({ text: "That's the dealer's numbers. They're checked line by line in Check the dealer's numbers, with a plan to bring the price down.", actions: [{ kind: "go", label: "See it", target: "#dealer-numbers" }] }, before);
      }
      case "listing": {
        const l = route.listing;
        onTell({ id: uid(), label: "Listing you pasted", listing: l, text });
        return say({ text: "Added the listing: it fills in what the check didn't know, and its words are checked for warning signs.", points: [l.price && `Price ${$(l.price)}`, l.miles && `${l.miles.toLocaleString("en-US")} miles`, l.sellerType !== "unknown" && `Seller: ${l.sellerType}`].filter((x): x is string => !!x) }, before);
      }
      case "add-vin": {
        if (route.problem) return say({ text: `${route.problem} Copy it again from the seller's message, or from a photo of the windshield plate or the driver's door sticker.` });
        if (!onAddVin) return say({ text: `Got the VIN ${route.vin}. Check it from the home page to add the recall and title checks.` });
        say({ text: `Checking this ad again with VIN ${route.vin}: the exact model, recalls, title checks and the price check by VIN. What you told VinVerdict comes with it.` });
        if (storeKey) saveThread(keyFor ? keyFor(route.vin) : toldKey(route.vin, ""), thread);
        onAddVin(route.vin);
        return;
      }
      case "other-car":
        return say({ text: `That's a different car (VIN ${route.vin}). Nothing was added to this one.`, vin: route.vin });
      case "chat": {
        if (!route.seller.trim()) return say({ text: "That looks like a chat, but there's nothing from the seller in it yet. Paste it again once they've replied." });
        const lines = route.seller.split("\n").length;
        onTell({ id: uid(), label: `Chat with the seller (${lines} line${lines === 1 ? "" : "s"} from them)`, reply: route.seller, facts: route.facts.length ? route.facts : undefined });
        return say({
          text: `Read as your chat with the seller. Their side (${lines} line${lines === 1 ? "" : "s"}) is checked for warning signs and for stories that change from the ad${route.facts.length ? `, and what they said is applied: ${route.facts.map(factText).join("; ")}` : ""}.`,
          actions: [{ kind: "go", label: "See the seller checks", target: "#before-you-buy" }],
        }, before, true);
      }
      case "said": {
        // The chip already says "Seller said": the person's own "Seller said:" isn't repeated in it.
        const body = text.replace(/^\s*(?:the\s+)?(?:seller|dealer)\s+(?:said|says|wrote|texted|replied)\s*[:,-]?\s*/i, "") || text;
        const short = body.length > 60 ? `${body.slice(0, 57)}…` : body;
        const id = uid();
        onTell({ id, label: `Seller said: "${short}"`, reply: text, facts: route.facts.length ? route.facts : undefined });
        // Pasted without "the seller said", asking for money before the car is seen: warned at once, never reassured,
        // and the person can say the words were theirs.
        if (route.demand) {
          const d = route.demand;
          const amount = d.amount ? `$${d.amount.toLocaleString("en-US")}` : "money";
          const what = d.purpose === "address" ? "before you get the address" : d.purpose === "reservation" ? "to hold the car" : "before you've seen the car";
          return say({
            text: `Stop: don't send it. This asks for ${amount}${d.method ? ` by ${d.method}` : ""} ${what}. That's the most common used-car scam, and money sent that way can't be recovered. Read as the seller's message and added to the checks.`,
            quote: d.quote,
            points: ["Send nothing before you've seen the car, its title and the seller's ID in person.", "Pay at a bank once everything checks out."],
            actions: [
              { kind: "go", label: "See the verdict", target: "#verdict" },
              { kind: "mine", label: "These were my words, not the seller's", told: id },
            ],
          }, before, true);
        }
        // Money asked for, not yet tied to anything: cautioned, never reassured.
        if (route.payAsk) {
          const p = route.payAsk;
          const amount = p.amount ? `$${p.amount.toLocaleString("en-US")}` : "money";
          return say({
            text: `Careful: this asks for ${amount}${p.method ? ` by ${p.method}` : ""}. Don't send anything before you've seen the car, its title and the seller's ID in person. Read as the seller's message; if what they send next ties it to the address, a hold or a viewing, that's a Stop.`,
            quote: p.quote,
            points: ["Ask what the money is for, and say you'll pay at a bank once the car and title check out."],
            actions: [
              { kind: "go", label: "See the seller checks", target: "#before-you-buy" },
              { kind: "mine", label: "These were my words, not the seller's", told: id },
            ],
          }, before, true);
        }
        // Miles against the ad's: the conflict is named, and nothing is priced on either reading.
        const ad = route.miles?.ad ?? ctx.adMiles ?? null;
        const claimed = route.miles?.said ?? route.facts.filter((f) => f.kind === "miles").map((f) => f.value);
        const offAd = ad != null && claimed.some((n) => Math.abs(n - ad) > Math.max(3_000, ad * 0.1));
        if (offAd || (route.miles && claimed.length > 1)) {
          const fmt = (n: number) => `${n.toLocaleString("en-US")} miles`;
          // "198k, not 98k": the seller denies the ad's figure; that denial is evidence, not another reading.
          const denies = ad != null && milesReadings(text).some((r) => r.role === "rejected" && Math.abs(r.value - ad) <= Math.max(3_000, ad * 0.1));
          return say({
            text: `${ad != null ? `The ad says ${fmt(ad)}. ` : ""}${route.miles ? "This message says" : "The seller says"} ${claimed.map(fmt).join(", then ")}${denies ? " and disputes the advertised mileage" : ""}. Pricing is paused until you confirm the odometer reading: no fair price, offer or walk-away (the asking price stays). ${route.miles ? "Read as a claim to check, not your own reading (undo it below if it was)." : "Checked as the seller's words."}`,
            points: ["Ask for a photo of the odometer today, with the car running.", "Get a history report: its dated readings show which figure is real."],
            actions: [{ kind: "go", label: "See the seller checks", target: "#before-you-buy" }],
          }, before, true);
        }
        return say({
          text: route.facts.length
            ? `Got it: ${route.facts.map(factText).join("; ")}. Also checked as the seller's words, for warning signs and stories that change.`
            : "Got it. Checked as the seller's words, for warning signs and stories that change from the ad.",
          actions: [{ kind: "go", label: "See the seller checks", target: "#before-you-buy" }],
        }, before, true);
      }
      case "facts": {
        // A trade-in value is what a dealer pays you, not a buying price: explained, never applied.
        const trade = route.facts.some((f) => f.kind === "guide" && f.guide === "trade");
        const facts = route.facts.filter((f) => !(f.kind === "guide" && (f.guide === "trade" || !usableGuide(f.name))));
        if (facts.length) {
          onTell({ id: uid(), label: facts.map(factText).join(", "), facts });
          say({ text: `Got it: ${facts.map(factText).join("; ")}. Applied to the whole page (marked "you told VinVerdict"; undo it below).` }, before);
        }
        if (route.facts.some((f) => f.kind === "guide" && !usableGuide(f.name))) {
          say({ text: "VinVerdict doesn't use Kelley Blue Book values: they're often far from what cars really sell for. Run the price check, or tell me an Edmunds value (\"Edmunds private party 12,500\")." });
        } else if (trade) {
          say({ text: "A trade-in value is what a dealer would pay you, not what you'd pay, so it isn't used for the price. Tell me the private party or dealer retail value instead (\"Edmunds private party 12,500\")." });
        }
        // A doc fee is a dealer's charge: on a private sale it's kept but doesn't go into out the door.
        const sellerFact = facts.find((f) => f.kind === "seller");
        const dealerNow = sellerFact ? sellerFact.value === "dealer" : ctx.dealer;
        if (facts.some((f) => f.kind === "docFee") && !dealerNow) {
          say({ text: "Noted, but a doc fee is a dealer's charge and this looks like a private sale, so out the door doesn't include it. If it is a dealer, say \"it's a dealer car\" and it's added." });
        }
        if (route.intent) return reply(answerIntent(route.intent, ctx, text));
        if (route.question) return askAi(text);
        return;
      }
      case "term": {
        const t = TERMS.find((x) => x.key === route.key)!;
        return reply({ text: t.text, points: t.points ?? [], actions: [], next: followUps("next", ctx) });
      }
      case "intent":
        // Price and offer questions while the miles are disputed get the page's own hold, never an AI's take.
        if (analyst && !held(route.intent)) return askAnalyst(text, route.intent);
        return reply({ ...answerIntent(route.intent, ctx, text), next: followUps(route.intent, ctx) });
      case "intents": {
        if (analyst && !route.intents.some(held)) return askAnalyst(text, route.intents[0]);
        // One reply per question; the follow-ups go under the last one.
        route.intents.forEach((i, n) => reply({ ...answerIntent(i, ctx, text), next: n === route.intents.length - 1 ? followUps(i, ctx) : undefined }));
        return;
      }
      case "link":
        return say({
          text: `VinVerdict doesn't open links (${route.host} and most sites block it, and it keeps you safe). Open the listing, press Ctrl+A then Ctrl+C (on a phone: Select all, Copy), and paste the page here.`,
          actions: [{ kind: "attach", label: "Or attach a file (PDF, Word, screenshot)" }],
        });
      case "small-talk":
        return reply(smallTalk(text));
      case "ai":
        return analyst ? askAnalyst(text, null) : askAi(text);
    }
  }

  function held(intent: string): boolean {
    return !!ctx.priceHold && (intent === "price" || intent === "offer");
  }

  async function send() {
    const text = input.trim();
    if (!text || busy) return;
    setThread((t) => [...t, { id: uid(), who: "you", text: text.length > 400 ? `${text.slice(0, 400)}… (pasted ${text.length.toLocaleString("en-US")} characters)` : text }]);
    setInput("");
    await handle(text, "Pasted text", null);
  }

  // The latest attach for the page-wide drop listener (set up once).
  const attachRef = useRef<(list: FileList | null) => Promise<void>>(async () => {});
  useEffect(() => {
    attachRef.current = attach;
  });
  async function attach(list: FileList | null) {
    if (!list || busy) return;
    const { files } = pickFiles(list);
    // Bring the assistant into view: the file may come from "Add the report" higher up the page, or a drop anywhere,
    // and its progress and result show here (followed until the reply is in).
    follow.current = true;
    window.setTimeout(() => { follow.current = false; }, 60_000);
    if (!files.length) return say({ text: "That file type can't be read. Attach a PDF, a Word file (.docx), a screenshot or photo (JPG, PNG), or text." });
    const named = files.length === 1 ? files[0].name || "a screenshot" : `${files.length} files`;
    setThread((t) => [...t, { id: uid(), who: "you", text: `Attached ${named}` }]);
    setBusy(`Reading ${named} on this device…`);
    try {
      const texts = (await readFiles(files, (p: OcrProgress) => setBusy(p.loading ? "Getting the reader ready…" : `Reading ${p.of > 1 ? `${p.image} of ${p.of}` : ""}… ${p.pct}%`))).map((r) => r.text);
      setBusy(null);
      for (const [i, f] of files.entries()) {
        const text = texts[i] ?? "";
        const name = f.name || "Screenshot";
        const fit = screenshotFit(routeMessage(text, ctx.vin), text);
        if (fit === "unreadable") {
          say({
            text: `Couldn't read much from ${f.name || (files.length > 1 ? `file ${i + 1}` : "that file")}.`,
            points: /\.(pdf|docx)$/i.test(f.name)
              ? ["If it's a PDF of photos or a scan, a sharper copy reads better.", "Or open the report, select all its text (Ctrl+A, Ctrl+C) and paste it here."]
              : ["Zoom in so the text is large, and crop to the part that matters.", "Light mode reads better than dark mode.", "Or copy the text itself and paste it here."],
          });
          continue;
        }
        if (fit === "unclear") {
          say({
            text: `Read ${files.length > 1 ? `screenshot ${i + 1}` : "it"}, but couldn't tell what it is. What is it?`,
            quote: text.length > 220 ? `${text.slice(0, 220).trim()}…` : text,
            actions: [
              { kind: "as", label: "The seller's messages", as: "chat", text, name },
              { kind: "as", label: "A history report", as: "report", text, name },
              { kind: "as", label: "The listing", as: "listing", text, name },
            ],
          });
          continue;
        }
        await handle(text, name, URL.createObjectURL(f));
      }
    } catch {
      setBusy(null);
      say({ text: "Couldn't read that file on this device. Open it, copy its text (Ctrl+A, Ctrl+C) and paste it here instead." });
    }
  }

  function act(a: Action) {
    if (a.kind === "attach") return fileRef.current?.click();
    if (a.kind === "as") {
      const before = ctx;
      // The choice is made once: the buttons go away.
      setThread((t) => t.map((m) => (m.actions?.some((x) => x.kind === "as" && x.text === a.text) ? { ...m, actions: [] } : m)));
      if (a.as === "chat") {
        const seller = isChat(a.text) ? sellerSide(a.text) : a.text;
        onTell({ id: uid(), label: "Screenshot of the seller's messages", reply: seller });
        return say({ text: "Checked as the seller's words, for warning signs and stories that change from the ad.", actions: [{ kind: "go", label: "See the seller checks", target: "#before-you-buy" }] }, before, true);
      }
      if (a.as === "report") {
        const card = proofFromText(a.text, "history", a.name, null);
        if (!card) return say({ text: "Couldn't find report details in it. Try a clearer screenshot of the report's summary." });
        if (!onProof(card)) return say({ text: "That report is already attached, so it's counted once (nothing changed).", actions: [{ kind: "go", label: "See it", target: "#check-yourself" }] }, before);
        return say({ text: "Added to Check it yourself as a history report:", points: card.read.findings.map((f) => f.label), actions: [{ kind: "go", label: "See it", target: "#check-yourself" }] }, before);
      }
      const l = parseListing(a.text);
      if (l.vin && ctx.vin && l.vin !== ctx.vin) return say({ text: `That's a different car (VIN ${l.vin}). Nothing was added to this one.`, vin: l.vin });
      onTell({ id: uid(), label: "Listing screenshot", listing: l, text: a.text });
      return say({ text: "Added the listing: it fills in what the check didn't know, and its words are checked for warning signs." }, before);
    }
    if (a.kind === "mine") {
      onUndo(a.told);
      setThread((t) => t.map((m) => (m.actions?.some((x) => x.kind === "mine" && x.told === a.told) ? { ...m, actions: m.actions.filter((x) => x.kind !== "mine") } : m)));
      return say({ text: "Undone: it's no longer counted as the seller's words. Either way, don't send money, a deposit or a gift card before you've seen the car, its title and the seller's ID in person; pay at a bank once it all checks out." });
    }
    if (a.kind === "copy") {
      void navigator.clipboard?.writeText(a.text).then(() => setCopied(a.text), () => setCopied(null));
      return;
    }
    if (a.kind === "go") goToSection(a.target);
  }

  return (
    <section className="rounded-lg border border-accent/40 px-4 py-4 print:hidden" aria-labelledby={`${id}-t`}>
      <h2 id={`${id}-t`} className="text-lg font-semibold">Tell VinVerdict or ask</h2>
      <p className="mt-1 max-w-2xl text-sm text-muted">
        {ctx.sell
          ? <>Selling it: ask what it&apos;s worth or how to sell it safely, or paste a buyer&apos;s messages (or screenshots of them) to check them for scams. An Edmunds value you quote prices it. The whole result updates.</>
          : <>Paste the seller&apos;s messages, the Carfax or an auction record (or screenshots of them), or say what you know (&quot;he&apos;d take 13,500&quot;). The whole result updates.</>}{" "}
        Most answers come from this page{ai ? "; a free AI (GLM by Z.ai, or Gemini or Groq) helps only with open questions and may keep what's sent" : ""}.
      </p>

      {thread.length === 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {(ctx.sell ? SELL_STARTERS : starters(ctx)).map((s) => (
            <button key={s} type="button" className="btn btn-secondary text-sm" disabled={!!busy} onClick={() => { setThread((t) => [...t, { id: uid(), who: "you", text: s }]); void handle(s, "Question", null); }}>
              {s}
            </button>
          ))}
          {!ctx.historyRead && <button type="button" className="btn btn-secondary text-sm" disabled={!!busy} onClick={() => fileRef.current?.click()}>Add the Carfax (PDF, Word or screenshot)</button>}
        </div>
      )}

      {told.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2" aria-label="What you've told VinVerdict">
          {told.map((t) => (
            <li key={t.id} className="tag flex max-w-full items-center gap-2 whitespace-normal border border-accent/40">
              <span className="min-w-0 [overflow-wrap:anywhere]">{t.reply ? t.label : `You: ${t.label}`}</span>
              <button type="button" className="link text-xs" onClick={() => onUndo(t.id)} aria-label={`Undo: ${t.label}`}>Undo</button>
            </li>
          ))}
          {told.length > 1 && (
            <li>
              <button type="button" className="link text-xs" onClick={() => { onClear(); setThread([]); }}>Clear all</button>
            </li>
          )}
        </ul>
      )}

      {thread.length > 0 && (
        <ol ref={listRef} className="mt-4 space-y-3" aria-live="polite">
          {thread.map((m) => (
            <li key={m.id} className={m.who === "you" ? "ml-auto max-w-[85%] rounded-lg bg-surface-muted px-3 py-2" : "max-w-[95%]"}>
              <p className={m.who === "you" ? "whitespace-pre-line text-sm" : "whitespace-pre-line"}>{m.text}</p>
              {m.points && m.points.length > 0 && (
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm text-muted">{m.points.map((p, i) => <li key={i}>{p}</li>)}</ul>
              )}
              {m.quote && <blockquote className="mt-2 whitespace-pre-line rounded-md border-l-4 border-accent bg-surface-muted px-3 py-2 text-sm">{m.quote}</blockquote>}
              {m.note && <p className="mt-1 rounded-md bg-good-soft px-2 py-1 text-sm text-good">{m.note}</p>}
              {m.actions && m.actions.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {m.actions.filter((a) => a.label).map((a, i) =>
                    a.kind === "link" ? (
                      <ExternalLink key={i} href={a.href} className="btn btn-secondary text-sm">{a.label}</ExternalLink>
                    ) : (
                      <button key={i} type="button" className="btn btn-secondary text-sm" onClick={() => act(a)}>{a.kind === "copy" && copied === a.text ? "Copied" : a.label}</button>
                    ),
                  )}
                </div>
              )}
              {m.read && (
                <button
                  type="button"
                  className="btn btn-primary mt-2 text-sm"
                  disabled={!!busy || (guest && !token)}
                  onClick={() => {
                    const r = m.read!;
                    setThread((t) => t.map((x) => (x.id === m.id ? { ...x, read: undefined } : x)));
                    void closeRead(r.text, r.label, r.thumb);
                  }}
                >
                  Read it closely with free AI
                </button>
              )}
              {m.id === thread[thread.length - 1]?.id && !busy && unasked(m.next).length > 0 && (
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  <span className="text-muted">Next:</span>
                  {unasked(m.next).map((q) => (
                    <button key={q} type="button" className="link" onClick={() => { setThread((t) => [...t, { id: uid(), who: "you", text: q }]); void handle(q, "Question", null); }}>{q}</button>
                  ))}
                </div>
              )}
              {m.vin && onCheckVin && (
                <button type="button" className="btn btn-secondary mt-2 text-sm" onClick={() => onCheckVin(m.vin!)}>Check that car instead</button>
              )}
              {m.by && <p className="mt-1 text-xs text-muted">Answered by {m.by}, from this page&apos;s report. Check anything important yourself.</p>}
            </li>
          ))}
        </ol>
      )}
      {busy && <p className="mt-3 text-sm text-muted" role="status">{busy}</p>}

      <label htmlFor={id} className="sr-only">Tell VinVerdict or ask</label>
      <textarea
        ref={boxRef}
        id={id}
        rows={3}
        maxLength={20_000}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.shiftKey && input.length < 300) {
            e.preventDefault();
            void send();
          }
        }}
        placeholder={ctx.sell ? `"Edmunds private party 16,000", "is this buyer a scam?", or paste their messages` : `"He'd take 13,500", "is this a scam?", or paste their messages`}
        className="field mt-4 w-full"
      />
      {ai && guest && <div className="mt-2"><Turnstile key={attempt} action="ai" onToken={setToken} /></div>}
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-primary" disabled={!input.trim() || !!busy} onClick={() => void send()}>Send</button>
        <button type="button" className="btn btn-secondary" disabled={!!busy} onClick={() => fileRef.current?.click()}>Attach a file (PDF, Word, screenshot)</button>
        <input ref={fileRef} type="file" accept={FILE_ACCEPT} multiple className="sr-only" tabIndex={-1} aria-label="Attach screenshots, a PDF or a Word file" onChange={(e) => { void attach(e.target.files); e.target.value = ""; }} />
        {ai && guest && <span className="text-xs text-muted">The free AI is used only when needed (5 a day per visitor).</span>}
      </div>
    </section>
  );
}
