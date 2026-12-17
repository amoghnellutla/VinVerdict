"use client";

import { useEffect, useRef, useState } from "react";
import type { RuleHit } from "@/lib/scam/rules";
import { walkText, type WalkGroup, type WalkItem, type WalkMark, type WalkMarks } from "@/lib/walk";
import { deletePhoto, getPhoto, photoKey, prunePhotos, putPhoto, shrinkPhoto } from "@/lib/walk-photos";

const GROUP_TITLE: Record<WalkGroup, string> = {
  known: "Known for this model",
  breaks: "What owners of this model year report",
  complaints: "Common complaint areas",
  general: "Every used car",
};

/**
 * The walk-around (At the car): this car's checklist, each item marked OK or Problem as the buyer looks, with a note
 * and a photo. Marks are kept on the phone (lib/walk), photos in its IndexedDB (lib/walk-photos); nothing is uploaded.
 * A problem goes into the verdict (Result.tsx).
 */
export function WalkAround({ items, marks, onMarks, hits, carKey, carName }: {
  items: WalkItem[];
  marks: WalkMarks;
  onMarks: (m: WalkMarks) => void;
  hits: RuleHit[];
  carKey: string;
  carName: string;
}) {
  const [thumbs, setThumbs] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle");
  const urls = useRef<string[]>([]);

  // The kept photos come back as thumbnails; old ones (over 7 days) are dropped first.
  useEffect(() => {
    let live = true;
    void (async () => {
      await prunePhotos();
      for (const i of items) {
        if (!marks[i.id]?.photo) continue;
        const blob = await getPhoto(photoKey(carKey, i.id));
        if (!live || !blob) continue;
        const url = URL.createObjectURL(blob);
        urls.current.push(url);
        setThumbs((t) => ({ ...t, [i.id]: url }));
      }
    })();
    return () => { live = false; };
    // Only when the car changes: later photos are added as they're taken.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [carKey]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  const set = (id: string, m: Partial<WalkMark> | null) => {
    const next = { ...marks };
    if (m === null) delete next[id];
    else next[id] = { ...(marks[id] ?? { state: "ok", note: "", photo: false }), ...m };
    onMarks(next);
  };

  async function addPhoto(id: string, list: FileList | null) {
    const f = list?.[0];
    if (!f || !f.type.startsWith("image/")) return;
    setBusy(id);
    setMsg(null);
    const small = await shrinkPhoto(f);
    const ok = small ? await putPhoto(photoKey(carKey, id), small) : false;
    setBusy(null);
    if (!small || !ok) return setMsg(small ? "This browser won't keep photos (private browsing, or storage is full)." : "That photo couldn't be opened: try another.");
    const url = URL.createObjectURL(small);
    urls.current.push(url);
    setThumbs((t) => ({ ...t, [id]: url }));
    set(id, { photo: true });
  }

  /** Un-marking an item also drops its photo (nothing left behind on the phone). */
  function clear(id: string) {
    if (marks[id]?.photo) void deletePhoto(photoKey(carKey, id));
    setThumbs((t) => Object.fromEntries(Object.entries(t).filter(([k]) => k !== id)));
    set(id, null);
  }

  async function removePhoto(id: string) {
    await deletePhoto(photoKey(carKey, id));
    setThumbs((t) => Object.fromEntries(Object.entries(t).filter(([k]) => k !== id)));
    set(id, { photo: false });
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(walkText(carName, items, marks));
      setCopied("done");
    } catch {
      setCopied("failed");
    }
  }

  if (!items.length) return null;
  const live = items.filter((i) => marks[i.id]?.state !== "na");
  const done = live.filter((i) => marks[i.id]).length;
  const problems = live.filter((i) => marks[i.id]?.state === "problem").length;
  const unsure = live.filter((i) => marks[i.id]?.state === "unsure").length;
  const groups = (Object.keys(GROUP_TITLE) as WalkGroup[]).filter((g) => items.some((i) => i.group === g));

  return (
    <div id="walk-around" className="scroll-mt-20">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="font-semibold">Walk-around</h3>
        <p className="nums text-sm text-muted" aria-live="polite">
          {done} of {live.length} checked{unsure ? `, ${unsure} couldn't check` : ""}{problems ? <>, <strong className="text-bad">{problems} {problems === 1 ? "problem" : "problems"}</strong></> : null}
        </p>
      </div>
      <p className="mt-1 max-w-2xl text-sm text-muted">
        This car&apos;s checklist: its model&apos;s known issues, what owners report to NHTSA, and the checks for every used car. Mark each one as you look.
        A problem goes into the verdict. Photos stay on this phone.
      </p>
      {msg && <p role="alert" className="mt-2 rounded-md bg-warn-soft px-3 py-2 text-sm text-warn">{msg}</p>}

      {groups.map((g) => (
        <div key={g} className="mt-4">
          <h4 className="text-sm font-semibold text-muted">{GROUP_TITLE[g]}</h4>
          <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
            {items.filter((i) => i.group === g).map((i) => {
              const m = marks[i.id];
              return (
                <li key={i.id} className="p-3">
                  <p className="font-medium">{i.title}</p>
                  <p className="mt-0.5 text-sm text-muted">{i.check}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-2" role="group" aria-label={`${i.title}: how it looked`}>
                    <button type="button" aria-pressed={m?.state === "ok"} className={`btn text-sm ${m?.state === "ok" ? "btn-primary" : "btn-secondary"}`} onClick={() => (m?.state === "ok" ? clear(i.id) : set(i.id, { state: "ok" }))}>OK</button>
                    <button type="button" aria-pressed={m?.state === "problem"} className={`btn text-sm ${m?.state === "problem" ? "btn-secondary border-bad bg-bad-soft text-bad" : "btn-secondary"}`} onClick={() => (m?.state === "problem" ? clear(i.id) : set(i.id, { state: "problem" }))}>Problem</button>
                    <button type="button" aria-pressed={m?.state === "unsure"} className={`btn text-sm ${m?.state === "unsure" ? "btn-secondary border-warn bg-warn-soft text-warn" : "btn-secondary"}`} onClick={() => (m?.state === "unsure" ? clear(i.id) : set(i.id, { state: "unsure" }))}>Couldn&apos;t check</button>
                    <button type="button" aria-pressed={m?.state === "na"} className={`btn text-sm ${m?.state === "na" ? "btn-secondary bg-surface-muted text-muted" : "btn-secondary"}`} onClick={() => (m?.state === "na" ? clear(i.id) : set(i.id, { state: "na" }))}>Doesn&apos;t apply</button>
                    {m && m.state !== "na" && !thumbs[i.id] && (
                      <label className={`btn btn-secondary cursor-pointer text-sm ${busy === i.id ? "pointer-events-none opacity-60" : ""}`}>
                        {busy === i.id ? "Saving…" : "Add a photo"}
                        <input type="file" accept="image/*" capture="environment" className="sr-only" aria-label={`A photo for ${i.title}`} onChange={(e) => { void addPhoto(i.id, e.target.files); e.target.value = ""; }} />
                      </label>
                    )}
                  </div>
                  {(m?.state === "problem" || m?.state === "unsure") && (
                    <div className="mt-2">
                      <label htmlFor={`walk-note-${i.id}`} className="sr-only">{m.state === "problem" ? "What you found" : "Why you couldn't check it"}: {i.title}</label>
                      <input id={`walk-note-${i.id}`} className="block w-full max-w-md rounded-md border border-border bg-surface px-2 py-1.5 text-sm" maxLength={200} placeholder={m.state === "problem" ? "What you found (optional)" : "Why (optional): no lift, raining, seller said no…"} value={m.note} onChange={(e) => set(i.id, { note: e.target.value })} />
                    </div>
                  )}
                  {thumbs[i.id] && (
                    <div className="mt-2 flex items-end gap-2">
                      {/* eslint-disable-next-line @next/next/no-img-element -- a photo kept on this device (blob: URL), never a remote image */}
                      <img src={thumbs[i.id]} alt={`Your photo: ${i.title}`} className="h-20 w-28 rounded-md border border-border object-cover" />
                      <button type="button" className="link text-xs" onClick={() => void removePhoto(i.id)}>Remove photo</button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      ))}

      {hits.filter((h) => h.id === "proof-walk-done").map((h) => (
        <p key={h.id} role="status" className="mt-3 rounded-md bg-good-soft px-3 py-2 text-sm text-good"><strong>{h.title}.</strong> {h.reason}</p>
      ))}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className="btn btn-secondary text-sm" onClick={() => void copy()}>{copied === "done" ? "Copied" : "Copy the results"}</button>
        {done > 0 && <button type="button" className="link text-sm" onClick={() => { items.forEach((i) => { if (marks[i.id]?.photo) void deletePhoto(photoKey(carKey, i.id)); }); setThumbs({}); onMarks({}); }}>Start over</button>}
        {copied === "failed" && <span className="text-sm text-bad">Couldn&apos;t copy here.</span>}
      </div>
    </div>
  );
}
