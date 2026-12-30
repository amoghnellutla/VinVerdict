/**
 * Test-only: one car's answer read off every surface, from what's stored in ./world: the board and its report as a page
 * loads them, the collector's own standing (what its phone notes are judged by), the pasted-ad check, and the facts an AI
 * review may use. A test file mocks the edges (database, NHTSA, web push) before it imports this.
 */
import { analyzeListing } from "@/lib/analyze";
import { POST } from "@/app/api/collector/route";
import { loadProfile } from "@/app/searches/load";
import { readPaste } from "@/lib/evidence/paste";
import { ALL_DONE } from "@/lib/searches/fixtures/deep-ok";
import { decide, evidenceRev } from "@/lib/searches/eligibility";
import type { Reviewed } from "@/lib/searches/review";
import { listSearches } from "@/lib/searches/store";
import { listingKey } from "@/lib/searches/run-view";
import { decisionForCheck, policyAnswer } from "../check";
import type { Observation } from "../evidence";
import { evidenceOf } from "../evidence";
import { gatesOf, outcomeOf, vinOf } from "../facts";
import { NATIONWIDE_SEDAN } from "../policy";
import { offerReport } from "../report";
import { skeptic, type SkepticInput } from "../reviewers";
import { numbered, readSkeptic } from "../skeptic-ai";
import type { GateId, Range } from "../types";
import { cashWords, deliveredWords, rowFor } from "../view";
import { KEY, MARKER, OWNER, track, w } from "./world";

export type Card = { u: string; t: string; p?: 1; g?: [number, number]; age?: number };
export const ask = async (o: object, who = OWNER) => {
  const r = await POST(new Request("https://x.example/api/collector", { method: "POST", body: JSON.stringify({ key: KEY[who], deep: [], since: new Date(Date.now() - 3_600_000).toISOString(), ...o }) }));
  return { status: r.status, ...(await r.json()) };
};
export const find = (items: Card[], o: object = {}, who = OWNER) => ask({ op: "add", search: who === OWNER ? MARKER : 19, items, room: 100, ...o }, who);

/** The deep checks the PC holds: complete, made on the evidence as the site has it now. Stands in for op "deep", which reads pages and asks an AI. */
export async function deepNow(urls: string[]) {
  const p = await loadProfile(await searches());
  return (p?.input.decided ?? []).filter((x) => [x.r, ...(x.r.merged ?? [])].some((y) => urls.includes(y.url))).map(({ r }) => {
    const d = decide(r, { now: new Date(), twins: p!.input.decided.map((x) => x.r) });
    return {
      key: listingKey(r.url), url: r.url, name: "Test car", price: r.price, miles: r.car.miles ?? null, at: new Date().toISOString(), vin: r.vin ?? r.car.vin ?? null, decision: "closer-look", headline: "Worth a closer look", by: "ai", reasons: [], confirmed: [], assumptions: [], money: null, todo: [], changeMind: [],
      fit: { year: r.car.year ?? null, make: r.car.make ?? null, model: r.car.model ?? null, hybrid: r.car.hybrid ?? null, price: r.price, fee: null, color: null, title: { status: "unknown", from: null }, accident: { status: "unknown", from: null } },
      priced: true, note: null, report: { call: "buy-if", url: `https://x.example/reports#${r.id}`, saved: true }, open: [], done: ALL_DONE, rev: evidenceRev(r, d),
    };
  });
}
export const PAGES = [{ search: "Nationwide", where: "cars.example", read: 9, fit: 9 }];
/** A finished run's report: every listing stored now is one it saw, unless `report` says otherwise. */
export const run = (deep: object[] = [], o: object = {}, who = OWNER, report: object = {}) =>
  ask({ op: "run", deep, report: { pages: PAGES, fits: w.found.filter((r) => r.user_id === who).map((r) => ({ url: r.url, label: "car", where: "cars.example", search: "Nationwide" })), deep, ...report }, ...o }, who);
