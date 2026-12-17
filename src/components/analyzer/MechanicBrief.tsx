"use client";

import { useId, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { CopyButton } from "@/components/CopyButton";
import { BRIEF_DEFAULTS, briefText, buildBrief, type Brief, type BriefInput, type BriefOptions } from "@/lib/report/brief";

const noop = () => () => {};

/**
 * "Brief for a mechanic or friend": a one-page summary of this result, previewed before anything leaves the page.
 * Contact details, addresses, links, file names and the full VIN stay out unless ticked (lib/report/brief.ts). Made
 * on this device: printed or copied by the buyer, never uploaded and never given a link.
 */
export function MechanicBrief({ input }: { input: () => BriefInput }) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const printBtn = useRef<HTMLButtonElement>(null);
  const [data, setData] = useState<BriefInput | null>(null);
  const [opts, setOpts] = useState<BriefOptions>(BRIEF_DEFAULTS);
  const brief = useMemo(() => (data ? buildBrief(data, opts) : null), [data, opts]);
  // The printable copy is rendered into <body> (outside the app), so printing it can hide everything else.
  const mounted = useSyncExternalStore(noop, () => true, () => false);

  function open() {
    setData(input());
    dialog.current?.showModal();
  }

  function print() {
    const d = dialog.current;
    const root = document.documentElement;
    // The open dialog sits in the page's top layer: close it so only the brief prints, then bring it back.
    d?.close();
    root.classList.add("print-brief");
    // Undone once printing ends: afterprint, or the print media query turning off where afterprint doesn't fire.
    const media = window.matchMedia("print");
    const done = () => {
      root.classList.remove("print-brief");
      window.removeEventListener("afterprint", done);
      media.removeEventListener("change", onMedia);
    };
    const onMedia = (e: MediaQueryListEvent) => !e.matches && done();
    window.addEventListener("afterprint", done);
    media.addEventListener("change", onMedia);
    window.print();
    d?.showModal();
    printBtn.current?.focus();
  }

  const set = (patch: Partial<BriefOptions>) => setOpts((o) => ({ ...o, ...patch }));
  const edit = (patch: BriefOptions["edits"]) => setOpts((o) => ({ ...o, edits: { ...o.edits, ...patch } }));

  return (
    <>
      <button type="button" className="link text-left" onClick={open} aria-haspopup="dialog">
        Brief for a mechanic or friend
      </button>
      <dialog
        ref={dialog}
        aria-labelledby={`${id}-title`}
        className="m-auto max-h-[calc(100dvh-2rem)] w-[min(52rem,calc(100vw-2rem))] overflow-y-auto rounded-lg border border-border bg-surface p-0 text-foreground backdrop:bg-black/70"
      >
        <div className="space-y-5 p-5 sm:p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 id={`${id}-title`} className="text-xl font-bold">Brief for a mechanic or friend</h2>
              <p className="mt-1 max-w-2xl text-sm text-muted">
                One page with the car, what was found, what&apos;s still open, the key amounts and how old each piece of evidence is. Made on this device:
                nothing is uploaded and there&apos;s no link to it. Print it or copy the text yourself.
              </p>
            </div>
            <button type="button" className="link shrink-0" onClick={() => dialog.current?.close()}>Close</button>
          </div>

          <div className="grid gap-5 md:grid-cols-[17rem_1fr]">
            <div className="space-y-4 text-sm">
              <fieldset>
                <legend className="font-semibold">Add to the brief</legend>
                <p className="text-muted">Off unless you tick it.</p>
                <div className="mt-2 space-y-2">
                  <Tick checked={opts.fullVin} onChange={(v) => set({ fullVin: v })} label="The full VIN" hint="Otherwise the last 6 characters only." />
                  <Tick checked={opts.place} onChange={(v) => set({ place: v })} label="Where the car is (city, state)" hint="Never a street address." disabled={!data?.car.place} />
                  <Tick checked={opts.listingLink} onChange={(v) => set({ listingLink: v })} label="The listing link" disabled={!data?.car.url || !/^https:\/\//i.test(data.car.url)} />
                  <Tick
                    checked={opts.sellerWords}
                    onChange={(v) => set({ sellerWords: v })}
                    label="The seller's own words"
                    hint="They may name people. Emails, phone numbers, addresses, links and file names are still removed."
                    disabled={!data?.sellerWords.trim() && !data?.issues.some((x) => x.fromMessages)}
                  />
                </div>
              </fieldset>
              <fieldset className="space-y-2">
                <legend className="font-semibold">Change a value</legend>
                <p className="text-muted">What you change is marked as yours.</p>
                <label className="block">
                  <span>Car</span>
                  <input className="field mt-1 w-full" value={opts.edits.name ?? ""} placeholder={data?.car.name ?? ""} maxLength={120} onChange={(e) => edit({ name: e.target.value })} />
                </label>
                <label className="block">
                  <span>Miles</span>
                  <input className="field mt-1 w-full" value={opts.edits.miles ?? ""} placeholder={data?.car.miles != null ? data.car.miles.toLocaleString("en-US") : "As you read them"} maxLength={80} onChange={(e) => edit({ miles: e.target.value })} />
                </label>
                <label className="block">
                  <span>Note for the mechanic</span>
                  <textarea className="field mt-1 w-full" rows={3} maxLength={1000} value={opts.note} placeholder="What to look at first, when you can bring it in…" onChange={(e) => set({ note: e.target.value })} />
                </label>
              </fieldset>
              <div className="flex flex-wrap gap-3">
                <button ref={printBtn} type="button" className="btn btn-primary" onClick={print} disabled={!brief}>Print or save as PDF</button>
                {brief && <CopyButton text={briefText(brief)} label="Copy text" />}
              </div>
              {brief && brief.removed > 0 && (
                <p className="text-muted" role="status">{brief.removed} private detail{brief.removed === 1 ? "" : "s"} (contacts, addresses, links, file names or a VIN) left out.</p>
              )}
            </div>

            <div aria-label="Preview" role="region" tabIndex={0} className="max-h-[70vh] overflow-y-auto rounded-md border border-border bg-background p-4 md:max-h-none">
              <p className="mb-3 text-xs font-semibold uppercase tracking-wide text-muted">Preview</p>
              {brief && <BriefSheet brief={brief} />}
            </div>
          </div>
        </div>
      </dialog>
      {mounted && brief && createPortal(<div className="brief-print"><BriefSheet brief={brief} /></div>, document.body)}
    </>
  );
}

function Tick({ checked, onChange, label, hint, disabled = false }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label className={`flex items-start gap-2 ${disabled ? "opacity-50" : ""}`}>
      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--accent)]" checked={checked && !disabled} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {label}
        {hint && <span className="block text-muted">{hint}</span>}
      </span>
    </label>
  );
}

/** The brief itself, as plain text in elements: nothing in it is ever HTML. */
function BriefSheet({ brief }: { brief: Brief }) {
  return (
    <article className="space-y-4 text-[0.95rem] leading-snug">
      <header>
        <h3 className="text-lg font-bold">{brief.title}</h3>
        <p className="text-sm text-muted">Made with VinVerdict on {brief.generated}, on the buyer&apos;s device. A summary of the buyer&apos;s check, not a mechanic&apos;s opinion.</p>
      </header>
      {brief.sections.map((s) => (
        <section key={s.heading}>
          <h4 className="border-b border-border pb-1 font-semibold">{s.heading}</h4>
          <ul className="mt-1.5 space-y-1">
            {s.lines.map((l, i) => (
              <li key={i} className="break-words">
                {l.label && <span className="font-semibold">{l.label}: </span>}
                {l.text}
                {l.edited && <span className="text-muted"> (edited by the buyer)</span>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </article>
  );
}
