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


def log_in(page, base: str, email: str, password: str, secret: str) -> None:
    page.goto(base + "/login", wait_until="load")
    page.fill("input[name=email]", email)
    page.fill("input[name=password]", password)
    page.locator("form button[type=submit]").first.click()
    try:
        page.wait_for_url("**/mfa**", timeout=30000)
    except Exception:
        alert = page.locator("[role=alert]").all_inner_texts()
        raise SystemExit(f"Password step failed: {alert or 'no message'}")
    page.wait_for_timeout(1500)
    # Two-step setup not finished yet (the code was never entered): start it, take the new key from the page,
    # and keep it in .env.local for next time.
    show = page.get_by_role("button", name="Show my QR code")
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
    page.fill("input[name=code]", totp(secret))
    page.locator("form button[type=submit]").first.click()
    try:
        page.wait_for_url(lambda u: "/mfa" not in u and "/login" not in u, timeout=30000)
    except Exception:
        alert = page.locator("[role=alert]").all_inner_texts()
        raise SystemExit(f"Code step failed: {alert or 'no message'}")


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--base", default="https://vinverdict.vercel.app")
    ap.add_argument("--listing", required=True, help="a text file with a pasted listing page")
    ap.add_argument("--attach", action="append", default=[], help="a Carfax / AutoCheck file to add in Check it yourself (PDF, .docx, image)")
    ap.add_argument("--save", action="store_true", help="also save the car to the test account's My cars")
    ap.add_argument("--price", action="store_true", help="press the price lookup (spends API quota: only with Amogh's go-ahead)")
    ap.add_argument("--shots", default=str(ROOT / ".tmp"), help="where screenshots go")
    args = ap.parse_args()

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
        page.wait_for_timeout(2500)
        page.fill("#listing", listing)
        for _ in range(10):
            page.locator("#check-form button[type=submit]").click()
            try:
                page.wait_for_selector("#verdict", timeout=8000)
                break
            except Exception:
                pass
        page.wait_for_selector("#verdict", timeout=150000)
        page.wait_for_timeout(1500)
        head = page.locator("#verdict").inner_text()
        print("--- result ---\n" + head[:1200])
        for bad in ("Demo limit", "two live lookups per visitor", "Save to My list", "Not sure:"):
            if page.get_by_text(bad).count():
                problems.append(f"owner page shows '{bad}'")
        for tab in ("History report", "Price", "Check it yourself"):
            page.locator("nav[aria-label='Result sections'] a", has_text=tab).first.click()
            page.wait_for_timeout(900)
            if not page.is_visible("#verdict"):
                problems.append(f"the '{tab}' tab hid the result")
        for f in args.attach:
            page.locator("#check-yourself input[type=file]").first.set_input_files(f)
            page.wait_for_timeout(6000)
        if args.attach:
            text = page.locator("#check-yourself").inner_text()
            i = text.find("Carfax or AutoCheck")
            print("--- Check it yourself ---\n" + text[i : i + 1500])
            print("--- verdict after the report ---\n" + page.locator("#verdict").inner_text()[:600])
        if args.price:
            page.locator("#price-check button", has_text="Look it up").first.click()
            page.wait_for_timeout(30000)
            print("--- price ---\n" + page.locator("#price-check").inner_text()[:1500])
        if args.save:
            save = page.locator("#save")
            save.scroll_into_view_if_needed()
            save.get_by_role("button", name="Save").first.click()
            page.wait_for_timeout(4000)
            print("--- save ---\n" + save.inner_text()[:600])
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
