import { ExternalLink } from "@/components/ExternalLink";
import { carName } from "@/lib/deal/market";
import type { Reviewed } from "@/lib/searches/review";

/**
 * Every car this search shows, at its price plus dealer fee (up) against its typical price (across): the typical price
 * already allows for its year, miles, trim and region (the trained price model, or the simpler yardstick), so cars of
 * different years sit on one fair chart. On the diagonal = a typical price; below it = cheaper than typical, by the
 * vertical gap, which can also mean something is wrong with the car. Only a car on Best so far is green or labelled
 * (`isBest`, lib/searches/standing); each dot opens its listing. The list of cars under the chart has the same as text.
 */
const TONE = {
  best: { fill: "var(--color-good)", r: 6.5, label: "On Best so far" },
  held: { fill: "var(--color-muted)", r: 4, label: "Not on Best so far" },
  overpay: { fill: "var(--color-bad)", r: 4, label: "Priced over most similar cars" },
} as const;
type Kind = keyof typeof TONE;

type Pt = { r: Reviewed; typical: number; kind: Kind };

export function ValueChart({ cars, isBest }: { cars: Reviewed[]; isBest: (r: Reviewed) => boolean }) {
  const pts: Pt[] = cars.filter((r) => r.typical != null && r.tier != null && !r.stop).map((r) => ({ r, typical: r.typical!, kind: isBest(r) ? "best" : r.tier === "overpay" ? "overpay" : "held" }));
  if (pts.length < 8) return null;
  return (
    <figure className="card">
      <h3 className="font-semibold">Every car against its typical price</h3>
      <p className="text-sm text-muted">
        Each dot is one car: what it costs against a typical price for its year, miles and trim. A price far below the line can
        also mean something is wrong with the car.
      </p>
      <div className="mt-2 hidden sm:block"><Plot pts={pts} W={720} H={300} /></div>
      <div className="mt-2 sm:hidden"><Plot pts={pts} W={360} H={260} /></div>
      <figcaption className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-muted">
        {(Object.keys(TONE) as Kind[]).filter((k) => pts.some((p) => p.kind === k)).map((k) => (
          <span key={k} className="inline-flex items-center gap-1.5">
            <svg width="14" height="14" aria-hidden="true"><circle cx="7" cy="7" r={Math.min(TONE[k].r, 6)} fill={TONE[k].fill} /></svg>
            {TONE[k].label}
          </span>
        ))}
        <span>Dashed line: a typical price. Hover a dot for the car; click to open its listing.</span>
      </figcaption>
    </figure>
  );
}

function Plot({ pts, W, H }: { pts: Pt[]; W: number; H: number }) {
  const L = 60, R = 14, T = 12, B = 38;
  const all = pts.flatMap((p) => [p.typical, p.r.cost]);
  const lo = Math.min(...all), hi = Math.max(...all);
  const [v0, v1] = [lo - (hi - lo) * 0.05, hi + (hi - lo) * 0.05];
  const x = (v: number) => L + ((v - v0) / (v1 - v0 || 1)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - v0) / (v1 - v0 || 1)) * (H - T - B);
  const step = (() => {
    const raw = (v1 - v0) / 4;
    const p = Math.pow(10, Math.floor(Math.log10(raw || 1)));
    return [1, 2, 2.5, 5, 10].map((m) => m * p).find((s) => s >= raw) ?? p * 10;
  })();
  const ticks: number[] = [];
  for (let v = Math.ceil(v0 / step) * step; v <= v1; v += step) ticks.push(v);
  const k = (n: number) => `$${(n / 1000).toFixed(n % 1000 ? 1 : 0)}k`;
  const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
  // The cars on Best so far are drawn last, so they sit on top; the one furthest under typical is labelled.
  const order = [...pts].sort((a, b) => Number(a.kind === "best") - Number(b.kind === "best") || (b.r.cost - b.typical) - (a.r.cost - a.typical));
  const last = order[order.length - 1];
  const best = last.kind === "best" ? last : null;
  const labelLeft = !!best && x(best.typical) > W - 170;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`Price plus dealer fee against typical price for ${pts.length} cars; ${pts.filter((p) => p.kind === "best").length || "none"} on Best so far.`}>
      {ticks.map((v) => (
        <g key={v}>
          <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--color-border)" strokeWidth={1} />
          <text x={L - 8} y={y(v)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--color-muted)">{k(v)}</text>
          <text x={x(v)} y={H - B + 16} textAnchor="middle" fontSize={11} fill="var(--color-muted)">{k(v)}</text>
        </g>
      ))}
      <text x={(L + W - R) / 2} y={H - 4} textAnchor="middle" fontSize={11} fill="var(--color-muted)">Typical price for its year, miles and trim</text>
      <text x={12} y={(T + H - B) / 2} textAnchor="middle" fontSize={11} fill="var(--color-muted)" transform={`rotate(-90 12 ${(T + H - B) / 2})`}>Price + dealer fee</text>
      <line x1={x(v0)} y1={y(v0)} x2={x(v1)} y2={y(v1)} stroke="var(--color-muted)" strokeWidth={1.5} strokeDasharray="5 4" />
      {order.map(({ r, typical, kind }) => {
        const t = TONE[kind];
        const tip = `${carName(r.car)}, ${r.car.miles != null ? `${r.car.miles.toLocaleString("en-US")} mi` : "miles not shown"}${r.car.state ? `, ${r.car.state}` : ""}: ${usd(r.cost)}, typical ${usd(typical)}. ${t.label}. Click to open the listing.`;
        const dot = (
          <circle cx={x(typical)} cy={y(r.cost)} r={t.r} fill={t.fill} fillOpacity={kind === "held" ? 0.55 : 0.9} stroke="var(--color-background)" strokeWidth={2}>
            <title>{tip}</title>
          </circle>
        );
        return /^https?:\/\//i.test(r.url) ? (
          <ExternalLink key={r.id} href={r.url} className="">{dot}</ExternalLink>
        ) : (
          <g key={r.id}>{dot}</g>
        );
      })}
      {best && (
        <text x={x(best.typical) + (labelLeft ? -10 : 10)} y={y(best.r.cost)} dy="0.32em" textAnchor={labelLeft ? "end" : "start"} fontSize={12} fontWeight={600} fill="var(--color-foreground)" stroke="var(--color-background)" strokeWidth={4} paintOrder="stroke">
          {usd(best.r.cost)}, {usd(Math.abs(best.typical - best.r.cost))} {best.typical >= best.r.cost ? "under" : "over"}
        </text>
      )}
    </svg>
  );
}
