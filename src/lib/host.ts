/**
 * Whether a dealer's "name" is only a listing site's address. Sites whose cards often leave the dealer out had their own
 * address kept as the dealer until 2026-12-30. Carvana and CarMax aren't here: they do sell the cars they list.
 */
export const isListingSite = (name: string | null | undefined): boolean =>
  /^(?:[a-z0-9-]+\.)*(?:facebook|craigslist|offerup|autotrader|cars|cargurus|truecar|autotempest|autolist|ebay|edmunds|kbb)\.(?:com|org)$/i.test(name?.trim() ?? "");

/** Whether a link is on this site or a subdomain of it ("https://m.facebook.com/…" is on "facebook.com"; "https://facebook.com.evil.example" isn't). */
export function onSite(url: string | null | undefined, site: string): boolean {
  if (!url) return false;
  try {
    const host = new URL(/^[a-z][a-z0-9+.-]*:/i.test(url) ? url : `https://${url}`).hostname.toLowerCase();
    return host === site || host.endsWith(`.${site}`);
  } catch {
    return false;
  }
}
