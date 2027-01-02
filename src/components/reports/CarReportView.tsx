import type { ReactNode } from "react";
import { CopyButton } from "@/components/CopyButton";
import { CarOptions } from "@/components/CarOptions";
import { PriceCardLines } from "@/components/reports/PriceCardLines";
import { ExternalLink } from "@/components/ExternalLink";
import { WhileCurrent } from "@/components/searches/WhileCurrent";
import type { CarReport, Topic } from "@/lib/searches/car-report";
import type { DeepOption } from "@/lib/searches/car-options";

/**
 * One car's report (lib/searches/car-report), the seven topics in order. On paper the full copy breaks between topics;
 * the quick copy (html.print-quick) keeps all seven, with only the first lines of the two QUICK leaves out. Plain text only.
 */
const TONE: Record<CarReport["verdict"]["outcome"], string> = { best: "text-good", review: "text-bad", excluded: "text-bad", checking: "text-warn", unavailable: "text-muted" };
/** The topics the quick, two-page copy keeps whole. The others keep two rows, their first auction note and the next step. */
const QUICK = new Set<Topic["id"]>(["decision", "value", "history", "budget", "dealer"]);

/** `listing`: the car's own listing, its paste and its deep check, for its options under the name. `until`: how long a "best" answer holds on a page left open. */
export function CarReportView({ rep, until = null, attach, listing }: { rep: CarReport; until?: string | null; attach?: ReactNode; listing: { url: string; fill?: string; deepLink: DeepOption | null; taken?: boolean; place: string | null } }) {
  const at = new Date(rep.at).toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York", timeZoneName: "short" });
  return (
    <>
      <header className="border-b border-border pb-4">
        <p className="text-sm text-muted">
          Car report, revision {rep.revision}, built {at}
          {rep.pending.length ? `; partial: ${rep.pending.length} check${rep.pending.length === 1 ? "" : "s"} still missing` : ""}
        </p>
        <h1 className="mt-1 text-2xl font-semibold [text-wrap:balance]">{rep.name}</h1>
        {rep.vin && <p className="nums text-sm text-muted [overflow-wrap:anywhere]">VIN {rep.vin}</p>}
        <CarOptions car={rep.name} url={listing.url} place={listing.place} fill={listing.fill} deep={listing.deepLink} gone={listing.taken} />
        <WhileCurrent until={until}>
        <p className={`report-verdict mt-3 text-xl font-semibold ${TONE[rep.verdict.outcome]}`}>{rep.verdict.head}</p>
        <ul className="mt-1 list-disc pl-5">
          {rep.verdict.reasons.map((x) => <li key={x}>{x}.</li>)}
        </ul>
        <p className="mt-2 text-sm"><span className="font-semibold">What would change this:</span> {rep.verdict.change}</p>
        </WhileCurrent>
      </header>
      {rep.topics.map((t, n) => (
        <section key={t.id} className="report-topic mt-6" aria-labelledby={`t-${t.id}`}>
          <h2 id={`t-${t.id}`} className="text-lg font-semibold">{n + 1}. {t.title}</h2>
          {t.id === "value" && rep.price && <PriceCardLines card={rep.price} />}
          <dl className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-[minmax(10rem,14rem)_1fr]">
            {t.rows.map((row, k) => (
              <div key={`${row.label}${row.value}`} className={`contents ${k > 1 && !QUICK.has(t.id) && row.label !== "Miles a year" ? "report-full-only" : ""}`}>
                <dt className="text-sm text-muted">{row.label}</dt>
                <dd className="nums mb-1 [overflow-wrap:anywhere]">{row.href ? <ExternalLink href={row.href} className="link">{row.value}</ExternalLink> : row.value}</dd>
              </div>
            ))}
          </dl>
          {t.notes.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">
              {t.notes.map((x, k) => <li key={x} className={QUICK.has(t.id) || (t.id === "auction" && k === 0) ? undefined : "report-full-only"}>{x}</li>)}
            </ul>
          )}
          {t.next && <p className="mt-2 text-sm"><span className="font-semibold">Next:</span> {t.next.replace(/\.$/, "")}.</p>}
          {t.id === "history" && attach}
          {t.id === "dealer" && (
            <div className="report-message mt-3 rounded-md border border-border p-3">
              <p className="text-sm font-semibold">Message to the seller (copy, edit, send it yourself)</p>
              <p className="mt-1 whitespace-pre-wrap">{rep.message}</p>
              <div className="mt-2 print-hidden">
                <CopyButton text={rep.message} label="Copy the message" className="btn btn-secondary" />
              </div>
            </div>
          )}
        </section>
      ))}
    </>
  );
}
