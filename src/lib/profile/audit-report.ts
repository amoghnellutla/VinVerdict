/**
 * One night's audit as it's kept in the run reports the site already stores (at most 20 of them), and the words for it.
 * It passes through the PC on its way, so it's checked again before it's stored or shown: known fields, plain text, whole
 * numbers, at most ROOM characters. Pure.
 */
import { FINDINGS, KINDS, keepWorst, zero, type AuditCase, type Counts, type Kind, type Memo, type Metrics, type PageRead, type Rate, type Tally } from "./auditor";
import { FIELDS, type Alarm, type Days, type Quarantine, type SourceDay } from "./drift";
import type { Guard } from "./guard";
import { cleanGuard } from "./guard";
import { cleanEvidence } from "@/lib/searches/listed";

export type Skeptic = { key: string; name: string; against: string | null; open: string | null; other: string | null; added: string[]; by: string };
export type AuditReport = {
  rev: 1;
  day: string;
  at: string;
  /** "partial": not everything planned was gone through, so what's missing isn't known to be right. */
  state: "done" | "partial";
  policy: string;
  release: string | null;
  counts: Counts;
  metrics: Metrics;
  alarms: Alarm[];
  quarantine: Quarantine[];
  /** The skeptic's look at the cars recommended now, with who gave it. */
  skeptic: Skeptic[];
  /** What couldn't be measured tonight, and why. */
  gaps: string[];
};

