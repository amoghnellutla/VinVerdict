"use client";

import { historyReportLink, RATING_TEXT } from "@/lib/report/checks";
import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent, type ReactNode } from "react";
import { CopyButton } from "@/components/CopyButton";
import { ExternalLink } from "@/components/ExternalLink";
import { counts, newProofs, readFor, whatChanged, type CheckRating, type Proof, type ProofMatch, type ProofSummary, type VerdictView } from "@/lib/evidence/combine";
import { readProof, SOURCE_NAME, type ProofKind } from "@/lib/evidence/parse";
import type { LiveListing } from "@/lib/live/parse";
import type { OcrProgress } from "@/lib/ocr";
import { FILE_ACCEPT, FILE_TYPES_TEXT, pickFiles, readFiles } from "@/lib/read-files";
import { verifyLinks } from "@/lib/sources";
import { aiProofRead, needsConfirm, type AiHistory } from "@/lib/ai/history-read";
import { AiHistoryRead, type HistoryReadOk } from "./AiHistoryRead";

/** A piece of proof on the page: what was read, plus a local preview (never uploaded). */
export type Attached = Proof & {
  label: string;
  thumb: string | null;
  movedFrom: ProofKind | null;
  /** A history report's text as read on this device (kept in this page only, for "Read it closely with free AI"). */
  text?: string;
  /** This card is a free AI's reading of another one: what it read, and whether the person confirmed its good news. */
  ai?: { data: AiHistory; sentText: string; provider: string; confirmed: boolean };
};

const MAX_TEXT = 20_000;

/** A pasted page or a screenshot's text as a proof card (sorted to its check by what it shows); null when it isn't one. */
export function proofFromText(text: string, hint: ProofKind | null, label: string, thumb: string | null): Attached | null {
  const read = readProof(text.slice(0, MAX_TEXT), hint);
  const kind = read.kind ?? hint;
  if (!kind) {
    if (thumb) URL.revokeObjectURL(thumb);
    return null;
  }
  return {
    id: crypto.randomUUID(), kind, read, label, thumb, movedFrom: hint && read.kind && read.kind !== hint ? hint : null,
    ...(kind === "history" ? { text: text.slice(0, MAX_TEXT) } : {}),
  };
}

/** A free AI's reading of a history report, as its own card. */
export function aiReadAttached(baseLabel: string, r: HistoryReadOk): Attached {
  return {
    id: crypto.randomUUID(), kind: "history", label: `AI read of ${baseLabel.toLowerCase()}`, thumb: null, movedFrom: null,
    read: aiProofRead(r.ai, r.sentText, false, r.provider),
    ai: { data: r.ai, sentText: r.sentText, provider: r.provider, confirmed: false },
  };
}

const RATING: Record<CheckRating, { text: string; tone: string }> = {
  clear: { text: RATING_TEXT.clear, tone: "bg-good-soft text-good" },
  problem: { text: RATING_TEXT.problem, tone: "bg-bad-soft text-bad" },
  check: { text: RATING_TEXT.check, tone: "bg-warn-soft text-warn" },
  read: { text: RATING_TEXT.read, tone: "bg-surface-muted text-muted" },
  none: { text: RATING_TEXT.none, tone: "bg-surface-muted text-muted" },
};

const ROW_NAME: Record<ProofKind, string> = {
  history: "Carfax or AutoCheck report",
  nhtsa: "NHTSA recall lookup",
  maker: "Maker recall lookup",
  nicb: "NICB VINCheck",
  nmvtis: "NMVTIS title history",
  google: "Search the VIN on Google",
};

type Props = {
  vin: string | null;
  make: string | null;
  live: LiveListing | null;
  proofs: Attached[];
  onProofs: (next: Attached[]) => void;
  summary: ProofSummary;
  /** Owner: findings are kept with the saved car. */
  savedNote: string | null;
  /** AI mode on: whether this person is a visitor (needs the "I'm human" check). Null: AI mode off. */
  ai?: { guest: boolean } | null;
  /** The page's verdict now (headline and findings), for "What changed?" after an attachment. */
  verdict?: VerdictView;
};

