import type { PriceCard } from "@/lib/deal/offers";
import { ExternalLink } from "@/components/ExternalLink";

/**
 * A price that isn't settled (lib/deal/offers): what each source shows, what's left between them and what to do. With
 * `sources`, the arithmetic, times, conditions and links open under it; the car's report lists them itself. Plain text only.
 */
export function PriceCardLines({ card, sources = false }: { card: PriceCard; sources?: boolean }) {
  return (
    <div className="mt-1">
      <p className="font-semibold">{card.head}</p>
      <p className="nums mt-0.5">{card.estimate}</p>
      {card.why && <p className="nums mt-0.5">{card.why}</p>}
      <p className="mt-0.5">{card.ask}.</p>
      {sources && (
        <details className="mt-1 text-sm">
          <summary className="cursor-pointer font-semibold">Compare sources</summary>
          <dl className="mt-1 space-y-1">
            {card.rows.map((x) => (
              <div key={`${x.label}${x.value}`}>
                <dt className="text-muted">{x.label}</dt>
                <dd className="nums [overflow-wrap:anywhere]">{x.href ? <ExternalLink href={x.href} className="link">{x.value}</ExternalLink> : x.value}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </div>
  );
}