export const flush = (deep: object[] = [], o: object = {}, who = OWNER) => ask({ op: "flush", deep, ...o }, who);

/** He pastes a report about one of his listings, as app/actions/searches `attachReportAction` keeps it. */
export function attach(url: string, text: string, who = OWNER) {
  const row = w.found.find((r) => r.url === url && r.user_id === who);
  if (!row) return { ok: false as const, message: "That listing isn't one of yours." };
  const got = readPaste(text, { ownVin: row.vin ?? row.car.vin, detail: true });
  if (got.ok) track(who, url, { reports: [...(row.track?.reports ?? []), got.report] });
  return got;
}
export const searches = async () => { const s = await listSearches(); return s.ok ? s.value : []; };

export type Said = { vin: string | null; offer: string; policy: string | undefined; evidence: string; status: string; cash: string; delivered: string; gates: Record<GateId, string> };
/** Every surface's own answer about the car at `url`. Null where the car isn't on it. */
export async function surfaces(url: string, who = OWNER) {
  const login = w.login;
  w.login = who;
  const all = await searches();
  const p = await loadProfile(all);
  // A car on several sites is one row on the board, under the listing it goes by.
  const is = (r: Reviewed) => r.url === url || r.alsoOn.some((a) => a.url === url) || (r.merged ?? []).some((m) => m.url === url);
  const found = p && rowFor(p.input, is);
  const x = found?.x ?? null;
  w.login = login;
  if (!p || !found || !x) return { board: null, report: null, facts: null, row: null, x: null, ai: null, p };
  const gates = Object.fromEntries((gatesOf(x.decision) ?? []).map((g) => [g.id, g.state])) as Record<GateId, string>;
  const facts = p.input.facts(x);
  const said: Said = { vin: vinOf(x.r), offer: listingKey(x.r.url), policy: x.decision.policyRev, evidence: evidenceRev(x.r, x.decision), status: outcomeOf(x.decision), cash: found.row.cash, delivered: found.row.delivered, gates };
  const report = offerReport({ r: found.x.r, row: found.row, money: found.money, at: new Date(), gaps: p.board.gaps });
  const observations = evidenceOf(x.r, { now: new Date(), twins: p.input.decided.map((y) => y.r), decision: x.decision }).observations;
  return { board: said, report, facts, row: found.row, x, p, ai: aiOf(observations, vinOf(x.r), facts.money?.delivered ?? null) };
}
/** What an AI review is given and what it may add: the car's own facts, and a check that refuses anything else. */
function aiOf(evidence: Observation[], vin: string | null, delivered: Range | null) {
  const i: SkepticInput = { evidence, vin, now: new Date(), policy: NATIONWIDE_SEDAN, delivered, mpg: null, alternatives: [] };
  const lines = numbered(i);
  return { lines, challenge: skeptic(i), read: (raw: unknown) => readSkeptic(raw, lines) };
}

/** Where the collector's last request had this offer: what its phone notes are written from and judged by. */
export function standingOf(url: string) {
  const s = w.standing.find((x) => x.urls.some((u) => listingKey(u) === listingKey(url)));
  if (!s) return null;
  const { r, decision: d } = s.x;
  return { flag: s.flag, said: { vin: vinOf(r), offer: listingKey(r.url), policy: d.policyRev, evidence: evidenceRev(r, d), status: outcomeOf(d), cash: cashWords(r, s.money), delivered: deliveredWords(s.money), gates: Object.fromEntries((gatesOf(d) ?? []).map((g) => [g.id, g.state])) as Record<GateId, string> } };
}

/** The same ad pasted into the site, with no search, report or deep check behind it. */
export async function pasted(text: string) {
  const all = await searches();
  const d = decisionForCheck(await analyzeListing(text), all);
  return d && { decision: d, answer: policyAnswer(d)!, gates: Object.fromEntries((gatesOf(d) ?? []).map((g) => [g.id, g.state])) as Record<GateId, string> };
}
