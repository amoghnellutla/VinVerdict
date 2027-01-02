import type { ReactNode } from "react";
import { CopyButton } from "@/components/CopyButton";
import { CarOptions } from "@/components/CarOptions";
import { ExternalLink } from "@/components/ExternalLink";
import { Mark, type Tone } from "@/components/searches/DeepAnswer";
import { usd } from "@/lib/format";
import { carFill } from "@/lib/listing/paste";
import { linkedDeep, type DeepOption } from "@/lib/searches/car-options";
import { CALL_TEXT, favours, TAG_TEXT, type Alt, type BuyerReport, type Call, type Line, type Tag } from "@/lib/buyer-report/report";
import type { Earlier } from "@/lib/buyer-report/latest";

/**
 * One buyer's report (deep check v2), top to bottom in the order a buyer decides: the call and why, what must check
 * out, his rules, the car, its life story, the photos, the seller, the money, the cost to own, what to do before
 * buying (with the message for the seller), the inspection list, what would change the call and what couldn't be
 * checked. Server-rendered and plain text throughout (the report comes from listing pages); every outside link goes
 * through ExternalLink. Only the Copy button runs in the browser. Prints as a clean paper report.
 */

const CALL_TONE: Record<Call, Tone> = { buy: "good", "buy-if": "ask", "not-as-listed": "bad", skip: "bad" };
const CALL_COLOR: Record<Call, string> = { buy: "text-good", "buy-if": "text-warn", "not-as-listed": "text-bad", skip: "text-bad" };
const CALL_EDGE: Record<Call, string> = { buy: "border-l-good", "buy-if": "border-l-warn", "not-as-listed": "border-l-bad", skip: "border-l-bad" };
const TAG_CLASS: Record<Tag, string> = { record: "bg-accent-soft text-accent", seller: "bg-warn-soft text-warn", estimate: "bg-surface-muted text-muted" };
const RULE: Record<BuyerReport["rules"][number]["status"], { tone: Tone; label: string }> = {
  met: { tone: "good", label: "Met" },
  unmet: { tone: "bad", label: "Not met" },
  unknown: { tone: "ask", label: "Not known yet" },
};

const miles = (n: number) => `${n.toLocaleString("en-US")} mi`;
const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
const host = (href: string) => {
  try {
    return new URL(href).hostname.replace(/^www\./, "");
  } catch {
    return "the source";
  }
};

/** A text message to the seller, ready to send from the phone (iOS and Android both read `?&body=`). */
export function smsHref(phone: string, body: string): string | null {
  const digits = phone.replace(/\D/g, "");
  return digits.length === 10 ? `sms:+1${digits}?&body=${encodeURIComponent(body)}` : null;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="grid gap-x-8 gap-y-2 border-t border-border py-6 md:grid-cols-[11rem_minmax(0,1fr)]">
      <h4 className="text-lg font-bold md:pt-0.5">{title}</h4>
      <div className="min-w-0 max-w-[72ch] text-[0.97rem]">{children}</div>
    </section>
  );
}

function Sub({ children }: { children: ReactNode }) {
  return <h5 className="mt-5 text-[0.95rem] font-semibold first:mt-0">{children}</h5>;
}

function None({ children }: { children: ReactNode }) {
  return <p className="text-muted">{children}</p>;
}

/** Where a line comes from: its tag, then its source (linked when there's one to open). */
function Meta({ tag, source, href }: { tag: Tag; source?: string | null; href?: string | null }) {
  return (
    <span className="text-sm text-muted">
      {" "}
      <span className={`tag ${TAG_CLASS[tag]}`}>{TAG_TEXT[tag]}</span>
      {source || href ? (
        <>
          {" "}
          {href ? <ExternalLink href={href} className="link">{source ?? host(href)}</ExternalLink> : source}
        </>
      ) : null}
    </span>
  );
}