/**
 * Free outside checks for this exact VIN, and the proof the person found
 * there. Screenshots are read on this device (lib/ocr.ts) and pasted text
 * stays in the page: nothing is uploaded. Each item is sorted to its check
 * by what it says, rated, and feeds the verdict and the price.
 */
export function CheckYourself({ vin, make, live, proofs, onProofs, summary, savedNote, ai = null, verdict }: Props) {
  const [reading, setReading] = useState<OcrProgress | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // The last attachment and the verdict just before it: "What changed?" compares it with the verdict now.
  const [change, setChange] = useState<{ ids: string[]; before: VerdictView } | null>(null);
  const changed = change && verdict
    ? whatChanged({ added: proofs.filter((p) => change.ids.includes(p.id)), matches: summary.matches, before: change.before, after: verdict })
    : null;
  const changedRow = changed && change ? (
    <WhatChanged
      text={changed.text}
      tone={changed.tone}
      viewId={change.ids.find((id) => proofs.some((p) => p.id === id)) ?? null}
      onUndo={() => {
        const gone = new Set(change.ids);
        latest.current.filter((p) => gone.has(p.id)).forEach((p) => p.thumb && URL.revokeObjectURL(p.thumb));
        onProofs(latest.current.filter((p) => !gone.has(p.id)));
        setChange(null);
      }}
    />
  ) : null;
  // Latest list for the async reader and the unmount cleanup.
  const latest = useRef(proofs);
  useEffect(() => {
    latest.current = proofs;
  }, [proofs]);
  useEffect(() => () => latest.current.forEach((p) => p.thumb && URL.revokeObjectURL(p.thumb)), []);

  const attach = proofFromText;

  /** A free AI's reading of a history report becomes its own card, next to the one it read. */
  function addAiRead(base: Attached, r: HistoryReadOk) {
    onProofs([...latest.current, aiReadAttached(base.label, r)]);
  }

  function confirmAiRead(id: string) {
    onProofs(latest.current.map((p) => (p.id === id && p.ai ? { ...p, ai: { ...p.ai, confirmed: true }, read: aiProofRead(p.ai.data, p.ai.sentText, true, p.ai.provider) } : p)));
  }

  /** The person says a record whose VIN is only partly shown is this car's: it counts from now on (and can be removed). */
  function confirmCar(id: string) {
    onProofs(latest.current.map((p) => (p.id === id ? { ...p, confirmed: true } : p)));
  }

  function add(items: (Attached | null)[], skipped = 0) {
    const read = items.filter((x): x is Attached => x !== null);
    const lost = items.length - read.length;
    // The same report or screenshot twice counts once.
    const { added: ok, repeats } = newProofs(latest.current, read);
    repeats.forEach((p) => p.thumb && URL.revokeObjectURL(p.thumb));
    onProofs([...latest.current, ...ok]);
    if (ok.length && verdict) setChange({ ids: ok.map((x) => x.id), before: verdict });
    const moved = ok.filter((x) => x.movedFrom);
    const parts = [
      repeats.length ? `${repeats.length === 1 ? `"${repeats[0].label}" is` : `${repeats.length} items are`} already attached, so ${repeats.length === 1 ? "it's" : "they're"} counted once.` : "",
      moved.length ? `Moved ${moved.map((x) => `"${x.label}" to ${ROW_NAME[x.kind]}`).join(", ")}: that's what it shows.` : "",
      lost ? `Couldn't tell what ${lost === 1 ? "one item" : `${lost} items`} showed. Add ${lost === 1 ? "it" : "them"} to a check below instead.` : "",
      skipped ? `Skipped ${skipped} file${skipped > 1 ? "s" : ""} (${FILE_TYPES_TEXT}; up to 6 at a time).` : "",
    ].filter(Boolean);
    setNote(parts.join(" ") || null);
  }

  async function addFiles(list: FileList | File[] | null, hint: ProofKind | null) {
    if (reading) return;
    const { files, skipped } = pickFiles(list);
    if (!files.length) {
      setNote(`Pick a ${FILE_TYPES_TEXT}.`);
      return;
    }
    setNote(null);
    setReading({ image: 1, of: files.length, pct: 0, loading: true });
    try {
      const read = await readFiles(files, setReading);
      add(read.map((r) => attach(r.text, hint, r.name, r.thumb)), skipped);
    } catch (err) {
      console.error("proof reading failed", err);
      setNote("Couldn't read those files on this device. Paste the report's text instead.");
    } finally {
      setReading(null);
    }
  }

  function addText(text: string, hint: ProofKind | null) {
    if (text.trim().length < 15) return setNote("Paste more of the page: at least a few lines.");
    add([attach(text, hint, "Pasted text", null)]);
  }

  function remove(id: string) {
    const gone = proofs.find((p) => p.id === id);
    if (gone?.thumb) URL.revokeObjectURL(gone.thumb);
    onProofs(proofs.filter((p) => p.id !== id));
  }

  const links = vin ? verifyLinks(vin, make) : [];
  const historyLink = historyReportLink(live);
  const checked = (Object.values(summary.rating) as CheckRating[]).filter((r) => r !== "none").length;
  const problems = (Object.values(summary.rating) as CheckRating[]).filter((r) => r === "problem").length;

  return (
    <section className="border-t border-border pt-8" id="check-yourself">
      <h2 className="section-title">Check it yourself</h2>
      {!vin ? (
        <p className="max-w-2xl">
          No valid VIN yet. Ask the seller for it: with the VIN you can check open recalls, theft and insurance write-offs, and title
          brands for free or a few dollars. A seller who won&apos;t share it is a reason to stop.
        </p>
      ) : null}
      {/* Reports added from the follow-up box count in the verdict even before there's a VIN: shown here, removable. */}
      {!vin && proofs.length > 0 && (
        <div className="mt-4 max-w-2xl">
          {changedRow}
          <p className="mt-3 text-sm text-muted">Attached so far, counted in the verdict unless it names another car:</p>
          {proofs.map((p) => <ProofCard key={p.id} p={p} vin={null} match={summary.matches[p.id]} onRemove={() => remove(p.id)} onConfirm={() => confirmCar(p.id)} />)}
        </div>
      )}
      {!vin ? null : (
        <>
          <p className="max-w-2xl">
            Don&apos;t take our word for it. Run these checks, then add a screenshot or the page&apos;s text to each one: VinVerdict reads it,
            rates it and counts it in the verdict.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <code className="rounded-md border border-border bg-surface px-3 py-1.5 font-mono text-[1.05rem] tracking-wide">{vin}</code>
            <CopyButton text={vin} label="Copy VIN" />
          </div>

          <ProofMeter rating={summary.rating} checked={checked} problems={problems} />

          <DropBox busy={reading} onFiles={(f) => void addFiles(f, null)} onText={(t) => addText(t, null)} />
          {note && <p role="status" className="mt-3 rounded-md bg-warn-soft px-3 py-2 text-sm text-warn">{note}</p>}
          {changedRow}
          {summary.otherVin.length > 0 && (
            <div className="mt-3 rounded-md bg-warn-soft px-3 py-2 text-sm text-warn">
              <p className="font-semibold">
                {summary.otherVin.length === 1 ? "One item is" : `${summary.otherVin.length} items are`} set aside: nothing in {summary.otherVin.length === 1 ? "it" : "them"} changes this car&apos;s result.
              </p>
              <ul className="mt-1 list-disc space-y-0.5 pl-5">
                {summary.otherVin.map((p) => <li key={p.id}>{summary.matches[p.id]?.why}</li>)}
              </ul>
            </div>
          )}

          <ul className="mt-6 divide-y divide-border border-y border-border">
            <Row
              vin={vin}
              kind="history"
              name={historyLink.name}
              href={historyLink.href}
              cost={historyLink.cost}
              what={historyLink.what}
              rating={summary.rating.history}
              proofs={proofs.filter((p) => p.kind === "history")}
              matches={summary.matches}
              onConfirm={confirmCar}
              busy={reading}
              onFiles={(f) => void addFiles(f, "history")}
              onText={(t) => addText(t, "history")}
              onRemove={remove}
              extra={ai ? (p) => (p.ai ? (
                !p.ai.confirmed && needsConfirm(p.ai.data) ? (
                  <button type="button" className="btn btn-secondary mt-2 text-sm print:hidden" onClick={() => confirmAiRead(p.id)}>
                    Confirm: the report says so
                  </button>
                ) : null
              ) : p.text && counts(summary.matches[p.id]?.match ?? "match") && !proofs.some((x) => x.ai && x.label === `AI read of ${p.label.toLowerCase()}`) ? (
                <AiHistoryRead text={p.text} thumb={p.thumb} guest={ai.guest} onRead={(r) => addAiRead(p, r)} />
              ) : null) : undefined}
            />
            {links.map((l) =>
              l.kind ? (
                <Row
                  vin={vin}
                  key={l.name}
                  kind={l.kind}
                  name={l.name}
                  href={l.href}
                  cost={`${l.cost}${l.vinInLink ? "" : "; paste the VIN"}`}
                  what={l.what}
                  rating={summary.rating[l.kind]}
                  proofs={proofs.filter((p) => p.kind === l.kind)}
                  matches={summary.matches}
                  onConfirm={confirmCar}
                  busy={reading}
                  onFiles={(f) => void addFiles(f, l.kind)}
                  onText={(t) => addText(t, l.kind)}
                  onRemove={remove}
                />
              ) : (
                <li key={l.name} className="grid gap-1 py-4 sm:grid-cols-[14rem_1fr] sm:gap-4">
                  <span>
                    <ExternalLink href={l.href} className="link font-semibold">{l.name}</ExternalLink>
                    <span className="block text-sm text-muted">{l.cost}</span>
                  </span>
                  <span>{l.what}</span>
                </li>
              ),
            )}
          </ul>
          <p className="mt-3 text-sm text-muted">
            Screenshots are read on this device and pasted text stays in this page: nothing is uploaded{ai ? " unless you tap \"Read it closely with free AI\"" : ""}, and it&apos;s gone when you leave.
            {savedNote ? ` ${savedNote}` : ""}
          </p>
        </>
      )}
    </section>
  );
}

