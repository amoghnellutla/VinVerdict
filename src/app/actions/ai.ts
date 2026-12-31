"use server";

import { aiJson } from "@/lib/ai/client";
import { askMessages, checkAsk, type AskAnswer } from "@/lib/ai/ask";
import { ASK_LIMITS, type AskTurn } from "@/lib/ai/ask-limits";
import { ASK_ORDER, ASK_TIME, PROVIDER_NAME } from "@/lib/ai/providers";
import { checkDealerRead, dealerMessages, jsonLdListing, mergeDealer, pageHasVin, pageText, relevantText, type DealerPage } from "@/lib/ai/dealer-check";
import { checkHistoryRead, HISTORY_IMAGE, HISTORY_LIMITS, historyMessages, type AiHistory } from "@/lib/ai/history-read";
import { checkDash, dashMessages, type DashRead } from "@/lib/ai/dash-read";
import { checkListingRead, LISTING_READ_LIMIT, listingReadMessages, type ListingRead } from "@/lib/ai/listing-read";
import { checkDealRead, DEAL_READ_LIMIT, dealReadMessages, type AiDealRead } from "@/lib/ai/dealsheet-read";
import { redactDealSheet } from "@/lib/dealsheet/redact";
import { ANALYST_LIMITS, analystMessages, checkVerdict, parseFacts, type Verdict } from "@/lib/verdict/analyst";
import { account, privileged } from "@/lib/plan/entitlements";
import { clientIp } from "@/lib/client-ip";
import { allowanceMessage, takeGuestAllowance } from "@/lib/guest/allowance";
import { verifyTurnstile } from "@/lib/guest/turnstile";
import { rateLimit } from "@/lib/rate-limit";
import { allowedUrl, safeFetchPage } from "@/lib/net/safe-fetch";
import { redact } from "@/lib/report/redact";
import { plain } from "@/lib/ai/guard";
import { checkVin, normalizeVin } from "@/lib/vin";

/**
 * AI mode (PLAN.md "AI mode"): free AI models for visitors and the owner.
 * Every action: a person check (login, or Turnstile for visitors), then the daily
 * allowance (Supabase), then input checks, then the AI call, then the grounding
 * checks. Nothing sent or answered is stored.
 */

export type AiError = { status: "error"; message: string };
export type AskState = ({ status: "ok"; provider: string } & AskAnswer) | AiError;

const PER_IP_PER_MINUTE = 6;

const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");

/**
 * Who's asking, and whether they may: the owner or a Hunt Pass by login (their own daily allowance), anyone else
 * (a visitor or a free account) by Turnstile + the visitor allowance, keyed by device so a new account adds nothing.
 */
async function gate(token: unknown): Promise<AiError | null> {
  const ip = await clientIp();
  if (!rateLimit(`ai:${ip}`, PER_IP_PER_MINUTE, 60_000)) return { status: "error", message: "Too many AI requests in a minute. Wait a moment and try again." };
  const owner = await account();
  if (privileged(owner)) {
    const a = await takeGuestAllowance("ai_owner", owner.id);
    return a === "ok" ? null : { status: "error", message: allowanceMessage(a, "ai_owner") };
  }
  if (!(await verifyTurnstile(typeof token === "string" ? token : null, "ai"))) {
    return { status: "error", message: "Please complete the \"I'm human\" check, then ask again." };
  }
  const a = await takeGuestAllowance("ai");
  return a === "ok" ? null : { status: "error", message: allowanceMessage(a, "ai") };
}

const BUSY = "The free AI services are busy or out of today's free use. Copy the full report into your own AI assistant instead, or try again later.";
const UNSET = "AI mode isn't set up on this site yet. Copy the full report into your own AI assistant instead.";

/**
 * A question about the car (lib/ai/ask.ts). `lead` is the first sentence code already wrote and shows: then the AI adds
 * only the why. Without it the AI answers from the same facts. Every sentence is checked against the facts here, before
 * it's returned. Phone numbers and emails are taken out of the facts, the question and the conversation first.
 */
