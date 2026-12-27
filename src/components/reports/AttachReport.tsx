"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { attachReportAction, dropReportAction } from "@/app/actions/searches";
import { FILE_ACCEPT, pickFiles, readFiles } from "@/lib/read-files";

/**
 * "Paste a history report or listing page" on a car's report (app/reports/car): the text goes to the server once,
 * where only the facts read from it are kept, bound to this car's VIN. For pages VinVerdict may not read itself
 * (Edmunds), the owner opens them, copies, and says where from. Plain text in, plain text out. A PDF (a Carfax saved
 * from the browser) or screenshots are read on his device (lib/read-files): the file itself is never sent.
 */
export function AttachReport({ id, saved }: { id: number; saved: { id: number; at: string; label: string }[] }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [from, setFrom] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string; confirm?: boolean } | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const picker = useRef<HTMLInputElement>(null);
  const send = (noVinOk: boolean, body = text) =>
    start(async () => {
      const r = await attachReportAction(id, body, noVinOk, from);
      if (r.ok) {
        setMsg({ ok: true, text: r.summary });
        setText("");
        setFrom("");
        router.refresh();
      } else setMsg({ ok: false, text: r.message, confirm: r.confirm });
    });
  /** Read here, shown in the box, then saved: if the save is refused, the text is there to look at. */
  const pick = async (list: FileList | null) => {
    const { files } = pickFiles(list);
    if (!files.length) return setMsg({ ok: false, text: "That file can't be read here. Use a PDF, a screenshot or a text file." });
    setMsg(null);
    setReading("Reading the file on your device…");
    try {
      const got = (await readFiles(files, (p) => setReading(p.loading ? "Reading the file on your device…" : `Reading ${p.image} of ${p.of}: ${p.pct}%`))).map((f) => {
        if (f.thumb) URL.revokeObjectURL(f.thumb);
        return f.text.trim();
      });
      if (got.some((t) => !t)) return setMsg({ ok: false, text: "No words could be read from that file. Open the report, select all, copy, and paste it below." });
      const body = got.join("\n\n");
      setText(body);
      send(false, body);
    } finally {
      setReading(null);
      if (picker.current) picker.current.value = "";
    }
  };
  const busy = pending || reading != null;
  const drop = (x: { id: number; at: string }) =>
    start(async () => {
      const r = await dropReportAction(x.id, x.at);
      setMsg(r.ok ? { ok: true, text: "Taken off. The report no longer uses it." } : { ok: false, text: r.message });
      if (r.ok) router.refresh();
    });
  return (
    <div id="paste" className="mt-4 scroll-mt-24 rounded-md border border-border p-3 print-hidden">
      <p className="font-semibold">Add a history report or a listing page</p>
      <p className="mt-1 max-w-[65ch] text-sm text-muted">Open the Carfax or AutoCheck yourself, save it as a PDF (Print, then Save as PDF) and choose it here. The file stays on your device; its text is read once and only the facts are kept.</p>
      <input ref={picker} type="file" accept={FILE_ACCEPT} multiple className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => void pick(e.target.files)} />
      <button type="button" className="btn btn-secondary mt-3" disabled={busy} onClick={() => picker.current?.click()}>Choose a PDF or screenshots</button>
      {reading && <p role="status" className="mt-2 text-sm text-muted">{reading}</p>}
      <label htmlFor={`attach-${id}`} className="mt-3 block text-sm font-semibold">Or paste its text</label>
      <textarea id={`attach-${id}`} value={text} onChange={(e) => setText(e.target.value)} rows={6} maxLength={30_000} className="mt-1 w-full rounded-md border border-border bg-surface p-2 text-base" />
      <label htmlFor={`from-${id}`} className="mt-2 block text-sm font-semibold">The page&apos;s link, if it&apos;s a listing</label>
      <input id={`from-${id}`} type="url" inputMode="url" value={from} onChange={(e) => setFrom(e.target.value)} maxLength={2_000} aria-describedby={`from-help-${id}`} className="mt-1 w-full rounded-md border border-border bg-surface p-2 text-base" />
      <p id={`from-help-${id}`} className="mt-1 text-sm text-muted">Leave it empty for a Carfax or AutoCheck report. A listing&apos;s &quot;no accidents&quot; never clears a car; its bad news counts.</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-secondary" disabled={busy || text.trim().length < 20} onClick={() => send(false)}>
          {pending ? "Saving…" : "Read and save"}
        </button>
        {msg?.confirm && (
          <button type="button" className="btn btn-secondary" disabled={busy} onClick={() => send(true)}>
            It&apos;s this car&apos;s: save it
          </button>
        )}
      </div>
      {msg && <p role="status" className={`mt-2 text-sm ${msg.ok ? "text-good" : "text-bad"}`}>{msg.text}</p>}
      {saved.length > 0 && (
        <ul className="mt-3 divide-y divide-border border-t border-border text-sm">
          {saved.map((x) => (
            <li key={`${x.id}${x.at}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span>Saved {new Date(x.at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" })}: {x.label}</span>
              <button type="button" className="btn btn-secondary" disabled={pending} onClick={() => drop(x)}>Take it off</button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