/** With the guard this stays well inside the 200 KB a run report may be (lib/searches/collector-run keeps its own part to 150,000). */
export const ROOM = 10_000;
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const list = (v: unknown, n: number): unknown[] => (Array.isArray(v) ? v.slice(0, n) : []);
const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(10_000_000, Math.floor(v)) : 0);
const iso = (v: unknown) => (typeof v === "string" && v.length <= 40 && !Number.isNaN(Date.parse(v)) ? new Date(v).toISOString() : null);
const day = (v: unknown) => (typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? v : null);
const web = (v: unknown) => (typeof v === "string" && /^https?:\/\//.test(v) && v.length <= 1_000 ? v : null);
const rate = (v: unknown): Rate => { const r = obj(v), of = int(r.of); return { n: Math.min(int(r.n), of), of }; };

export function cleanCounts(raw: unknown): Counts {
  const c = obj(raw), out = zero(), t = obj(c.tallies);
  for (const k of KINDS) {
    const x = obj(t[k]);
    out.tallies[k] = Object.fromEntries((Object.keys(out.tallies[k]) as (keyof Tally)[]).map((f) => [f, int(x[f])])) as Tally;
  }
  const findings = list(c.findings, FINDINGS).flatMap((x) => {
    const f = obj(x), kind = text(f.kind, 30), key = text(f.key, 300);
    return /^[a-z-]+$/.test(kind) && key ? [{ kind: kind as Counts["findings"][number]["kind"], case: text(f.case, 12) as Kind, key, name: text(f.name, 120), url: web(f.url), text: text(f.text, 240) }] : [];
  });
  return { ...out, recovered: rate(c.recovered), blockedAsSold: rate(c.blockedAsSold), corrected: rate(c.corrected), duplicates: rate(c.duplicates), ...keepWorst(findings, int(c.more)), why: Object.fromEntries(Object.entries(obj(c.why)).slice(0, 8).map(([k, n]) => [text(k, 80), int(n)])) };
}
const cleanAlarms = (v: unknown): Alarm[] => list(v, 40).flatMap((x): Alarm[] => {
  const a = obj(x);
  return ["fewer-fields", "silent", "known-page"].includes(a.kind as string) ? [{ source: text(a.source, 60), kind: a.kind as Alarm["kind"], field: FIELDS.find((f) => f === a.field) ?? null, text: text(a.text, 200) }] : [];
});
export const cleanQuarantine = (v: unknown): Quarantine[] => list(v, 40).flatMap((x): Quarantine[] => {
  const q = obj(x), field = FIELDS.find((f) => f === q.field), since = iso(q.since), source = text(q.source, 60);
  return field && since && source ? [{ source, field, since, why: text(q.why, 200) }] : [];
});
function cleanMetrics(v: unknown): Metrics {
  const m = obj(v), r = m.regions === null || m.regions === undefined ? null : obj(m.regions), q = m.queue === null || m.queue === undefined ? null : obj(m.queue);
  const hours = (x: unknown) => (typeof x === "number" ? int(x) : null);
  return {
    regions: r ? { read: int(r.read), of: int(r.of), behind: int(r.behind), never: int(r.never), worstHours: hours(r.worstHours) } : null,
    sources: list(m.sources, 30).map((x) => ({ name: text(obj(x).name, 60), lastSuccess: iso(obj(x).lastSuccess) })).filter((s) => s.name),
    queue: q ? { waiting: int(q.waiting), oldestHours: hours(q.oldestHours) } : null,
    quota: Array.isArray(m.quota) ? list(m.quota, 6).map((x) => ({ name: text(obj(x).name, 40), used: int(obj(x).used), limit: int(obj(x).limit) })) : null,
    noFees: rate(m.noFees), checked: rate(m.checked), wrongVin: rate(m.wrongVin), missed: rate(m.missed), outside: { ...rate(m.outside), main: text(obj(m.outside).main, 60) || null },
    reasons: list(m.reasons, 8).map((x) => ({ code: text(obj(x).code, 40), n: int(obj(x).n) })), best: int(m.best),
  };
}

export function cleanAudit(raw: unknown): AuditReport | null {
  const a = obj(raw), d = day(a.day), at = iso(a.at);
  if (a.rev !== 1 || !d || !at) return null;
  const out: AuditReport = {
    rev: 1, day: d, at, state: a.state === "done" ? "done" : "partial", policy: text(a.policy, 60), release: text(a.release, 60) || null, counts: cleanCounts(a.counts), metrics: cleanMetrics(a.metrics), alarms: cleanAlarms(a.alarms), quarantine: cleanQuarantine(a.quarantine),
    skeptic: list(a.skeptic, 3).map((x) => { const s = obj(x); return { key: text(s.key, 300), name: text(s.name, 120), against: text(s.against, 240) || null, open: text(s.open, 240) || null, other: text(s.other, 240) || null, added: list(s.added, 3).map((t) => text(t, 260)).filter(Boolean), by: text(s.by, 160) }; }),
    gaps: list(a.gaps, 10).map((g) => text(g, 160)).filter(Boolean),
  };
  // The least urgent findings go first when it's too long, and it says how many.
  while (JSON.stringify(out).length > ROOM && out.counts.findings.length) {
    out.counts.findings.pop();
    out.counts.more++;
  }
  return out;
}

/** What a night's work carries from one request to the next, and from one night to the next. */
export type Step = { day: string; plan: AuditCase[]; next: number; counts: Counts };
export function cleanStep(raw: unknown): Step | null {
  const s = obj(raw), d = day(s.day);
  if (!d || !Array.isArray(s.plan) || !s.plan.length) return null;
  const plan = s.plan.slice(0, 5_000).map((x): AuditCase => { const c = obj(x); return { kind: KINDS.find((k) => k === c.kind) ?? "blocked", key: text(c.key, 300), url: web(c.url), at: iso(c.at), price: typeof c.price === "number" ? int(c.price) : null }; });
  return { day: d, plan, next: Math.min(int(s.next), plan.length), counts: cleanCounts(s.counts) };
}
export function cleanMemo(raw: unknown): Memo {
  const m = obj(raw);
  const entries = (v: unknown, n: number) => Object.entries(obj(v)).slice(0, n).filter(([k]) => k.length <= 300);
  return {
    picks: list(m.picks, 500).flatMap((x) => { const p = obj(x), at = iso(p.at), key = text(p.key, 300); return at && key ? [{ key, url: web(p.url) ?? "", at, price: int(p.price) }] : []; }),
    bad: Object.fromEntries(entries(m.bad, 3_000).map(([k, v]) => [k, list(v, 12).filter((x): x is string => typeof x === "string" && /^[0-9a-f]{8}$/.test(x))])),
    out: Object.fromEntries(entries(m.out, 600).flatMap(([k, v]) => { const o = obj(v), at = iso(o.at); return at ? [[k, { at, price: int(o.price), code: text(o.code, 40) }]] : []; })),
  };
}
export function cleanDays(raw: unknown): Days {
  return Object.fromEntries(Object.entries(obj(raw)).slice(0, 60).map(([s, v]) => [s.slice(0, 60), list(v, 30).flatMap((x): SourceDay[] => {
    const r = obj(x), d = day(r.day), n = int(r.n), got = obj(r.got);
    return d ? [{ day: d, n, got: Object.fromEntries(FIELDS.map((f) => [f, Math.min(int(got[f]), n)])) as SourceDay["got"], ...(r.off === true ? { off: true as const } : {}) }] : [];
  })]));
}
/** Pages the PC opened again for the audit, not older than two days: a page says what it said then. */
export const cleanPages = (raw: unknown, now: Date): PageRead[] => list(raw, 24).flatMap((x): PageRead[] => {
  const e = cleanEvidence(x), at = iso(obj(x).at);
  return e && at && now.getTime() - Date.parse(at) < 2 * 86_400_000 && Date.parse(at) <= now.getTime() + 300_000 ? [{ ...e, at }] : [];
});

/** A run report with the audit and the guard it carries. What it says about neither stays unsaid, so an older report is looked at instead. */
export function withNight<R extends object>(run: R, raw: unknown): R & { audit?: AuditReport; guard?: Guard | null } {
  const r = obj(raw), audit = cleanAudit(r.audit);
  return { ...run, ...(audit ? { audit } : {}), ...("guard" in r && r.guard !== undefined ? { guard: cleanGuard(r.guard) } : {}) };
}
/** The newest audit among the stored reports. */
export const auditOf = (reports: object[]): AuditReport | null => {
  for (const r of reports) { const a = cleanAudit((r as { audit?: unknown }).audit); if (a) return a; }
  return null;
};

/** The readers not trusted now, from the newest audit: every review of stored cars leaves out what they said (./drift `setAside`). */
export const doubtedIn = (reports: object[]): Quarantine[] => auditOf(reports)?.quarantine ?? [];

const NAME: Record<Kind, string> = { pick: "Recommended cars", alert: "Notes sent", negative: "Bad news that changed", exclusion: "Cars left out", blocked: "Listings that couldn't be opened" };
const outOf = (r: Rate) => (r.of ? `${r.n} of ${r.of}` : "none to measure");
/** The audit as plain lines, each count with what it's out of. An unaudited car is never called right. */
export function auditLines(a: AuditReport): string[] {
  const t = a.counts.tallies, m = a.metrics;
  return [
    `Audit of ${a.day}${a.state === "partial" ? ", not finished" : ""}: ${KINDS.reduce((s, k) => s + t[k].wrong, 0)} wrong of ${KINDS.reduce((s, k) => s + t[k].checked, 0)} checked`,
    ...KINDS.filter((k) => t[k].planned).map((k) => `${NAME[k]}: ${t[k].planned} of ${t[k].all} looked at, ${t[k].replayed} judged again, ${t[k].reread} held to their own page, ${t[k].unaudited} unaudited, ${t[k].wrong} wrong`),
    `Missed deals: ${m.missed.of ? `${outOf(m.missed)} left out earlier` : "none left out earlier to measure"}. Bad news corrected on the phone: ${outOf(a.counts.corrected)}. Sent twice: ${outOf(a.counts.duplicates)}`,
    `Opened again after a block: ${outOf(a.counts.recovered)}. Blocked taken for sold: ${outOf(a.counts.blockedAsSold)}`,
    m.regions ? `States read: ${m.regions.read} of ${m.regions.of}, ${m.regions.behind} over three days ago, ${m.regions.never} never` : "States read: not measured",
    m.queue ? `Deep checks in line: ${m.queue.waiting}${m.queue.oldestHours != null ? `, the oldest for ${m.queue.oldestHours} hours` : ""}` : "Deep checks in line: not measured",
    `Dealer prices without their fees: ${outOf(m.noFees)}. Deep checks complete: ${outOf(m.checked)}. VINs of another car: ${outOf(m.wrongVin)}`,
    ...(m.outside.main ? [`Found only away from ${m.outside.main}: ${outOf(m.outside)}`] : []),
    ...a.alarms.map((x) => x.text), ...a.quarantine.map((q) => `Not trusted since ${q.since.slice(0, 10)}: ${q.field} from ${q.source === "*" ? "every site" : q.source}`),
    ...(m.best ? [] : m.reasons.length ? [`No car is recommended. Most common reasons: ${m.reasons.slice(0, 4).map((r) => `${r.code} (${r.n})`).join(", ")}`] : []),
    ...a.gaps,
  ];
}
