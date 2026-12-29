import type { PolicyAnswer } from "@/lib/profile/check";

/** The nationwide rules' answer for a pasted car, by the same decision as the board (lib/profile/check). Never a green light. */
export function PolicyCheck({ answer }: { answer: PolicyAnswer }) {
  const tone = answer.status === "Ruled out" ? "border-l-bad" : answer.status === "Needs review" ? "border-l-warn" : "border-l-border-strong";
  return (
    <section aria-labelledby="policy-check" className={`mb-6 rounded border border-l-4 border-border bg-surface p-4 text-sm ${tone}`}>
      <h2 id="policy-check" className="font-semibold">Your nationwide rules: {answer.status.toLowerCase()}</h2>
      {answer.against.length > 0 && <ul className="mt-2 list-disc space-y-1 pl-5">{answer.against.map((t) => <li key={t}>{t}</li>)}</ul>}
      {answer.open.length > 0 && <p className="mt-2 text-muted">Not proven yet: {answer.open.join(", ")}.</p>}
    </section>
  );
}
