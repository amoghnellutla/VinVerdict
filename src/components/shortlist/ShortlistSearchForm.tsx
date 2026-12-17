import type { ParsedFilters, ShortlistField } from "@/lib/shortlist/filters";
import { describeApplied } from "@/lib/shortlist/filters";

const NAME: Record<ShortlistField, string> = { budget: "budget", zip: "ZIP", body: "type" };

/**
 * The Shortlist's budget / ZIP / type form (a plain GET form, so back and forward replay it). It shows what was
 * typed, an error under each box that can't be read, with focus on the first, and what the search links use.
 */
export function ShortlistSearchForm({ parsed, all = false }: { parsed: ParsedFilters; all?: boolean }) {
  const { draft, applied, errors } = parsed;
  const error = (f: ShortlistField) => errors.find((e) => e.field === f);
  const first = errors[0]?.field;
  const a11y = (f: ShortlistField) =>
    error(f) ? { "aria-invalid": true as const, "aria-describedby": `shortlist-${f}-error`, autoFocus: first === f } : {};
  const msg = (f: ShortlistField) => {
    const e = error(f);
    return e ? <span id={`shortlist-${f}-error`} className="mt-1 block max-w-56 text-sm font-semibold text-bad">{e.message}</span> : null;
  };
  const names = errors.map((e) => NAME[e.field]);
  return (
    <form method="get" className="card" key={JSON.stringify(draft)} noValidate>
      <div className="flex flex-wrap items-start gap-4">
        {all && <input type="hidden" name="all" value="1" />}
        <label>
          <span className="text-sm font-semibold">Budget (max $)</span>
          <input {...a11y("budget")} name="budget" defaultValue={draft.budget} inputMode="numeric" placeholder="15000" className="field mt-1 block w-36" />
          {msg("budget")}
        </label>
        <label>
          <span className="text-sm font-semibold">ZIP</span>
          <input {...a11y("zip")} name="zip" defaultValue={draft.zip} inputMode="numeric" autoComplete="postal-code" maxLength={10} placeholder="08540" className="field mt-1 block w-28" />
          {msg("zip")}
        </label>
        <label>
          <span className="text-sm font-semibold">Type</span>
          <select {...a11y("body")} name="body" defaultValue={["", "Sedan", "SUV"].includes(draft.body) ? draft.body : ""} className="field mt-1 block w-32">
            <option value="">Any</option>
            <option value="Sedan">Sedan</option>
            <option value="SUV">SUV</option>
          </select>
          {msg("body")}
        </label>
        <button type="submit" className="btn btn-primary mt-6">Update</button>
      </div>
      {applied ? (
        <p className="mt-3 text-sm text-muted">Search links use: {describeApplied(applied)}</p>
      ) : (
        <p role="alert" className="mt-3 text-sm font-semibold text-bad">
          Search links are paused until the {names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]}{" "}
          {names.length > 1 ? "are" : "is"} fixed, so nothing searches wider than you asked.
        </p>
      )}
    </form>
  );
}
