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
