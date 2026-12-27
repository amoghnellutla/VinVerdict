import type { RankedCar } from "@/lib/deal/rank";

/**
 * Price + dealer fee against miles for the similar cars (muted dots) and this car (the one accent dot, labelled),
 * with the typical cost at each mileage (dashed: the middle moved along the slope measured on the same cars), and the
 * buyer's offer and walk-away lines.
 * Each dot names its car on hover and opens its listing. The table under it carries the same data as text.
 */
type Props = { cars: RankedCar[]; price: number; miles: number; median: number; per10k: number | null; offer?: number | null; walk?: number | null };

export function DealChart(props: Props) {
  if (props.cars.filter((c) => c.miles != null).length < 3) return null;
  return (
    <figure className="mt-2">
      {/* Two drawings so the text stays readable: wide on a computer, narrower (larger text) on a phone. */}
      <div className="hidden sm:block"><Plot {...props} W={640} H={260} ticksX={5} /></div>
      <div className="sm:hidden"><Plot {...props} W={360} H={240} ticksX={3} /></div>
      <figcaption className="text-sm text-muted">
        Each dot is a similar car for sale at its price plus dealer fee (hover for which; click to open it). The dashed line is the typical cost at each mileage; below it is cheaper than usual for its miles. The green lines are your offer and where to walk away.
      </figcaption>
    </figure>
  );
}

function Plot({ cars, price, miles, median, per10k, offer, walk, W, H, ticksX }: Props & { W: number; H: number; ticksX: number }) {
  const pts = cars.filter((c) => c.miles != null);
  const L = 56, R = 16, T = 14, B = 34;
  const xs = [...pts.map((c) => c.miles!), miles];
  const ys = [...pts.map((c) => c.cost), price, ...(offer ? [offer] : []), ...(walk ? [walk] : [])];
  const pad = (lo: number, hi: number, f: number) => [lo - (hi - lo) * f, hi + (hi - lo) * f] as const;
  const [x0, x1] = pad(Math.min(...xs), Math.max(...xs), 0.04);
  const [y0, y1] = pad(Math.min(...ys), Math.max(...ys), 0.08);
  const x = (m: number) => L + ((m - x0) / (x1 - x0 || 1)) * (W - L - R);
  const y = (p: number) => T + (1 - (p - y0) / (y1 - y0 || 1)) * (H - T - B);
  const ticks = (lo: number, hi: number, n: number) => {
    const step = Math.pow(10, Math.floor(Math.log10((hi - lo) / n || 1)));
    const nice = [1, 2, 5, 10].map((m) => m * step).find((s) => (hi - lo) / s <= n) ?? step * 10;
    const out: number[] = [];
    for (let v = Math.ceil(lo / nice) * nice; v <= hi; v += nice) out.push(v);
    return out;
  };
  const k = (n: number) => `${Math.round(n / 1000)}k`;
  const usd = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;
  // Typical price at each mileage: the middle (adjusted) price, moved along the measured slope.
  const typical = (m: number) => median * Math.pow(1 + (per10k ?? 0), (m - miles) / 10_000);
  const line = [x0, x1].map((m) => `${x(m).toFixed(1)},${y(typical(m)).toFixed(1)}`).join(" ");
  const labelLeft = x(miles) > W - 140;

  return (
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label={`Price plus dealer fee against miles for ${pts.length} similar cars; this car is ${usd(price)} at ${miles.toLocaleString("en-US")} miles.`}>
        {ticks(y0, y1, 4).map((v) => (
          <g key={`y${v}`}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--color-border)" strokeWidth={1} />
            <text x={L - 8} y={y(v)} dy="0.32em" textAnchor="end" fontSize={11} fill="var(--color-muted)">{usd(v)}</text>
          </g>
        ))}
        {ticks(x0, x1, ticksX).map((v) => (
          <text key={`x${v}`} x={x(v)} y={H - B + 18} textAnchor={x(v) > W - R - 24 ? "end" : x(v) < L + 24 ? "start" : "middle"} fontSize={11} fill="var(--color-muted)">{k(v)} mi</text>
        ))}
        <polyline points={line} fill="none" stroke="var(--color-muted)" strokeWidth={1.5} strokeDasharray="4 4" />
        {([[offer, "Offer price"], [walk, "Walk-away price"]] as const).map(([v, label]) =>
          v ? (
            <g key={label}>
              <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="var(--color-good)" strokeWidth={1.5} />
              <text x={label === "Offer price" ? L + 4 : W - R - 4} y={y(v) + (label === "Offer price" ? 14 : -5)} textAnchor={label === "Offer price" ? "start" : "end"} fontSize={11} fontWeight={600} fill="var(--color-good)" stroke="var(--color-background)" strokeWidth={3} paintOrder="stroke">{label} {usd(v)}</text>
            </g>
          ) : null,
        )}
        {pts.map((c) => {
          const dot = (
            <circle cx={x(c.miles!)} cy={y(c.cost)} r={4.5} fill="var(--color-muted)" fillOpacity={0.75} stroke="var(--color-background)" strokeWidth={2}>
              <title>{`${[c.year, c.model, c.trim].filter(Boolean).join(" ")}: ${usd(c.price)}${c.cost !== c.price ? ` + ${usd(c.cost - c.price)} fee` : ""}, ${c.miles!.toLocaleString("en-US")} mi${c.state ? `, ${c.state}` : ""}${c.url ? " (click to open)" : ""}`}</title>
            </circle>
          );
          // Only http(s) links open (the listing link comes from a listing feed; ExternalLink's rule, inside the drawing).
          return c.url && /^https?:\/\//i.test(c.url) ? (
            <a key={c.id} href={c.url} target="_blank" rel="noopener noreferrer">{dot}</a>
          ) : (
            <g key={c.id}>{dot}</g>
          );
        })}
        <circle cx={x(miles)} cy={y(price)} r={6.5} fill="var(--color-accent)" stroke="var(--color-background)" strokeWidth={2}>
          <title>{`This car: ${usd(price)}, ${miles.toLocaleString("en-US")} mi`}</title>
        </circle>
        <text x={x(miles) + (labelLeft ? -10 : 10)} y={y(price)} dy="0.32em" textAnchor={labelLeft ? "end" : "start"} fontSize={12} fontWeight={600} fill="var(--color-foreground)" stroke="var(--color-background)" strokeWidth={4} paintOrder="stroke">
          This car {usd(price)}
        </text>
      </svg>
  );
}
