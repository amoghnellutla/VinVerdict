"""Owner-side end-to-end check, logged in as a TEST owner account (never Amogh's own).

Logs in with the password and a two-step code made from the account's authenticator key, then runs a real check
the way the owner does: paste a listing, read what VinVerdict says, click the result's tabs, attach a Carfax
(PDF or Word), save the car to My cars, and open My cars, Shortlist, Compare and Settings. Prints what each page
says and any page error. It never presses the price lookup (that spends MarketCheck / Auto.dev quota) unless
--price is given, which needs Amogh's go-ahead.

The account's details come from .env.local (gitignored), read here and never printed:
  E2E_OWNER_EMAIL=...
  E2E_OWNER_PASSWORD=...
  E2E_OWNER_TOTP_SECRET=...   (the key shown under the QR code when the test account set up two-step login)

Usage (from the repo root; needs Playwright: pip install playwright && python -m playwright install chromium):
  python -I tools/owner_e2e.py --base https://vinverdict.vercel.app --listing .tmp/camry/listing.txt --attach carfax.pdf
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import hmac
import struct
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
STATE = ROOT / ".tmp" / "owner-state.json"


def env_local() -> dict[str, str]:
    out: dict[str, str] = {}
    p = ROOT / ".env.local"
    if not p.exists():
        return out
    for line in p.read_text(encoding="utf-8").splitlines():
        if "=" in line and not line.lstrip().startswith("#"):
            k, v = line.split("=", 1)
            out[k.strip()] = v.strip().strip('"').strip("'")
    return out


def totp(secret: str, at: float | None = None, step: int = 30, digits: int = 6) -> str:
    """RFC 6238 time-based code (what an authenticator app shows)."""
    key = base64.b32decode(secret.replace(" ", "").upper() + "=" * (-len(secret.replace(" ", "")) % 8))
    counter = int((time.time() if at is None else at) // step)
    mac = hmac.new(key, struct.pack(">Q", counter), hashlib.sha1).digest()
    o = mac[-1] & 0x0F
    code = (struct.unpack(">I", mac[o : o + 4])[0] & 0x7FFFFFFF) % 10**digits
    return str(code).zfill(digits)


def wait_path(page, ok, timeout_s: float = 30) -> bool:
    """Wait until the address passes `ok` (survives the page reloading while it waits)."""
    end = time.time() + timeout_s
    while time.time() < end:
        try:
            path = "/" + page.url.split("://", 1)[-1].split("/", 1)[-1] if "/" in page.url.split("://", 1)[-1] else "/"
            if ok(path):
                return True
        except Exception:
            pass
        page.wait_for_timeout(300)
    return False


def log_in(page, base: str, email: str, password: str, secret: str) -> None:
    page.goto(base + "/login", wait_until="load")
    page.fill("input[name=email]", email)
    page.fill("input[name=password]", password)
    page.locator("form button[type=submit]").first.click()
    # The site moves to /mfa without a full page load: watch the address.
    # The code page (or the two-step setup) has a code box or the "Show my QR code" button.
    try:
        page.wait_for_selector("input[name=code]:visible, button:has-text('Show my QR code'):visible", timeout=30000)
        ok = True
    except Exception:
        ok = False
    if not ok:
        page.screenshot(path=str(ROOT / ".tmp" / "owner_login_failed.png"))
        alert = [t for t in page.locator("form [role=alert], form .text-bad").all_inner_texts() if t.strip()] or page.locator("main").inner_text()[:300]
        raise SystemExit(f"Password step failed: {alert or 'no message'}")
    page.wait_for_timeout(1500)
    # Two-step setup not finished yet (the code was never entered): start it, take the new key from the page,
    # and keep it in .env.local for next time.
    show = page.locator("button:visible", has_text="Show my QR code")
    if show.count():
        show.click()
        page.wait_for_selector("code", timeout=30000)
        secret = page.locator("code").first.inner_text().replace(" ", "").strip()
        env = ROOT / ".env.local"
        lines = [l for l in env.read_text(encoding="utf-8").splitlines() if not l.startswith("E2E_OWNER_TOTP_SECRET=")]
        env.write_text("\n".join(lines + [f"E2E_OWNER_TOTP_SECRET={secret}"]) + "\n", encoding="utf-8")
        print("Two-step setup finished for the test account; its new key is saved in .env.local.")
    # A fresh code, not one about to expire.
    if time.time() % 30 > 25:
        time.sleep(31 - time.time() % 30)
    page.fill("input[name=code]:visible", totp(secret))
    page.locator("form:visible button[type=submit]:visible").first.click()
    # Wait for the answer: an error under the code box, or the move to the app.
    end = time.time() + 30
    err: list[str] = []
    while time.time() < end:
        page.wait_for_timeout(500)
        try:
            err = [t for t in page.locator("form:visible [role=alert]:visible, form:visible .text-bad:visible").all_inner_texts() if t.strip()]
            # Done when the app's home page is showing (the login cookie is saved by then).
            if err or (page.locator("input[name=code]:visible").count() == 0 and page.get_by_text("Is this used car worth it?").first.is_visible()):
                break
        except Exception:
            pass
    if err:
        raise SystemExit(f"Code step failed: {err}")
    page.wait_for_timeout(3000)
    # Proof: an owner-only page opens instead of sending us back to log in.
    page.goto(base + "/checked", wait_until="load")
    if "/login" in page.url or "/mfa" in page.url:
        page.screenshot(path=str(ROOT / ".tmp" / "owner_code_failed.png"))
        raise SystemExit(f"Code step failed: still not logged in ({page.url})")

def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base", default="https://vinverdict.vercel.app")
    ap.add_argument("--listing", required=True, help="a text file with a pasted listing page")
    ap.add_argument("--attach", action="append", default=[], help="a Carfax / AutoCheck file to add in Check it yourself (PDF, .docx, image)")
    ap.add_argument("--save", action="store_true", help="also save the car to the test account's My cars")
    ap.add_argument("--zip", default="", help="the buyer's home ZIP to save first (e.g. 08540)")
    ap.add_argument("--state", default="NJ", help="that ZIP's state")
    ap.add_argument("--deal", action="store_true", help="run the Deal finder's nationwide search (spends 1-2 MarketCheck + 1 Auto.dev)")
    ap.add_argument("--price", action="store_true", help="press the price lookup (spends API quota: only with Amogh's go-ahead)")
    ap.add_argument("--shots", default=str(ROOT / ".tmp"), help="where screenshots go")
    args = ap.parse_args()

    # Pages use symbols like a check mark; print them on any console.
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    env = env_local()
    email, password, secret = env.get("E2E_OWNER_EMAIL"), env.get("E2E_OWNER_PASSWORD"), env.get("E2E_OWNER_TOTP_SECRET")
    if not (email and password and secret):
        print("Missing E2E_OWNER_EMAIL / E2E_OWNER_PASSWORD / E2E_OWNER_TOTP_SECRET in .env.local", file=sys.stderr)
        return 2

    from playwright.sync_api import sync_playwright

    listing = Path(args.listing).read_text(encoding="utf-8")
    problems: list[str] = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        ctx = browser.new_context(viewport={"width": 1280, "height": 900})
        page = ctx.new_page()
        page.on("pageerror", lambda e: problems.append(f"page error: {e}"))
        log_in(page, args.base, email, password, secret)
        print("Logged in as the test owner.")

        page.goto(args.base + "/", wait_until="load")
        if args.zip:
            # The buyer's home ZIP, as the price check saves it (sets the tax state and the distances).
            page.evaluate("([z, s]) => localStorage.setItem('vinverdict.buyerZip', JSON.stringify({ zip: z, state: s }))", [args.zip, args.state])
            page.reload(wait_until="load")
        page.wait_for_timeout(2500)
        page.fill("#listing", listing)
        started = time.time()
        for _ in range(10):
            # Clicks before the page is ready do nothing; a click while it's "Checking…" waits on a disabled button.
            button = page.locator("#check-form button[type=submit]")
            if button.is_enabled():
                button.click()
            try:
                page.wait_for_selector("#verdict", timeout=8000)
                break
            except Exception:
                pass
        page.wait_for_selector("#verdict", timeout=150000)
        print(f"The check took {time.time() - started:.1f} s.")
        page.wait_for_timeout(1500)
        head = page.locator("#verdict").inner_text()
        print("--- result ---\n" + head[:1200])
        for bad in ("Demo limit", "two live lookups per visitor", "Save to My list", "Not sure:"):
            if page.get_by_text(bad).count():
                problems.append(f"owner page shows '{bad}'")
        nav = page.locator("nav[aria-label='Result sections']")
        if nav.count():
            # A seller's result: a sticky row of section tabs.
            for tab in ("History report", "Value", "Check it yourself"):
                nav.locator("a", has_text=tab).first.click()
                page.wait_for_timeout(900)
                if not page.is_visible("#verdict"):
                    problems.append(f"the '{tab}' tab hid the result")
        else:
            # A buyer's result: report rows that fold open, with one "Expand all" button.
            page.get_by_role("button", name="Expand all").first.click()
            page.wait_for_timeout(900)
            shut = page.locator("details.report-row:not([open])").count()
            if shut:
                problems.append(f"'Expand all' left {shut} report rows closed")
            if not page.is_visible("#verdict"):
                problems.append("'Expand all' hid the result")
        for n, f in enumerate(args.attach, 1):
            page.locator("#check-yourself input[type=file]").first.set_input_files(f)
            try:
                page.wait_for_function("(n) => document.querySelectorAll('#check-yourself .proof-in').length >= n", arg=n, timeout=90000)
            except Exception:
                problems.append(f"attaching {Path(f).name} showed no result")
            page.wait_for_timeout(1500)
        if args.attach:
            cards = page.locator("#check-yourself .proof-in").all_inner_texts()
            print("--- attached reports ---\n" + "\n\n".join(c[:1200] for c in cards))
            areas = page.locator("#verdict").inner_text()
            i = areas.find("Verify")
            print("--- verdict after the report ---\n" + areas[max(0, i - 40) : max(0, i - 40) + 700])
        if args.deal:
            page.locator("#deal-finder").scroll_into_view_if_needed()
            btn = page.locator("#deal-finder button", has_text="nationwide")
            if btn.count():
                btn.first.click()
                try:
                    page.wait_for_function("() => /deal|No similar cars|didn't answer|quota|Log in/i.test(document.querySelector('#deal-finder')?.innerText || '') && !/Searching the whole US/.test(document.querySelector('#deal-finder')?.innerText || '')", timeout=90000)
                except Exception:
                    problems.append("the nationwide search didn't finish")
                page.wait_for_timeout(1500)
            else:
                problems.append("no nationwide search button for the owner")
            print("--- Deal finder ---\n" + page.locator("#deal-finder").inner_text()[:5000])
            links = page.locator("#deal-finder a[href^='http']").evaluate_all("as => as.map(a => a.href)")
            print("links:", len(links), links[:8])
            page.locator("#deal-finder").screenshot(path=str(Path(args.shots) / "owner_deal.png"))
        if args.price:
            page.locator("#price-check button", has_text="Look it up").first.click()
            page.wait_for_timeout(30000)
            print("--- price ---\n" + page.locator("#price-check").inner_text()[:1500])
        if args.save:
            save = page.locator("#save")
            save.scroll_into_view_if_needed()
            # What will be stored, as the card shows it.
            vals = save.evaluate(
                "s => [...s.querySelectorAll('label, fieldset')].map(l => { const f = l.querySelector('input, select'); if (!f) return null;"
                " const v = f.tagName === 'SELECT' ? f.options[f.selectedIndex]?.text : f.value;"
                " const name = (l.querySelector('.font-semibold, legend')?.textContent || '').trim();"
                " return name + ' = ' + v; }).filter(Boolean)"
            )
            print("--- what Save will store ---\n" + "\n".join(vals))
            save.locator("button", has_text="Save").or_(save.locator("button", has_text="Update")).first.click()
            page.wait_for_timeout(4000)
            print("save message:", [t for t in save.locator("[role=status], .text-good, .text-bad").all_inner_texts() if t.strip()][:2])
        page.screenshot(path=str(Path(args.shots) / "owner_result.png"), full_page=False)

        for path in ("/checked", "/shortlist", "/compare", "/settings"):
            page.goto(args.base + path, wait_until="load")
            page.wait_for_timeout(2500)
            body = page.locator("main").inner_text()
            print(f"--- {path} ---\n" + body[:900])
            if "Log in" in body and "/login" in page.url:
                problems.append(f"{path} sent the owner to log in")
            page.screenshot(path=str(Path(args.shots) / f"owner{path.replace('/', '_')}.png"), full_page=False)
        ctx.storage_state(path=str(STATE))
        browser.close()

    print("\nProblems:" if problems else "\nNo problems found.")
    for x in problems:
        print("  - " + x)
    return 1 if problems else 0


if __name__ == "__main__":
    raise SystemExit(main())