export async function askCarAction(input: { facts: unknown; question: unknown; lead: unknown; notes: unknown; earlier: unknown; selling?: unknown; token: unknown }): Promise<AskState> {
  const parsed = parseFacts(input.facts);
  if (!parsed) return { status: "error", message: "Run a check first: questions are answered from what it found." };
  const facts = parsed.map((f) => ({ ...f, text: redact(f.text).text }));
  const question = redact(str(input.question, ASK_LIMITS.question).trim()).text;
  const lead = redact(plain(input.lead, ASK_LIMITS.lead)).text || null;
  const notes = (Array.isArray(input.notes) ? input.notes : []).slice(0, ASK_LIMITS.notes).map((n) => redact(plain(n, ASK_LIMITS.lead)).text).filter(Boolean);
  if (question.length < 3) return { status: "error", message: "Type a question about this car." };
  const earlier: AskTurn[] = (Array.isArray(input.earlier) ? input.earlier : [])
    .slice(-ASK_LIMITS.turns)
    .map((t) => ({ q: redact(str((t as AskTurn)?.q, ASK_LIMITS.question)).text, a: redact(str((t as AskTurn)?.a, ASK_LIMITS.turnText)).text }))
    .filter((t) => t.q && t.a);

  const blocked = await gate(input.token);
  if (blocked) return blocked;

  const dropped: string[] = [];
  const r = await aiJson({
    messages: askMessages(facts, question, { lead, notes, earlier, selling: input.selling === true }),
    validate: (raw) => checkAsk(raw, facts, question, lead, notes, (p) => dropped.push(p)),
    maxTokens: 500, providers: ASK_ORDER, ...ASK_TIME,
  });
  // Why sentences were left out, counted; never the sentences.
  if (dropped.length) console.warn(`ask: left out ${dropped.length} (${[...new Set(dropped)].join(", ")})`);
  if (!r.ok) return { status: "error", message: r.reason === "unconfigured" ? UNSET : BUSY };
  return { status: "ok", provider: PROVIDER_NAME[r.provider], ...r.data };
}

export type AnalyzeState = { status: "ok"; provider: string; verdict: Verdict } | AiError;

/**
 * The final verdict by the AI analyst (lib/verdict/analyst.ts): the page's evidence pack and, optionally, the buyer's
 * question; the answer is fact-checked against that same pack (every reason's numbers in the facts it cites, the hard
 * limits applied) before it's returned. Phone numbers and emails are taken out of every fact before anything leaves.
 */
export async function analyzeCarAction(input: { facts: unknown; question: unknown; token: unknown }): Promise<AnalyzeState> {
  const parsed = parseFacts(input.facts);
  if (!parsed) return { status: "error", message: "Run a check first: the verdict is worked out from what it found." };
  const facts = parsed.map((f) => ({ ...f, text: redact(f.text).text }));
  const q = redact(str(input.question, ANALYST_LIMITS.question).trim()).text;
  const question = q.length >= 3 ? q : null;

  const blocked = await gate(input.token);
  if (blocked) return blocked;

  const r = await aiJson({ messages: analystMessages(facts, question), validate: (raw) => checkVerdict(raw, facts, question), maxTokens: 1_400, deadlineMs: 45_000 });
  if (!r.ok) return { status: "error", message: r.reason === "unconfigured" ? UNSET : BUSY };
  return { status: "ok", provider: PROVIDER_NAME[r.provider], verdict: r.data };
}

export type HistoryReadState = { status: "ok"; provider: string; ai: AiHistory; sentText: string } | AiError;

/** "Read my Carfax / AutoCheck": the report's text (pasted or OCR) and, optionally, the screenshot. */
export async function readHistoryAction(input: { text: unknown; image: unknown; token: unknown }): Promise<HistoryReadState> {
  // Phone numbers and emails out before anything leaves; the quotes are checked against exactly what was sent.
  const sentText = redact(str(input.text, HISTORY_LIMITS.text)).text;
  const image = typeof input.image === "string" && input.image.length <= HISTORY_LIMITS.image && HISTORY_IMAGE.test(input.image) ? input.image : null;
  if (sentText.trim().length < 40 && !image) return { status: "error", message: "Paste more of the report, or attach a clearer screenshot." };

  const blocked = await gate(input.token);
  if (blocked) return blocked;

  const r = await aiJson({
    messages: historyMessages(sentText, image),
    vision: !!image,
    validate: (raw) => checkHistoryRead(raw, sentText),
    maxTokens: 2_500,
  });
  if (!r.ok) return { status: "error", message: r.reason === "unconfigured" ? UNSET : BUSY };
  return { status: "ok", provider: PROVIDER_NAME[r.provider], ai: r.data, sentText };
}

export type ListingReadState = { status: "ok"; provider: string; read: ListingRead | null } | AiError;

/**
 * "Double-check with free AI": a second reader for the pasted listing. Every fact must quote the page; the
 * check runs again with this reading compared in (`mergeAiRead`), so nothing here is shown on its own.
 */