function Lines({ items, empty }: { items: Line[]; empty: string }) {
  if (!items.length) return <None>{empty}</None>;
  return (
    <ul className="space-y-2.5 leading-snug">
      {items.map((l, k) => (
        <li key={k}>
          {l.text}
          <Meta tag={l.tag} source={l.source} href={l.href} />
        </li>
      ))}
    </ul>
  );
}

function Bullets({ items }: { items: string[] }) {
  return (
    <ul className="list-disc space-y-1 pl-5 leading-snug marker:text-muted">
      {items.map((x, k) => (
        <li key={k}>{x}</li>
      ))}
    </ul>
  );
}

function AltOptions({ a, deep }: { a: Alt; deep: Record<string, DeepOption> }) {
  return <CarOptions car={a.name} url={a.url} place={a.place ?? null} fill={carFill(a)} deep={linkedDeep(deep, a.url)} />;
}

function CarFacts({ year, mi, price, cost, feesIn }: { year?: number | null; mi: number | null; price: number; cost: number; feesIn: boolean }) {
  return (
    <dl className="nums mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-0.5 text-[0.95rem]">
      {year !== undefined && (
        <>
          <dt className="text-muted">Year</dt>
          <dd>{year ?? "not given"}</dd>
        </>
      )}
      <dt className="text-muted">Miles</dt>
      <dd>{mi != null ? miles(mi) : "not given"}</dd>
      <dt className="text-muted">Asking</dt>
      <dd>{usd(price)}</dd>
      <dt className="text-muted">All in</dt>
      <dd>{feesIn ? `${usd(cost)} with fees` : `${usd(cost)}, fees not included`}</dd>
    </dl>
  );
}

/**
 * `deep`: every kept deep check by listing, for this car and the ones it's compared with. `held`: what keeps the car off
 * Best so far now (lib/searches/standing): a kept "Buy it" is then said as that day's answer, not as the call, and a "Buy only if" as what it still lacked.
 */