/** "Proof checked: 3 of 6": one segment per check, colored by its rating. */
function ProofMeter({ rating, checked, problems }: { rating: Record<ProofKind, CheckRating>; checked: number; problems: number }) {
  const order: ProofKind[] = ["history", "nhtsa", "maker", "nicb", "nmvtis", "google"];
  const color: Record<CheckRating, string> = { clear: "bg-good", problem: "bg-bad", check: "bg-warn", read: "bg-border-strong", none: "bg-surface-muted" };
  return (
    <div className="mt-6">
      <p className="text-sm">
        <strong>Proof checked: {checked} of 6</strong>
        <span className="text-muted">{checked === 0 ? " · add what you find below" : problems ? ` · ${problems} problem${problems > 1 ? "s" : ""} found` : " · nothing wrong so far"}</span>
      </p>
      <div className="mt-2 flex gap-1" aria-hidden>
        {order.map((k) => (
          <span key={k} className={`h-1.5 flex-1 rounded-full transition-colors duration-500 ${color[rating[k]]}`} />
        ))}
      </div>
    </div>
  );
}

/** One place for anything: drop, choose, or paste a screenshot or a report's text. It's sorted to its check. */
function DropBox({ busy, onFiles, onText }: { busy: OcrProgress | null; onFiles: (f: FileList | File[]) => void; onText: (t: string) => void }) {
  const [over, setOver] = useState(false);
  function onDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setOver(false);
    if (e.dataTransfer.files.length) onFiles(e.dataTransfer.files);
    else {
      const t = e.dataTransfer.getData("text");
      if (t.trim()) onText(t);
    }
  }
  function onPaste(e: ClipboardEvent<HTMLTextAreaElement>) {
    const files = Array.from(e.clipboardData.files);
    const t = e.clipboardData.getData("text");
    e.preventDefault();
    if (files.length && !t.trim()) onFiles(files);
    else if (t.trim()) onText(t);
  }
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      className={`mt-5 rounded-lg border-2 border-dashed px-5 py-5 transition-colors ${over ? "border-accent bg-accent-soft" : "border-border-strong"}`}
    >
      <p className="font-semibold">Add a report or screenshot</p>
      <p className="mt-1 text-sm text-muted">
        Carfax, AutoCheck, NICB, a recall page or an auction listing, as a {FILE_TYPES_TEXT}. Drop it here, choose it, or click in the box and
        press Ctrl+V. It&apos;s read on this device and goes to the right check by itself.
      </p>
      <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-start">
        <label className={`btn btn-primary shrink-0 ${busy ? "pointer-events-none opacity-60" : "cursor-pointer"}`}>
          {busy ? progressLabel(busy) : "Choose files"}
          <input type="file" accept={FILE_ACCEPT} multiple className="sr-only" disabled={!!busy} onChange={(e) => { if (e.target.files) onFiles(e.target.files); e.target.value = ""; }} />
        </label>
        <textarea
          rows={2}
          onPaste={onPaste}
          placeholder="…or paste a screenshot or the report's text here"
          className="field min-h-11 flex-1 resize-none text-sm"
          aria-label="Paste a screenshot or report text"
          readOnly={!!busy}
        />
      </div>
    </div>
  );
}

