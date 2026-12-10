import Link from "next/link";
import type { Fit, FitStatus } from "@/lib/rules/rules";

const MARK: Record<FitStatus, { sign: string; tone: string; word: string }> = {
  met: { sign: "✓", tone: "text-good", word: "Met" },
  unmet: { sign: "✕", tone: "text-bad", word: "Not met" },
  unknown: { sign: "?", tone: "text-warn", word: "Not known yet" },
};

const HEAD: Record<FitStatus, string> = {
  met: "Meets all your rules",
  unmet: "Doesn't meet your rules",
  unknown: "Not confirmed against your rules yet",
};

/** This car against the owner's rules (Settings → My rules): each rule met, not met or not known, and from where. */
export function RulesFit({ fit }: { fit: Fit }) {
  if (!fit.items.length) return null;
  const order = { unmet: 0, unknown: 1, met: 2 } as const;
  const items = [...fit.items].sort((a, b) => order[a.status] - order[b.status]);
  return (
    <section aria-labelledby="rules-fit" className={`rounded-lg border-l-4 px-5 py-4 ${fit.overall === "unmet" ? "border-l-bad bg-bad-soft" : fit.overall === "unknown" ? "border-l-warn bg-warn-soft" : "border-l-good bg-good-soft"}`}>
      <h2 id="rules-fit" className="font-semibold">{HEAD[fit.overall]}</h2>
      <ul className="mt-2 space-y-1">
        {items.map((i) => (
          <li key={i.id} className="flex gap-2">
            <span className={`w-4 shrink-0 font-bold ${MARK[i.status].tone}`} aria-hidden>{MARK[i.status].sign}</span>
            <span>
              <span className="sr-only">{MARK[i.status].word}: </span>
              <strong>{i.rule}.</strong> {i.detail}.
            </span>
          </li>
        ))}
      </ul>
      {fit.pluses.length > 0 && <p className="mt-2 text-sm">Also: {fit.pluses.join("; ")}.</p>}
      <p className="mt-2 text-sm text-muted">
        Your rules, from <Link href="/settings#rules" className="link">Settings</Link>.
      </p>
    </section>
  );
}
