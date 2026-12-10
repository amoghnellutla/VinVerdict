/**
 * A PC collector run's report, as stored and shown on the Auto search page (Amogh, 2026-12-09: "needs to be automated
 * and easily shown to me automatically"): every search page it read (linked, with listings read / fit / new) and every
 * listing that fit (linked). The collector sends it; `cleanRun` keeps only well-formed fields (short plain text, https
 * links, whole numbers, capped lists), so nothing else can ride along. Pure.
 */

export type RunPage = { search: string; searchId: number | null; where: string; url: string | null; read: number; fit: number; added: number };
export type RunFit = { url: string; label: string; where: string; search: string };
export type CollectorRun = { at: string; pages: RunPage[]; fits: RunFit[]; deals: number };

const text = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, max) : "");
const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.min(100_000, Math.floor(v)) : 0);
const url = (v: unknown) => {
  if (typeof v !== "string" || v.length > 1_000) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:" ? u.toString() : null;
  } catch {
    return null;
  }
};

export function cleanRun(raw: unknown, now = new Date()): CollectorRun | null {
  const r = raw as { pages?: unknown; fits?: unknown; deals?: unknown } | null;
  if (!r || typeof r !== "object" || !Array.isArray(r.pages)) return null;
  const pages: RunPage[] = r.pages.slice(0, 150).flatMap((x) => {
    const p = x as Record<string, unknown>;
    const where = text(p?.where, 60);
    return where ? [{ search: text(p.search, 80), searchId: Number.isInteger(p.searchId) ? (p.searchId as number) : null, where, url: url(p.url), read: int(p.read), fit: int(p.fit), added: int(p.new ?? p.added) }] : [];
  });
  const fits: RunFit[] = (Array.isArray(r.fits) ? r.fits : []).slice(0, 400).flatMap((x) => {
    const f = x as Record<string, unknown>;
    const u = url(f?.url);
    return u ? [{ url: u, label: text(f.label, 140) || u, where: text(f.where, 60), search: text(f.search, 80) }] : [];
  });
  if (!pages.length) return null;
  return { at: now.toISOString(), pages, fits, deals: int(r.deals) };
}

/** The phone note after a run, only when new cars fit (Amogh's choice): "5 new cars fit: Camry Hybrid (4), Accord (1)". */
export function runSummary(run: Pick<CollectorRun, "pages">): string | null {
  const bySearch = new Map<string, number>();
  for (const p of run.pages) if (p.added > 0) bySearch.set(p.search, (bySearch.get(p.search) ?? 0) + p.added);
  const total = [...bySearch.values()].reduce((a, b) => a + b, 0);
  if (!total) return null;
  return `${total} new car${total === 1 ? "" : "s"} fit: ${[...bySearch].map(([s, n]) => `${s} (${n})`).join(", ")}`;
}
