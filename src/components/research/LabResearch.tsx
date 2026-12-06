"use client";

import { useState } from "react";
import { ResearchPanel } from "./ResearchPanel";

/** The testing page's VIN box: each VIN entered gets its own research panel. */
export function LabResearch() {
  const [draft, setDraft] = useState("");
  const [vins, setVins] = useState<string[]>([]);
  return (
    <div className="space-y-4">
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          const v = draft.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
          if (v.length === 17 && !vins.includes(v)) setVins((x) => [v, ...x]);
          setDraft("");
        }}
      >
        <label className="flex flex-col gap-1">
          <span className="text-sm text-muted">VIN</span>
          <input className="field w-72 max-w-full font-mono" value={draft} onChange={(e) => setDraft(e.target.value)} maxLength={20} autoComplete="off" spellCheck={false} placeholder="1HGCV3F48MA020931" />
        </label>
        <button type="submit" className="btn btn-secondary">Add</button>
      </form>
      {vins.map((v) => (
        <div key={v} className="card">
          <p className="font-mono font-semibold">{v}</p>
          <ResearchPanel vin={v} />
        </div>
      ))}
    </div>
  );
}
