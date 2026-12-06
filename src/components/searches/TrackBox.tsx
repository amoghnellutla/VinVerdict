"use client";

import { useState, useTransition } from "react";
import { trackAction } from "@/app/actions/searches";
import { HISTORY, HISTORY_TEXT, NICB, NICB_TEXT, TRACK_STATUS, TRACK_TEXT, type History, type Nicb, type Track, type TrackStatus } from "@/lib/searches/match";
import { CopyButton } from "@/components/CopyButton";
import { ExternalLink } from "@/components/ExternalLink";
import { NICB_VINCHECK } from "@/lib/searches/export";

/**
 * The negotiation tracker for one car: where things stand with the seller, the out-the-door number they quoted, and a
 * note. Saved with the listing (every device), plain text only.
 */
export function TrackBox({ id, track, onSaved, vin = null }: { id: number; track: Track | null; onSaved: (t: Track) => void; vin?: string | null }) {
  const [status, setStatus] = useState<TrackStatus | "">(track?.status ?? "");
  const [quote, setQuote] = useState(track?.quote ? String(track.quote) : "");
  const [note, setNote] = useState(track?.note ?? "");
  const [history, setHistory] = useState<History | "">(track?.history ?? "");
  const [nicb, setNicb] = useState<Nicb | "">(track?.nicb ?? "");
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, start] = useTransition();
  return (
    <details className="text-sm" open={!!track?.status || !!track?.history || !!track?.nicb}>
      <summary className="cursor-pointer text-muted hover:text-foreground">
        {track?.status ? `Tracking: ${TRACK_TEXT[track.status]}` : "Track this car"}
        {track?.history ? ` · History: ${track.history === "clean" ? "clean" : "problem found"}` : ""}
        {track?.nicb ? ` · NICB: ${track.nicb === "record" ? "record found" : "no record"}` : ""}
      </summary>
      <form
        className="mt-2 space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await trackAction(id, { status: status || null, quote, note, history: history || null, nicb: nicb || null });
            if (!r.ok) return setMsg(r.message);
            const historyChanged = (r.track.history ?? null) !== (track?.history ?? null) || (r.track.nicb ?? null) !== (track?.nicb ?? null);
            setMsg(
              r.track.quote == null && quote.trim()
                ? "Saved, but that quote isn't a car price ($500 to $500,000), so it was left out."
                : historyChanged
                  ? "Saved. Reload the page to update its deal label and Top picks."
                  : "Saved.",
            );
            // What the server stored (the quote checked and rounded), so the page and the database agree.
            onSaved(r.track);
          });
        }}
      >
        <label className="flex flex-col gap-1">
          <span className="text-muted">Where things stand</span>
          <select className="field py-1" value={status} onChange={(e) => setStatus(e.target.value as TrackStatus | "")}>
            <option value="">Not contacted</option>
            {TRACK_STATUS.map((s) => <option key={s} value={s}>{TRACK_TEXT[s]}</option>)}
          </select>
        </label>
        {vin && (
          <div className="flex flex-col gap-1">
            <span className="text-muted">
              NICB VINCheck (free, about a minute): <CopyButton text={vin} label="Copy the VIN" className="link" />, then{" "}
              <ExternalLink href={NICB_VINCHECK} className="link">open NICB</ExternalLink>, paste it, and record what it says:
            </span>
            <select className="field py-1" value={nicb} onChange={(e) => setNicb(e.target.value as Nicb | "")} aria-label="NICB VINCheck result">
              <option value="">Not checked yet</option>
              {NICB.map((x) => <option key={x} value={x}>{NICB_TEXT[x]}</option>)}
            </select>
          </div>
        )}
        <label className="flex flex-col gap-1">
          <span className="text-muted">History check (NICB VINCheck, a web search of the VIN, the dealer&apos;s Carfax or AutoCheck)</span>
          <select className="field py-1" value={history} onChange={(e) => setHistory(e.target.value as History | "")}>
            <option value="">Not checked yet</option>
            {HISTORY.map((h) => <option key={h} value={h}>{HISTORY_TEXT[h]}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-muted">Their out-the-door quote</span>
          <input className="field py-1" inputMode="numeric" placeholder="$17,450" value={quote} onChange={(e) => setQuote(e.target.value)} />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-muted">Note</span>
          <textarea className="field py-1" rows={2} maxLength={500} placeholder="Spoke to Mike, $699 doc fee, will take $17k" value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <button type="submit" className="btn btn-secondary py-1 text-sm" disabled={busy}>{busy ? "Saving…" : "Save"}</button>
        {msg && <p role="status" className={`[overflow-wrap:anywhere] ${msg.startsWith("Saved") ? "text-good" : "text-bad"}`}>{msg}</p>}
      </form>
    </details>
  );
}