export function BuyerReportView({ report: r, id, earlier, gone, deep = {}, held = null }: { report: BuyerReport; id?: string; earlier?: Earlier | null; gone?: string | null; deep?: Record<string, DeepOption>; held?: string | null }) {
  const facts = [usd(r.price), r.miles != null ? miles(r.miles) : null, r.vin ? `VIN ${r.vin}` : null].filter(Boolean).join(" · ");
  const sms = r.phone && r.message ? smsHref(r.phone, r.message) : null;
  const { money } = r;
  const hold = held && favours(r.call) ? held.replace(/\.$/, "") : null;
  return (
    <article id={id} aria-label={`Buyer's report: ${r.name}`} className="scroll-mt-24 break-words">
      {/* The call: what to do with this car, unmistakable at a glance. */}
      <header className={`rounded-md border border-border border-l-[6px] bg-surface p-5 sm:p-6 print:break-inside-avoid ${hold ? "border-l-warn" : CALL_EDGE[r.call]}`}>
        <h3 className="text-xl sm:text-2xl">{r.name}</h3>
        <p className="nums mt-1 text-[0.95rem] text-muted">
          {facts}
          <span className="block">Deep-checked {day(r.at)}</span>
          {gone && <span className="block font-semibold text-bad">{gone}: this report is kept for the record.</span>}
        </p>
        <p className={`mt-4 flex items-start gap-3 text-[1.9rem] font-extrabold leading-tight tracking-tight sm:text-4xl ${hold ? "text-warn" : CALL_COLOR[r.call]}`}>
          <span className="mt-1.5 [&>svg]:h-7 [&>svg]:w-7" aria-hidden>
            <Mark tone={hold ? "ask" : CALL_TONE[r.call]} />
          </span>
          <span>{hold ? "Not on Best so far now" : CALL_TEXT[r.call]}</span>
        </p>
        {hold && <p className="mt-3 max-w-[68ch] text-lg leading-snug">{hold}. {r.call === "buy" ? <>On {day(r.at)} this deep check said &ldquo;{CALL_TEXT[r.call]}&rdquo;</> : <>This deep check, from {day(r.at)}, still had open questions</>}{r.why.length ? ", from what it read that day:" : "."}</p>}
        {!hold && r.headline && <p className="mt-3 max-w-[68ch] text-lg leading-snug">{r.headline}</p>}
        {r.why.length > 0 && (
          <div className="mt-3 max-w-[68ch]">
            <Bullets items={r.why} />
          </div>
        )}
        {r.conditions.length > 0 && (
          <div className="mt-5 max-w-[68ch]">
            <p className="font-semibold">{hold ? "Still to settle that day" : "Buy only if"}</p>
            <ul className="mt-1 space-y-1">
              {r.conditions.map((c, k) => (
                <li key={k} className="flex items-start gap-2 leading-snug">
                  <Mark tone="ask" />
                  <span>{c}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {earlier && (
          <div className="mt-5 max-w-[68ch] rounded-md border border-border-strong bg-surface-muted p-3 leading-snug">
            <p className="flex items-start gap-2">
              <Mark tone="bad" />
              <span>
                <span className="font-semibold">
                  An earlier deep check of this car ({day(earlier.at)}
                  {earlier.elsewhere ? `, at another listing: ${earlier.elsewhere}` : ""}) said {CALL_TEXT[earlier.call]}.
                </span>{" "}
                This check didn&apos;t find that again, which doesn&apos;t clear it.
                {earlier.elsewhere ? " What it says about the car carries over; that seller's own terms (price, payment) don't." : ""}
              </span>
            </p>
            {earlier.why.length > 0 && (
              <div className="mt-1.5">
                <Bullets items={earlier.why} />
              </div>
            )}
          </div>
        )}
        {r.instead && (
          <div className="mt-5 max-w-[68ch] leading-snug">
            <span className="font-semibold">Already found: </span>
            {r.instead.name}
            {", "}
            {[r.instead.miles != null ? miles(r.instead.miles) : null, `${usd(r.instead.cost)}${r.instead.feesIn ? " with fees" : ""}`].filter(Boolean).join(", ")}.
            <AltOptions a={r.instead} deep={deep} />
          </div>
        )}
        {r.url && (
          // This page is the deep check: with no newer answer kept, its results are this very report.
          <CarOptions
            className="mt-4"
            car={r.name}
            url={r.url}
            place={r.place ?? null}
            fill={carFill({ ...r, url: r.url })}
            deep={linkedDeep(deep, r.url) ?? (id ? { href: `#${id}`, note: "this report" } : undefined)}
            gone={!!gone}
          />
        )}
      </header>

      <div className="mt-2">
        <Section title="Your rules">
          {r.rules.length ? (
            <ul className="space-y-3">
              {r.rules.map((x, k) => (
                <li key={k} className="flex items-start gap-2.5 leading-snug">
                  <Mark tone={RULE[x.status].tone} />
                  <div className="min-w-0">
                    <p>
                      <span className="font-semibold">{x.rule}</span>{" "}
                      <span className="text-sm text-muted">{RULE[x.status].label}</span>
                    </p>
                    {x.detail && <p className="text-muted">{x.detail}</p>}
                    {x.settle && (
                      <p className="mt-0.5">
                        To settle it: {x.href ? <ExternalLink href={x.href} className="link">{x.settle}</ExternalLink> : x.settle}
                      </p>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <None>No saved rules were checked.</None>
          )}
        </Section>

        <Section title="The car">
          <Lines items={r.car} empty="Nothing about the car itself came back this time." />
        </Section>

        <Section title="Its life story">
          {r.timeline.length > 0 && (
            <ol className="ml-1 border-l border-border-strong">
              {r.timeline.map((t, k) => (
                <li key={k} className="relative pb-3 pl-5 last:pb-0 print:break-inside-avoid">
                  <span aria-hidden className="absolute -left-[5px] top-[0.55rem] h-2.5 w-2.5 rounded-full bg-accent" />
                  <p className="nums text-sm font-semibold text-muted">{t.when}</p>
                  <p className="leading-snug">
                    {t.text}
                    <Meta tag={t.tag} />
                  </p>
                </li>
              ))}
            </ol>
          )}
          {r.story.length > 0 && (
            <div className={r.timeline.length ? "mt-4" : ""}>
              <Lines items={r.story} empty="" />
            </div>
          )}
          {!r.timeline.length && !r.story.length && <None>No history came back this time.</None>}
        </Section>

        <Section title="Photos">
          {r.photos ? (
            <>
              <p className="text-muted">
                {r.photos.total > r.photos.read ? `Looked at ${r.photos.read} of the listing's ${r.photos.total} photos.` : `Looked at ${r.photos.read} ${r.photos.read === 1 ? "photo" : "photos"} from the listing.`}
              </p>
              {r.photos.seen.length > 0 && (
                <>
                  <Sub>What they show</Sub>
                  <Lines items={r.photos.seen} empty="" />
                </>
              )}
              {r.photos.missing.length > 0 && (
                <>
                  <Sub>What they leave out</Sub>
                  <ul className="space-y-1">
                    {r.photos.missing.map((m, k) => (
                      <li key={k} className="flex items-start gap-2 leading-snug">
                        <Mark tone="ask" />
                        <span>{m}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          ) : (
            <None>The photos weren&apos;t read this time.</None>
          )}
        </Section>

        <Section title="The seller">
          <Lines items={r.seller} empty="Nothing came back about the seller." />
        </Section>

        <Section title="Money">
          {money.fair ? (
            <Lines items={[money.fair]} empty="" />
          ) : (
            <None>No fair price this time.</None>
          )}
          <Sub>Out the door</Sub>
          <dl className="nums divide-y divide-border border-y border-border">
            {money.otd.lines.map((l, k) => (
              <div key={k} className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
                <dt className="min-w-0 flex-1 basis-48">
                  {l.label}
                  {l.note && <span className="block text-sm text-muted">{l.note}</span>}
                </dt>
                <dd className={l.amount != null ? "font-semibold" : "font-semibold text-warn"}>{l.amount != null ? usd(l.amount) : "unknown, ask"}</dd>
              </div>
            ))}
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 py-2">
              <dt className="min-w-0 flex-1 basis-48 font-semibold">Total</dt>
              <dd className={money.otd.total != null ? "text-lg font-bold" : "font-semibold text-warn"}>{money.otd.total != null ? usd(money.otd.total) : "not known yet"}</dd>
            </div>
          </dl>
          {(money.otd.note || money.otd.href) && (
            <p className="mt-2 text-[0.95rem]">
              {money.otd.note}
              {money.otd.href && (
                <>
                  {" "}
                  <ExternalLink href={money.otd.href} className="link text-sm">State tax rules</ExternalLink>
                </>
              )}
            </p>
          )}
          {money.offer && (
            <>
              <Sub>Your offer</Sub>
              <p>{money.offer}.</p>
            </>
          )}
          {money.leverage.length > 0 && (
            <>
              <Sub>What gives you room to negotiate</Sub>
              <Bullets items={money.leverage} />
            </>
          )}
          {money.alternatives.length > 0 && (
            <>
              <Sub>Side by side with cars already found</Sub>
              <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div className="rounded-md border border-border-strong bg-surface-muted p-3 print:break-inside-avoid">
                  <p className="font-semibold leading-snug">This car</p>
                  <CarFacts year={Number(/^(19|20)\d\d\b/.exec(r.name)?.[0]) || null} mi={r.miles} price={r.price} cost={money.otd.total ?? r.price} feesIn={money.otd.total != null} />
                </div>
                {money.alternatives.map((a: Alt, k) => (
                  <div key={k} className="rounded-md border border-border p-3 print:break-inside-avoid">
                    <p className="font-semibold leading-snug">{a.name}</p>
                    <CarFacts year={a.year} mi={a.miles} price={a.price} cost={a.cost} feesIn={a.feesIn} />
                    {a.note && <p className="mt-1 text-sm text-muted">{a.note}</p>}
                    <AltOptions a={a} deep={deep} />
                  </div>
                ))}
              </div>
            </>
          )}
        </Section>

        <Section title="Cost to own">
          <Lines items={r.costs} empty="No running costs on record for this car this time." />
          <Sub>Recalls for this model</Sub>
          {r.recalls.length ? (
            <>
              <ul className="space-y-4">
                {r.recalls.map((c) => (
                  <li key={c.id} className="leading-snug print:break-inside-avoid">
                    <p>
                      <span className="font-mono font-semibold">{c.id}</span>
                      {c.part && <span className="text-muted"> · {c.part}</span>}
                    </p>
                    <p className="mt-0.5">{c.what}</p>
                    {c.risk && (
                      <p className="mt-0.5">
                        <span className="font-semibold">Risk: </span>
                        {c.risk}
                      </p>
                    )}
                    {c.fix && (
                      <p className="mt-0.5">
                        <span className="font-semibold">Fix: </span>
                        {c.fix}
                      </p>
                    )}
                    <p className="mt-0.5 text-sm">
                      <span className={`tag ${TAG_CLASS.record}`}>{TAG_TEXT.record}</span>{" "}
                      <ExternalLink href={c.href} className="link">Check this VIN on NHTSA</ExternalLink>
                    </p>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-sm text-muted">A recall is free at any dealer of the brand. Ask whether each one was done on this car.</p>
            </>
          ) : (
            <None>None came back in this check.</None>
          )}
        </Section>

        <Section title="Before you buy">
          {r.steps.length > 0 && (
            <ol className="list-decimal space-y-2 pl-5 leading-snug marker:font-semibold marker:text-muted">
              {r.steps.map((s, k) => (
                <li key={k} className="pl-1">
                  {s.text}
                  {s.href && (
                    <>
                      {" "}
                      <ExternalLink href={s.href} className="link text-sm">Open {host(s.href)}</ExternalLink>
                    </>
                  )}
                </li>
              ))}
            </ol>
          )}
          {r.message && (
            <div className="mt-4 rounded-md border border-border-strong bg-surface p-4 print:break-inside-avoid">
              <p className="text-sm font-semibold">Message for the seller{r.phone ? ` · ${r.phone}` : ""}</p>
              <p className="mt-1.5 leading-relaxed">{r.message}</p>
              <p className="mt-1 text-sm text-muted">VinVerdict never sends it: you do, from your phone.</p>
              <div className="mt-3 flex flex-wrap gap-2 print-hidden">
                <CopyButton text={r.message} label="Copy the message" />
                {sms && (
                  <a href={sms} className="btn btn-secondary">
                    Text it
                  </a>
                )}
              </div>
            </div>
          )}
        </Section>

        <Section title="Inspection list">
          {r.checklist.length ? (
            <>
              <p className="mb-2 text-muted">Hand this to the shop, or check it yourself at the car.</p>
              <ul className="space-y-1.5">
                {r.checklist.map((c, k) => (
                  <li key={k} className="flex items-start gap-2.5 leading-snug">
                    <span aria-hidden className="mt-[0.3rem] inline-block h-3.5 w-3.5 shrink-0 rounded-[3px] border border-border-strong" />
                    <span>{c}</span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <None>No extra checks for this car beyond a normal pre-purchase inspection.</None>
          )}
        </Section>

        <Section title="What would change the call">
          {r.changeMind.length ? <Bullets items={r.changeMind} /> : <None>Nothing named this time.</None>}
        </Section>

        <Section title="What couldn't be checked">
          {r.gaps.length ? <Bullets items={r.gaps} /> : <None>Every check in the deep check ran.</None>}
          <p className="mt-4 text-sm text-muted">
            {r.by === "ai"
              ? "The reasons for the call were written by a free AI model; code checked every claim against the facts. The rest is built by code from what the checks found."
              : "Built by code from what the checks found (the free AI wasn't used this time)."}
          </p>
        </Section>
      </div>
    </article>
  );
}
