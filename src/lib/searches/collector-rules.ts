/**
 * His saved rules (Settings, My rules) for the collector's requests, which have a key and no login. The page reads them
 * from his account; the database can give them to the collector through one function, `collector_rules`, once its SQL has
 * been run. Pure: the caller does the read.
 */
import { DEFAULT_RULES, parseRules, type BuyerRules } from "@/lib/rules/rules";

/**
 * Until that function exists: the strictest reading of the two rules that matter for any car, a clean title and no
 * accidents. The price, years and miles are his searches' own limits, already judged on every car.
 */
export const STRICT_RULES: BuyerRules = { maxAsking: null, cleanTitle: true, noAccidents: true, models: [], preferColor: null };

const NO_FUNCTION = new Set(["PGRST202", "42883"]);

/** What `collector_rules` answered: his rules (the page's defaults when he saved none), or null when they couldn't be read: then nothing may be recommended. */
export function rulesFrom(r: { data: unknown; error: { code?: string } | null }): BuyerRules | null {
  if (r.error) return NO_FUNCTION.has(r.error.code ?? "") ? STRICT_RULES : null;
  const x = r.data as { known?: unknown; rules?: unknown } | null;
  if (!x || typeof x !== "object" || x.known !== true) return null;
  return x.rules == null ? DEFAULT_RULES : parseRules(x.rules);
}