function Row(props: {
  kind: ProofKind;
  vin: string;
  name: string;
  href: string;
  cost: string;
  what: string;
  rating: CheckRating;
  proofs: Attached[];
  matches: Record<string, ProofMatch>;
  onConfirm: (id: string) => void;
  busy: OcrProgress | null;
  onFiles: (f: FileList) => void;
  onText: (t: string) => void;
  onRemove: (id: string) => void;
  /** Extra controls under each card (AI mode). */
  extra?: (p: Attached) => ReactNode;
}) {
  const { vin, name, href, cost, what, rating, proofs, matches, onConfirm, busy, onFiles, onText, onRemove, extra } = props;
  const [pasting, setPasting] = useState(false);
  const [draft, setDraft] = useState("");
  const r = RATING[rating];
  return (
    <li className="py-4">
      <div className="grid gap-1 sm:grid-cols-[14rem_1fr] sm:gap-4">
        <span>
          <ExternalLink href={href} className="link font-semibold">{name}</ExternalLink>
          <span className="block text-sm text-muted">{cost}</span>
        </span>
        <div>
          <div className="flex flex-wrap items-start justify-between gap-2">
            <span>{what}</span>
            <span className={`tag shrink-0 ${r.tone}`}>{r.text}</span>
          </div>
          {proofs.map((p) => (
            <div key={p.id}>
              <ProofCard p={p} vin={vin} match={matches[p.id]} onRemove={() => onRemove(p.id)} onConfirm={() => onConfirm(p.id)} />
              {extra?.(p)}
            </div>
          ))}
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm print:hidden">
            <label className={`link ${busy ? "pointer-events-none opacity-60" : "cursor-pointer"}`}>
              Add file
              <input type="file" accept={FILE_ACCEPT} multiple className="sr-only" disabled={!!busy} onChange={(e) => { if (e.target.files) onFiles(e.target.files); e.target.value = ""; }} />
            </label>
            <button type="button" className="link" onClick={() => setPasting((x) => !x)}>
              {pasting ? "Cancel" : "Paste text"}
            </button>
          </div>
          {pasting && (
            <div className="mt-2">
              <textarea
                rows={4}
                value={draft}
                maxLength={MAX_TEXT}
                onChange={(e) => setDraft(e.target.value)}
                placeholder="Select the results on that page (Ctrl+A, Ctrl+C) and paste them here"
                className="field resize-y text-sm"
              />
              <button
                type="button"
                className="btn btn-secondary mt-2"
                onClick={() => {
                  onText(draft);
                  setDraft("");
                  setPasting(false);
                }}
              >
                Read it
              </button>
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

function ProofCard({ p, vin, match, onRemove, onConfirm }: { p: Attached; vin: string | null; match: ProofMatch | undefined; onRemove: () => void; onConfirm: () => void }): ReactNode {
  const icon = { good: "✓", bad: "✕", warn: "!", info: "·" } as const;
  const tone = { good: "text-good", bad: "text-bad", warn: "text-warn", info: "text-muted" } as const;
  // Whose record it is (lib/evidence/combine proofMatch): another car's, or one waiting for the person to confirm, isn't counted.
  const otherCar = match?.match === "other" || match?.match === "review";
  const unconfirmed = match?.match === "unconfirmed";
  const read = readFor(p, vin);
  const pieces = vin && p.read.byVin?.[vin] ? Object.keys(p.read.byVin).length : 0;
  return (
    <div id={`proof-${p.id}`} className={`proof-in mt-3 flex scroll-mt-20 gap-3 rounded-md border p-3 ${otherCar ? "border-warn/40 bg-warn-soft" : "border-border bg-surface"}`}>
      {p.thumb ? (
        // A local preview (blob: URL) of the person's own screenshot.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={p.thumb} alt={`Screenshot: ${p.label}`} className="h-20 w-28 shrink-0 rounded border border-border object-cover object-top" />
      ) : (
        // A PDF or Word file shows its name; pasted text says so.
        <span className="grid h-20 w-28 shrink-0 place-items-center rounded border border-border bg-surface-muted px-1 text-center text-xs break-all text-muted">
          {p.label === "Pasted text" ? "Pasted text" : p.label.slice(0, 40)}
        </span>
      )}
      <div className="min-w-0 flex-1 text-sm">
        <p className="flex justify-between gap-2">
          <span className="font-semibold">{SOURCE_NAME[p.read.source] === "Unrecognized" ? "Attached" : SOURCE_NAME[p.read.source]}</span>
          <button type="button" onClick={onRemove} className="text-muted hover:text-foreground print:hidden" aria-label={`Remove ${p.label}`}>
            Remove
          </button>
        </p>
        {otherCar && <p className="mt-1 font-semibold text-warn">{match?.why} Not counted for this car.</p>}
        {unconfirmed && (
          <div className="mt-1 text-warn">
            <p>{match?.why} Not counted until you confirm.</p>
            <button type="button" className="link mt-1 print:hidden" onClick={onConfirm}>It&apos;s this car&apos;s record: count it</button>
          </div>
        )}
        {read.findings.length ? (
          <ul className={`mt-1 space-y-0.5 ${otherCar || unconfirmed ? "opacity-60" : ""}`}>
            {read.findings.map((f) => (
              <li key={f.key + f.label} className={tone[f.status]}>
                <span aria-hidden className="inline-block w-4 font-bold">{icon[f.status]}</span>
                {f.label}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-1 text-muted">Nothing VinVerdict could read for sure. Set what it says under the history report, or attach a clearer shot.</p>
        )}
        {p.read.vins.length > 0 && !otherCar && (
          <p className="mt-1 text-xs text-muted">
            {vin ? (pieces ? `It names ${pieces} cars: only the part for this car's VIN is counted.` : "VIN on it matches this car.") : `VIN on it: ${p.read.vins.join(", ")}. The ad gives none: check it matches the car's VIN plate.`}
          </p>
        )}
        {vin && match?.match === "linked" && (
          <p className="mt-1 text-xs text-muted">{match.why ?? "No VIN on it: counted because you added it to this car. Check it's this car's report."}</p>
        )}
      </div>
    </div>
  );
}

/** "What changed?": one line after an attachment, with the card it came from and a way to take it back. */
export function WhatChanged({ text, tone, viewId, onUndo }: { text: string; tone: "changed" | "same" | "waiting"; viewId: string | null; onUndo: () => void }) {
  return (
    <div role="status" className={`mt-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-md border px-3 py-2 text-sm ${tone === "changed" ? "border-accent/40" : tone === "waiting" ? "border-warn/40" : "border-border"}`}>
      <p className="min-w-0 flex-1">
        <span className="font-semibold">What changed: </span>
        {text}
      </p>
      <span className="flex shrink-0 gap-4 print:hidden">
        {viewId && <a href={`#proof-${viewId}`} className="link">View evidence</a>}
        <button type="button" className="link" onClick={onUndo}>Undo</button>
      </span>
    </div>
  );
}

function progressLabel(p: OcrProgress) {
  return p.loading ? `Getting the reader ready… ${p.pct}%` : `Reading ${p.of > 1 ? `${p.image} of ${p.of}` : ""}… ${p.pct}%`;
}
