/**
 * What "Compare finalists" needs from a saved car, kept with it in My list when it's saved (lib/workspace/local.ts).
 * Small and plain: the price and what it covers, the miles (or that they're disputed), the open concerns, the running
 * cost the page worked out, and which checks were done. Read back field by field, like the rest of the list, because a
 * stored or imported file can be edited by anyone.
 */

/**
 * What a price figure covers. `before-tax`: the ad's price with the fees and required products it names, but not tax
 * or registration. `otd`: an out-the-door figure the ad itself states (tax and registration included, as it says).
 * `none`: no usable figure (no price, two prices, or a price that only holds with money down or the dealer's loan).
 */
export type PriceScope = "before-tax" | "otd" | "none";

export type PriceBasis = {
  scope: PriceScope;
  /** The ad's own price figure (a balance after a required down payment stays the balance here). */
  advertised: number | null;
  /** The known mandatory amount for this scope; null when it can't be known. Never a guess. */
  subtotal: number | null;
  /** What the figure is made of, in words ("$21,298 + $799 dealer fee, before tax and registration"). */
  what: string;
  /** A total the seller reported (a required product removed), kept apart from the ad's own figure. */
  sellerTotal: number | null;
  /** Why there's no figure, when scope is `none`. */
  gap: string | null;
  /** What the ad leaves open that could still be added ("its dealer fees"), so the figure isn't certain. Older saves: absent. */
  open?: string | null;
};

/** A concern as saved: its title, how serious, and (saves since VV-R1) the finding's id, so the same fact said
 * different ways groups without reading its words (lib/workspace/issues.ts). */
export type Concern = { title: string; severity: "stop" | "verify"; code?: string };

export type CompareSnapshot = {
  price: PriceBasis;
  /** The ad's miles (null when not given or disputed); `disputed` is format.ts `disputeLine`; `unsure` the ad's two readings. */
  miles: { value: number | null; disputed: string | null; unsure: string | null };
  concerns: Concern[];
  /** Fuel and upkeep per year as the result page worked it out (EPA MPG, the page's defaults); null when it couldn't. */
  running: { perYear: number; label: string } | null;
  /** A history report's title or accident answer was recorded. */
  historyRead: boolean;
  /** The seller questions (title, lien, inspection, meeting) are all answered. */
  sellerAnswered: boolean;
};

const SCOPES: PriceScope[] = ["before-tax", "otd", "none"];
const MAX_LINE = 400;
const str = (v: unknown, max = MAX_LINE): string | null => (typeof v === "string" ? v.slice(0, max) : null);
const amount = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v < 10_000_000 ? Math.round(v) : null);

/** A stored snapshot from untrusted data, or undefined when it isn't one (the car then falls back to its pasted text). */
export function parseSnapshot(raw: unknown): CompareSnapshot | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const p = (r.price ?? null) as Record<string, unknown> | null;
  const m = (r.miles ?? null) as Record<string, unknown> | null;
  if (!p || typeof p !== "object" || !m || typeof m !== "object") return undefined;
  const scope = SCOPES.find((s) => s === p.scope);
  const what = str(p.what);
  if (!scope || what == null) return undefined;
  const subtotal = amount(p.subtotal);
  // A figure with no amount isn't a figure: treat it as none rather than as $0.
  const price: PriceBasis = {
    scope: scope !== "none" && subtotal == null ? "none" : scope,
    advertised: amount(p.advertised),
    subtotal: scope === "none" ? null : subtotal,
    what,
    sellerTotal: amount(p.sellerTotal),
    gap: str(p.gap) ?? (scope !== "none" && subtotal == null ? "No price figure saved" : null),
    ...(str(p.open) ? { open: str(p.open) } : {}),
  };
  const run = (r.running ?? null) as Record<string, unknown> | null;
  const perYear = run && typeof run === "object" ? amount(run.perYear) : null;
  const label = run && typeof run === "object" ? str(run.label, 120) : null;
  return {
    price,
    // A disputed mileage never carries a number.
    miles: { value: str(m.disputed) ? null : amount(m.value), disputed: str(m.disputed), unsure: str(m.unsure) },
    concerns: Array.isArray(r.concerns)
      ? r.concerns.flatMap((c) => {
          const x = c as Record<string, unknown>;
          const title = str(x?.title, 300);
          const code = typeof x.code === "string" && /^[a-z0-9-]{1,40}$/.test(x.code) ? x.code : null;
          return title && (x.severity === "stop" || x.severity === "verify") ? [{ title, severity: x.severity as Concern["severity"], ...(code ? { code } : {}) }] : [];
        }).slice(0, 12)
      : [],
    running: perYear != null && perYear > 0 && label ? { perYear, label } : null,
    historyRead: r.historyRead === true,
    sellerAnswered: r.sellerAnswered === true,
  };
}