export async function readListingAiAction(input: { text: unknown; token: unknown }): Promise<ListingReadState> {
  // Phone numbers and emails out before anything leaves; the quotes are checked against exactly what was sent.
  const sent = redact(str(input.text, LISTING_READ_LIMIT)).text;
  if (sent.trim().length < 40) return { status: "error", message: "Paste more of the listing first." };

  const blocked = await gate(input.token);
  if (blocked) return blocked;

  const r = await aiJson({ messages: listingReadMessages(sent), validate: (raw) => (raw && typeof raw === "object" ? checkListingRead(raw, sent) ?? {} : null), maxTokens: 700, deadlineMs: 30_000 });
  if (!r.ok) return { status: "error", message: r.reason === "unconfigured" ? UNSET : BUSY };
  return { status: "ok", provider: PROVIDER_NAME[r.provider], read: Object.keys(r.data).length ? r.data : null };
}

export type DealReadState = { status: "ok"; provider: string; read: AiDealRead | null } | AiError;

/**
 * "Double-check with free AI" on the dealer's numbers: the paper's text (the buyer's details already taken out
 * on the device, and again here) read by a second reader that must quote the paper for every line.
 */
export async function readDealSheetAction(input: { text: unknown; token: unknown }): Promise<DealReadState> {
  const sent = redactDealSheet(str(input.text, DEAL_READ_LIMIT)).text;
  if (sent.replace(/\s/g, "").length < 30) return { status: "error", message: "Attach or paste the dealer's numbers first." };

  const blocked = await gate(input.token);
  if (blocked) return blocked;

  const r = await aiJson({ messages: dealReadMessages(sent), validate: (raw) => (raw && typeof raw === "object" ? checkDealRead(raw, sent) ?? { lines: [], loan: {} } : null), maxTokens: 2_000, deadlineMs: 40_000 });
  if (!r.ok) return { status: "error", message: r.reason === "unconfigured" ? UNSET : BUSY };
  return { status: "ok", provider: PROVIDER_NAME[r.provider], read: r.data.lines.length || Object.keys(r.data.loan).length ? r.data : null };
}

export type DashState ={ status: "ok"; provider: string; dash: DashRead } | AiError;

/** "Dashboard photo check": the odometer and the warning lights in a photo of the instrument cluster. */
export async function readDashAction(input: { image: unknown; token: unknown }): Promise<DashState> {
  const image = typeof input.image === "string" && input.image.length <= HISTORY_LIMITS.image && HISTORY_IMAGE.test(input.image) ? input.image : null;
  if (!image) return { status: "error", message: "Attach a photo of the dashboard (engine running)." };

  const blocked = await gate(input.token);
  if (blocked) return blocked;

  const r = await aiJson({ messages: dashMessages(image), vision: true, validate: checkDash, maxTokens: 400 });
  if (!r.ok) return { status: "error", message: r.reason === "unconfigured" ? UNSET : BUSY };
  return { status: "ok", provider: PROVIDER_NAME[r.provider], dash: r.data };
}

export type DealerResult = { url: string; host: string; checked: "read" | "not-this-car" | "robots" | "failed"; page: DealerPage | null; by: string | null };
export type DealerState = { status: "ok"; results: DealerResult[]; at: string } | AiError;

/** "Check the dealers for me": up to 5 listing pages of this VIN, opened safely, read for status, price and fees. */
export async function checkDealersAction(input: { urls: unknown; vin: unknown; token: unknown }): Promise<DealerState> {
  const vin = normalizeVin(str(input.vin, 20));
  if (!vin || !checkVin(vin).ok) return { status: "error", message: "Needs the car's VIN." };
  const urls = [...new Set((Array.isArray(input.urls) ? input.urls : []).map((u) => str(u, 600)).filter((u) => allowedUrl(u)))].slice(0, 5);
  if (!urls.length) return { status: "error", message: "No dealer pages to check for this car." };

  const blocked = await gate(input.token);
  if (blocked) return blocked;

  const results = await Promise.all(
    urls.map(async (url): Promise<DealerResult> => {
      const host = new URL(url).hostname.replace(/^www\./, "");
      const page = await safeFetchPage(url);
      if (!page.ok) return { url, host, checked: page.reason === "robots" ? "robots" : "failed", page: null, by: null };
      const text = pageText(page.html);
      if (!pageHasVin(text, vin)) return { url, host, checked: "not-this-car", page: null, by: null };
      const ld = jsonLdListing(page.html, vin);
      if (ld?.price && ld.status) return { url, host, checked: "read", page: mergeDealer(ld, null), by: "the page's own listing data" };
      const r = await aiJson({ messages: dealerMessages(relevantText(text, vin), vin), validate: (raw) => checkDealerRead(raw, text), maxTokens: 600, deadlineMs: 25_000 });
      return { url, host, checked: "read", page: mergeDealer(ld, r.ok ? r.data : null), by: r.ok ? PROVIDER_NAME[r.provider] : ld ? "the page's own listing data" : null };
    }),
  );
  return { status: "ok", results, at: new Date().toISOString() };
}
