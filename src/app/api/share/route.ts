import { NextResponse } from "next/server";
import { rateLimit } from "@/lib/rate-limit";
import { SHARE_SITE_NAMES, shareLink, shareText } from "@/lib/share/link";
import { SHARE_KEY, shareHash } from "@/lib/share/store";
import { createSupabase } from "@/lib/supabase/server";

/**
 * The iPhone Shortcut's one call (plan step 2c): "check this listing" from the share sheet, with a link (Facebook,
 * Craigslist and the big sites) or a screenshot's text (read on the phone by iOS). It asks the owner's PC to check it
 * (share_ask, supabase/migrations/20261215_share.sql) and answers at once with one sentence the Shortcut shows; the
 * verdict comes to the phone as a notification about a minute later. No browser login here: the share key in the
 * Authorization header is the only way in, and it can only ask the PC (never read or change anything).
 *
 * Every answer is JSON { say, open? } with a status the Shortcut ignores, so the owner always sees a plain sentence.
 * `open`: when the PC is off and there's text, the address of VinVerdict's own free check of it (the Shortcut opens it).
 */

const MAX_BODY = 40_000;

const answer = (say: string, status = 200, open?: string) => NextResponse.json(open ? { say, open } : { say }, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  const auth = request.headers.get("authorization") ?? "";
  const key = auth.replace(/^Bearer\s+/i, "").trim();
  if (!SHARE_KEY.test(key)) return answer("This Shortcut's key isn't right. In VinVerdict: Settings → Share from your iPhone → make a new key, and put it in the Shortcut.", 401);
  const hash = shareHash(key);
  if (!rateLimit(`share:${hash.slice(0, 16)}`, 12, 60_000)) return answer("Too many shares in a minute. Wait a moment and share it again.", 429);

  const raw = await request.text();
  if (raw.length > MAX_BODY) return answer("That's too much text for one listing.", 413);
  let body: { url?: unknown; text?: unknown };
  try {
    body = JSON.parse(raw);
  } catch {
    return answer("The Shortcut sent something VinVerdict couldn't read. Check that its request body is JSON.", 400);
  }
  if (!body || typeof body !== "object") return answer("The Shortcut sent nothing to check.", 400);

  // A link: from the share sheet's URL, or a short text that is mostly a link ("Check out this listing: https://...").
  const linkIn = typeof body.url === "string" ? body.url : typeof body.text === "string" && body.text.length < 400 ? body.text : null;
  const link = linkIn ? shareLink(linkIn) : null;
  const text = link ? null : shareText(body.text);
  if (!link && !text) {
    return linkIn && /https?:\/\//i.test(linkIn)
      ? answer(`VinVerdict reads listings on ${SHARE_SITE_NAMES}. For any other site, share a screenshot of the listing instead.`)
      : answer("There's no listing in what was shared. Share the listing's link, or a screenshot of it.", 400);
  }

  const db = await createSupabase();
  const { data, error } = await db.rpc("share_ask", { p_key_hash: hash, p_url: link?.url ?? null, p_text: text });
  if (error) return answer("VinVerdict isn't set up for sharing yet (supabase/migrations/20261215_share.sql).", 503);
  const r = (data ?? {}) as { ok?: boolean; why?: string; pc?: boolean; again?: boolean };
  if (!r.ok) {
    if (r.why === "key") return answer("This Shortcut's key was replaced or turned off. In VinVerdict: Settings → Share from your iPhone → make a new key.", 401);
    if (r.why === "limit") return answer("That's the most shares for now (40 a day). Try again later.", 429);
    return answer("That couldn't be sent. Share the listing again.", 400);
  }
  const what = link ? "the listing" : "your screenshot";
  if (r.again) return answer(`Already on its way: you shared ${what} a moment ago. The answer comes to your phone.`);
  if (r.pc) return answer(`Sent to your PC. It's checking ${what} now: the answer comes to your phone in about a minute.`);
  const later = `Your PC is off or asleep. It checks ${what} when it's back on (within 12 hours) and sends the answer to your phone.`;
  if (text) return answer(`${later} Opening VinVerdict's free check now.`, 200, `${new URL(request.url).origin}/#check=${encodeURIComponent(text.slice(0, 3_000))}`);
  return answer(`${later} For an answer now, share a screenshot of the listing instead.`);
}
