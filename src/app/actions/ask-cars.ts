"use server";

import { loadBoard, lookParts } from "@/app/searches/load";
import { aiJson } from "@/lib/ai/client";
import { ASK_ORDER } from "@/lib/ai/providers";
import { answerCars, CARS_QUESTION, compareCars, NO_QUERY, PAY_WARNING, paysFirst, readCars, type CarsAnswer, type CarsQuery } from "@/lib/assistant/cars";
import { carsMessages, checkCarsRead, cleanQuery } from "@/lib/assistant/cars-ai";
import { askedCars, waitingAsShown } from "@/lib/assistant/cars-from";
import { takeGuestAllowance } from "@/lib/guest/allowance";
import { ownerAccount } from "@/lib/plan/entitlements";
import { rateLimit } from "@/lib/rate-limit";
import { redact } from "@/lib/report/redact";
import { listSearches } from "@/lib/searches/store";

export type AskCarsState = { status: "ok"; answer: CarsAnswer; /** The parts of the question nothing could look up. */ unread: string[]; query: CarsQuery | null } | { status: "error"; message: string };

const PER_MINUTE = 20;
const CANT = "That isn't something VinVerdict can look up about the cars it found. Ask by model, year, price, miles, place, color, title or when it was found, or ask why a car isn't on Best so far.";

/**
 * "Ask about your cars" (owner only): the board's own decisions, read again for this question, so the answer is what
 * Auto search shows now. Code reads the question (lib/assistant/cars); only one it can't fully read goes to a free AI,
 * which turns it into the same query and is sent the question alone, never a car. Nothing is stored and nothing paid is called.
 */
export async function askCarsAction(input: { question: unknown; was?: unknown }): Promise<AskCarsState> {
  const who = await ownerAccount();
  if (!who) return { status: "error", message: "Your login has expired. Reload the page and log in again." };
  if (!rateLimit(`ask-cars:${who.id}`, PER_MINUTE, 60_000)) return { status: "error", message: "That's a lot of questions in a minute. Wait a moment and ask again." };
  const question = typeof input?.question === "string" ? redact(input.question.slice(0, CARS_QUESTION).trim()).text : "";
  if (question.length < 3) return { status: "error", message: "Type a question about the cars VinVerdict found." };
  const was = cleanQuery(input.was);

  const searches = await listSearches();
  const board = searches.ok ? await loadBoard(searches.value).catch(() => null) : null;
  if (!searches.ok || !board) return { status: "error", message: "Couldn't read your cars just now. Try again in a minute." };
  const pool = askedCars(board.view.groups.every, board.now, board.where);

  const careful = (a: CarsAnswer): CarsAnswer => (paysFirst(question) ? { ...a, text: `${PAY_WARNING} ${a.text}` } : a);
  const two = compareCars(question, pool, board.now);
  if (two) return { status: "ok", answer: careful(two.answer), unread: two.left, query: null };
  let { query, left } = readCars(question, pool, was);
  if ((!query || left.length) && pool.length && (await takeGuestAllowance("ai_owner", who.id)) === "ok") {
    const r = await aiJson({ messages: carsMessages(question, pool, was), validate: (raw) => checkCarsRead(raw, question, pool), maxTokens: 300, providers: ASK_ORDER, deadlineMs: 8_000, perProviderMs: 4_000 });
    // What code read for certain stays: the AI only fills in what was left.
    if (r.ok) {
      const { query: ai, unread, used } = r.data;
      // A part code couldn't read counts as used only when the AI says which words it used, and never just because it left them out.
      const next = query ? merged(query, ai) : ai;
      const gained = JSON.stringify(next) !== JSON.stringify(query);
      left = [...new Set([...left.filter((t) => !(gained && used.some((u) => u.length > 2 && t.toLowerCase().includes(u.toLowerCase()))) && !unread.some((u) => overlap(u, t))), ...unread])];
      query = next;
    }
  }
  if (!query && paysFirst(question)) return { status: "ok", answer: { text: PAY_WARNING, meaning: null, rows: [], more: 0, points: [] }, unread: [], query: null };
  if (!query) return { status: "error", message: CANT };
  const answer = answerCars(query, pool, board.now);
  // Their order needs each one's target price, which takes a moment: only worked out for an answer that lists them.
  const waiting = new Set(pool.filter((c) => c.section === "waiting").map((c) => c.key));
  const ordered = waiting.size > 1 && answer.rows.some((r) => waiting.has(r.key)) ? answerCars(query, waitingAsShown(pool, pageOrder(board, searches.value)), board.now) : answer;
  return { status: "ok", answer: careful(ordered), unread: pool.length ? left : [], query };
}

/** The waiting cars as the page lists them: his own searches' first, then the nationwide ones. None when it can't be worked out: the board's order stands. */
function pageOrder(board: Awaited<ReturnType<typeof loadBoard>>, searches: Parameters<typeof lookParts>[1]): string[] {
  try {
    const { own, nation } = lookParts(board, searches);
    return [...own.rows, ...(nation?.rows ?? [])].filter((r) => r.section === "waiting").map((r) => r.key);
  } catch (e) {
    console.error("ask order", e instanceof Error ? e.message.slice(0, 120) : "");
    return [];
  }
}
const overlap = (a: string, b: string) => a.toLowerCase().includes(b.toLowerCase()) || b.toLowerCase().includes(a.toLowerCase());
/** Every figure code used, so the AI can't use one again ("over 20k" as a limit of $20,000). */
const figures = (q: CarsQuery) => new Set(Object.values(q).filter((v): v is number => typeof v === "number"));
const merged = (code: CarsQuery, ai: CarsQuery): CarsQuery =>
  Object.fromEntries(Object.entries(code).map(([k, v]) => { const x = ai[k as keyof CarsQuery]; return [k, JSON.stringify(v) === JSON.stringify(NO_QUERY[k as keyof CarsQuery]) && !(typeof x === "number" && figures(code).has(x)) ? x : v]; })) as CarsQuery;
