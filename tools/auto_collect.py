"""VinVerdict auto-collector: searches Facebook Marketplace and Craigslist nationwide for the owner's saved searches,
on the owner's own PC, and sends what it finds to VinVerdict (Auto search page).

Why on the PC: Facebook needs the owner's login and both sites block servers. It runs in its own browser profile
(the owner logs in to Facebook there once), reads only search results and listing pages, slowly, and never
messages or posts. Facebook's rules don't allow automated searching, so there is some risk to that Facebook account.

Nationwide: the big listing sites' own nationwide searches (AutoTempest, which shows CarGurus, Cars.com, Carvana and
TrueCar on one page; Autotrader with no distance limit; CarMax; Carvana; TrueCar; OfferUp near the PC), Facebook from 12 hub cities at 500 miles each (radius=805 km, checked on the live site Dec 2026; that
covers the lower 48), Craigslist from 35 regional sites with nearby areas included. Each run does the stalest 24
(search, site, hub) pages, cheapest first, with a pause of 5-11 seconds between pages, and opens up to 20 new
listings to read their miles, VIN and description. Every 6 hours (--schedule) that covers every hub about daily.

Usage (from the VinVerdict folder; needs: python -m pip install playwright && python -m playwright install chromium):
  python tools/auto_collect.py --setup vvc_...        save the collector key from Auto search (and --base URL)
  python tools/auto_collect.py --login                log in to Facebook once in the collector's browser
  python tools/auto_collect.py                        one run now (add --show to watch it)
  python tools/auto_collect.py --schedule             run every 6 hours (Windows Task Scheduler); --unschedule
  python tools/auto_collect.py --phone                phone alerts for verified Great or Good deals (free ntfy app); --phone off
  python tools/auto_collect.py --report               open the last run's report: every page searched and listing found
The key and the browser profile live in %LOCALAPPDATA%\\VinVerdict, never in the project folder.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import random
import re
import secrets
import shutil
import subprocess
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path

# VV_COLLECTOR_HOME: a different folder for the key, state and browser (tests use one, so the owner's own setup is untouched).
HOME = Path(os.environ["VV_COLLECTOR_HOME"]) if os.environ.get("VV_COLLECTOR_HOME") else Path(os.environ.get("LOCALAPPDATA", Path.home())) / "VinVerdict"
CONFIG = HOME / "collector.json"
REPORT = HOME / "last-run.html"
LOG = HOME / "last-run.log"
# Every run's report and log, by when it started (Amogh 2026-12-11: audit every run, to keep improving from its issues).
RUNS = HOME / "runs"
KEEP_RUNS = 120  # about a month at 4 runs a day
STATE = HOME / "collector-state.json"
PROFILE = HOME / "collector-browser"
TASK = "VinVerdict collector"

FB_HUBS = ["nyc", "atlanta", "miami", "chicago", "minneapolis", "kansascity", "dallas", "denver", "phoenix", "la", "sanfrancisco", "seattle"]
CL_SITES = [
    "newyork", "philadelphia", "boston", "washingtondc", "baltimore", "pittsburgh", "atlanta", "charlotte", "raleigh", "nashville",
    "miami", "tampa", "orlando", "chicago", "detroit", "cleveland", "columbus", "indianapolis", "minneapolis", "stlouis",
    "kansascity", "dallas", "houston", "austin", "sanantonio", "denver", "phoenix", "saltlakecity", "lasvegas", "losangeles",
    "sandiego", "sfbay", "sacramento", "portland", "seattle",
]
PAGES_PER_RUN = int(os.environ.get("VV_PAGES", "30"))
LISTINGS_PER_RUN = int(os.environ.get("VV_LISTINGS", "20"))


def load(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return default


def on_disk(path: Path) -> Path:
    """
    Where File Explorer and a web browser find a file of HOME. Python from the Microsoft Store keeps what it creates
    under %LOCALAPPDATA% in its own copy (%LOCALAPPDATA%\\Packages\\<its name>\\LocalCache\\Local\\...), seen only by
    itself: the run report named AppData\\Local\\VinVerdict\\last-run.log, a folder holding only the collector's browser,
    and --report opened a page that wasn't there (audit of the run of Dec 11, 1:48 PM). Other Pythons: the path as is.
    """
    try:
        import ctypes
        get, n = ctypes.windll.kernel32.GetCurrentPackageFamilyName, ctypes.c_uint32(0)
        if get(ctypes.byref(n), None) != 122:  # 122: a name that needs room (a Store app); 15700: not one
            return path
        name = ctypes.create_unicode_buffer(n.value)
        if get(ctypes.byref(n), name) != 0:
            return path
        local = Path(os.environ["LOCALAPPDATA"])
        real = local / "Packages" / name.value / "LocalCache" / "Local" / path.relative_to(local)
        return real if real.exists() else path
    except (AttributeError, OSError, KeyError, ValueError):
        return path


def save(path: Path, data) -> None:
    HOME.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data), encoding="utf-8")


def api(cfg: dict, payload: dict, timeout: int = 60) -> dict:
    """POST to VinVerdict's collector API with the key; never prints the key."""
    body = json.dumps({"key": cfg["key"], **payload}).encode()
    req = urllib.request.Request(cfg["base"].rstrip("/") + "/api/collector", data=body, headers={"Content-Type": "application/json", "User-Agent": "VinVerdict-collector/1"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            return {"error": json.loads(e.read().decode("utf-8")).get("error", f"HTTP {e.code}")}
        except Exception:
            return {"error": f"HTTP {e.code}"}


def floor_of(s: dict):
    """Where a Facebook or Craigslist search starts: an explicit price band, else the search's believable-price floor
    from VinVerdict (below it a car is bait or a down payment shown as the price), else $1,000. Those two sort newest
    first (the live run of 2026-12-11: sorted cheapest first, all 24 Facebook cards sat at the floor itself, "$5,000
    down" bait and other makes; a new listing priced right is what a run every 6 hours should catch)."""
    return s.get("minPrice") or s.get("floor") or "1000"


def fb_url(s: dict, hub: str) -> str:
    q = {"query": f"{s['make']} {s['model']}{' hybrid' if s.get('hybrid') else ''}", "radius": "805", "sortBy": "creation_time_descend", "minPrice": floor_of(s), "minYear": s["minYear"], "maxYear": s["maxYear"]}
    if s.get("maxPrice"):
        q["maxPrice"] = s["maxPrice"]
    if s.get("maxMiles"):
        q["maxMileage"] = s["maxMiles"]
    return f"https://www.facebook.com/marketplace/{hub}/search?" + urllib.parse.urlencode(q)


def slug(x: str) -> str:
    return "-".join(x.lower().split())


def card_label(t: str) -> str:
    """A card's name: its line with a model year ("2013 Toyota Camry Hybrid XLE"), not a badge printed above it
    (TrueCar's "Discount available", a "Great price" tag)."""
    lines = [x.strip() for x in t.strip().split("\n") if x.strip()]
    car = next((x for x in lines if re.search(r"\b(?:19|20)\d\d\b", x) and re.search(r"[A-Za-z]{3}", x)), None)
    return (car or (lines[0] if lines else ""))[:140]


def site_url(s: dict, site: str) -> str:
    """Nationwide search pages on the big listing sites (each checked with a real browser, Dec 2026). Filters the
    site doesn't take (hybrid on CarMax, years on Carvana) are applied by VinVerdict when the cards arrive."""
    make, model, hyb = slug(s["make"]), slug(s["model"]), bool(s.get("hybrid"))
    y0, y1, top, bot = s["minYear"], s["maxYear"], s.get("maxPrice"), s.get("minPrice") or s.get("floor")
    if site == "autotempest":  # one page shows CarGurus, Cars.com, Carvana, TrueCar and more
        q = {"make": make, "model": model, "zip": s.get("zip") or "66952", "radius": "any", "minyear": y0, "maxyear": y1, "sort": "price_asc"}
        if hyb:
            q["keywords"] = "hybrid"
        if top:
            q["maxprice"] = top
        if bot:
            q["minprice"] = bot
        if s.get("maxMiles"):
            q["maxmiles"] = s["maxMiles"]
        return "https://www.autotempest.com/results?" + urllib.parse.urlencode(q)
    if site == "autotrader":  # searchRadius=0: the whole US
        q = {"zip": s.get("zip") or "66952", "searchRadius": 0, "startYear": y0, "endYear": y1, "sortBy": "derivedpriceASC", "numRecords": 100}
        if hyb:
            q["fuelTypeGroup"] = "HYB"
        if top:
            q["maxPrice"] = top
        if bot:
            q["minPrice"] = bot
        if s.get("maxMiles"):
            q["maxMileage"] = s["maxMiles"]
        return f"https://www.autotrader.com/cars-for-sale/used-cars/{make}/{model}/?" + urllib.parse.urlencode(q)
    if site == "carmax":  # ships nationwide
        return f"https://www.carmax.com/cars/{make}/{model}?year={y0}-{y1}" + (f"&price={bot or 0}-{top or 500000}" if top or bot else "")
    if site == "carvana":  # sells nationwide
        return f"https://www.carvana.com/cars/{make}-{model}{'-hybrid' if hyb else ''}"
    if site == "truecar":
        return f"https://www.truecar.com/used-cars-for-sale/listings/{make}/{model}{'-hybrid' if hyb else ''}/year-{y0}-{y1}/?" + urllib.parse.urlencode({**({"price_low": bot} if bot else {}), **({"price_high": top} if top else {}), "sort[]": "price_asc"})
    if site == "offerup":  # near the PC's location
        return "https://offerup.com/search?" + urllib.parse.urlencode({"q": f"{s['make']} {s['model']}{' hybrid' if hyb else ''}", **({"PRICE_MIN": bot} if bot else {}), **({"PRICE_MAX": top} if top else {})})
    raise ValueError(site)


# CarMax left out (2026-12-11): its bot check refused every page, every run.
SITES = ["autotempest", "autotrader", "carvana", "truecar", "offerup"]
# The market sampler (Amogh, 2026-12-09): every Camry Hybrid (2013+) and Accord Hybrid (2014+) at any price, read
# in price bands so each page isn't only the cheapest cars, and sent to VinVerdict's market table as comparison data
# (op "market"; supabase/migrations/20261209b_market_listings.sql). Never candidates, never alerts; free (no quota).
MARKET = [
    {"id": "market-camry-hybrid", "name": "Market: Camry Hybrid", "make": "Toyota", "model": "Camry", "hybrid": True, "minYear": 2013},
    {"id": "market-accord-hybrid", "name": "Market: Accord Hybrid", "make": "Honda", "model": "Accord", "hybrid": True, "minYear": 2014},
]
MARKET_BANDS = [(1000, 10000), (10000, 14000), (14000, 18000), (18000, 23000), (23000, None)]
MARKET_LOCAL_BANDS = [(6000, 16000), (16000, None)]
MARKET_SITES = ["autotempest", "autotrader", "truecar", "offerup"]
MARKET_PAGES = int(os.environ.get("VV_MARKET_PAGES", "10"))


def market_queue(zip_: str) -> list[tuple]:
    """Every sampler page: the big sites in 5 price bands, Carvana (no price filter), Facebook hubs and Craigslist in 2."""
    y1 = time.gmtime().tm_year + 1
    band = lambda lo, hi: f"${lo // 1000}k-{f'${hi // 1000}k' if hi else 'up'}"
    out = []
    for m in MARKET:
        base = {**m, "maxYear": y1, "zip": zip_}
        for lo, hi in MARKET_BANDS:
            s = {**base, "minPrice": lo, "maxPrice": hi}
            out += [(s, "web", f"{site} {band(lo, hi)}", site_url(s, site)) for site in MARKET_SITES]
        out.append((base, "web", "carvana", site_url(base, "carvana")))
        for lo, hi in MARKET_LOCAL_BANDS:
            s = {**base, "minPrice": lo, "maxPrice": hi}
            out += [(s, "fb", f"{hub} {band(lo, hi)}", fb_url(s, hub)) for hub in FB_HUBS]
            out += [(s, "cl", f"{site} {band(lo, hi)}", cl_url(s, site)) for site in CL_SITES]
    return out


# Chrome slows a window nobody can see (pages that load their cars bit by bit never finish): not this one.
NO_THROTTLE = ["--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling"]


def cl_url(s: dict, site: str) -> str:
    # Craigslist needs every word in the title: the model (and "hybrid") only, not the make.
    q = {"query": f"{s['model']}{' hybrid' if s.get('hybrid') else ''}", "min_auto_year": s["minYear"], "max_auto_year": s["maxYear"], "min_price": floor_of(s), "searchNearby": "2", "sort": "date"}
    if s.get("maxPrice"):
        q["max_price"] = s["maxPrice"]
    if s.get("maxMiles"):
        q["max_auto_miles"] = s["maxMiles"]
    if s.get("seller") == "private":
        q["purveyor"] = "owner"
    elif s.get("seller") == "dealer":
        q["purveyor"] = "dealer"
    return f"https://{site}.craigslist.org/search/cta?" + urllib.parse.urlencode(q)


def pause() -> None:
    time.sleep(random.uniform(5, 11))


BOT_WALL = "blocked by the site's bot check"
# What the sites' bot checks print (seen 2026-12-11: CarMax's Akamai "Access Denied", TrueCar's "Press & Hold",
# Autotrader's "page unavailable", AutoTempest's Cloudflare "Just a moment").
BOT_WALL_TEXT = re.compile(r"access denied|access to this page has been denied|press & hold|press and hold|just a moment|performing security verification|verify you are (?:a )?human|are you a robot|page (?:is )?unavailable", re.I)


def site_of(kind: str, hub: str) -> str:
    """The site a page belongs to: Facebook, Craigslist, or the big site's name ("autotempest $10k-$14k")."""
    return "facebook" if kind == "fb" else "craigslist" if kind == "cl" else hub.split(" ")[0]


def bot_wall(page) -> bool:
    """The page is a bot check instead of listings (only a short page counts: a results page can say 'unavailable')."""
    try:
        head = page.evaluate("() => document.title + '\\n' + (document.body ? document.body.innerText.slice(0, 1500) : '')")
        n = page.evaluate("() => document.body ? document.body.innerText.length : 0")
    except Exception:
        return False
    return n < 3000 and bool(BOT_WALL_TEXT.search(head))


def collect_page(page, script: str) -> list[dict]:
    """Run the Collect bookmark's own code on the open page and take what it would have sent."""
    page.evaluate("() => { window.open = (x) => { window.__vv = x; }; window.alert = () => {}; }")
    page.evaluate(script)
    sent = page.evaluate("() => window.__vv || null")
    if not sent:
        return []
    return json.loads(urllib.parse.unquote(sent.split("#collect=", 1)[1])).get("items", [])


def notify(text: str) -> None:
    """A Windows notification (no extra modules); ignored elsewhere."""
    if os.name != "nt":
        return
    ps = (
        "Add-Type -AssemblyName System.Windows.Forms; $n = New-Object System.Windows.Forms.NotifyIcon; "
        "$n.Icon = [System.Drawing.SystemIcons]::Information; $n.Visible = $true; "
        f"$n.ShowBalloonTip(10000, 'VinVerdict', '{text.replace(chr(39), '')}', 'Info'); Start-Sleep 11; $n.Dispose()"
    )
    subprocess.Popen(["powershell", "-NoProfile", "-WindowStyle", "Hidden", "-Command", ps], creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


NTFY = "https://ntfy.sh"


def phone_send(cfg: dict, msg: dict) -> bool:
    """One push to the owner's private ntfy topic (free, no account). Returns whether ntfy took it."""
    body = json.dumps({"topic": cfg["phone"], **msg}).encode()
    req = urllib.request.Request(cfg.get("ntfy", NTFY), data=body, headers={"Content-Type": "application/json", "User-Agent": "VinVerdict-collector/1"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            return r.status == 200
    except Exception as e:
        print(f"Phone alert not sent ({str(e)[:80]})")
        return False


def phone_alerts(cfg: dict, deals: list[dict], state: dict) -> None:
    """
    A phone alert for each new deal that meets the rule (VinVerdict marks it `phone`): a Great or Good deal, a real VIN
    that NHTSA confirms, a clean title (a record, or the ad's word, said as such), no accident mentioned and no title question. Each alert opens the listing when tapped, and has its link
    and VIN in the text. A listing is alerted once; at most 5 a run (the rest are on the Auto search page).
    """
    if not cfg.get("phone"):
        return
    sent = state.setdefault("alerted", [])
    # Once per car: a reposted listing has a new address but the same VIN (every alert has one).
    vin_of = lambda d: f"vin:{d['vin'].upper()}" if isinstance(d.get("vin"), str) and d["vin"] else None
    fresh = [d for d in deals if d.get("phone") and d["url"] not in sent and vin_of(d) not in sent]
    for d in sorted(fresh, key=lambda d: d["price"])[:5]:
        miles = f"{d['miles']:,} mi" if d.get("miles") else "miles not shown"
        under = f" About ${d['under']:,} under a typical price for cars like it." if d.get("under") else ""
        # Only a record is "on record": the ad's own "clean title" is the seller's word (Dec 11: every alert said "on
        # record", whatever the source).
        title = {"you": "Clean title on record (your history check)", "carfax": "Clean title on record (Carfax, via the dealer feed)",
                 "listing": "The ad says clean title, not on record yet"}.get(d.get("titleFrom"), "Title not confirmed")
        text = (
            f"${d['price']:,}, {miles}{', ' + d['place'] if d.get('place') else ''}.{under}\n"
            f"VIN {d['vin']} (matches NHTSA). {title}; no accident mentioned: confirm both with the history report before paying.\n"
            f"{d['url']}"
        )
        ok = phone_send(cfg, {
            "title": f"{'Great' if d.get('tier') == 'great' else 'Good'} deal: {d['title']}",
            "message": text,
            "click": d["url"],
            "tags": ["car"],
            "priority": 4,
            "actions": [{"action": "view", "label": "Open the listing", "url": d["url"]}],
        })
        if ok:
            sent.append(d["url"])
            if vin_of(d):
                sent.append(vin_of(d))
            print(f"  Phone alert sent: {d['title']} ${d['price']:,}")
    state["alerted"] = sent[-1000:]


def new_topic() -> str:
    """
    A private ntfy topic that's easy to type on a phone: "vv-" and 16 random letters and digits in groups of four
    (80 random bits: unguessable). Anyone who knows it can read the alerts, so it's never shown on a website.
    """
    raw = base64.b32encode(secrets.token_bytes(10)).decode().lower()  # 16 characters, a-z and 2-7
    return "vv-" + "-".join(raw[i : i + 4] for i in range(0, 16, 4))


def write_report(rows: list[dict], deals: dict, base: str) -> None:
    """
    The last run as a page on this PC (REPORT): each search page it read (with its link, so you can see what it saw),
    how many listings were on it, how many fit the search and how many were new, then every listing that fit, linked.
    Plain HTML, every text escaped, only http(s) links; nothing is sent anywhere.
    """
    import html as h
    esc = lambda x: h.escape(str(x), quote=True)
    link = lambda u, text: f'<a href="{esc(u)}" target="_blank" rel="noopener noreferrer">{esc(text)}</a>' if isinstance(u, str) and u.startswith(("https://", "http://")) else esc(text)
    when = time.strftime("%Y-%m-%d %H:%M")
    out = [f"<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>VinVerdict collector: last run</title>",
           "<style>body{font:15px/1.5 system-ui,sans-serif;max-width:960px;margin:24px auto;padding:0 16px;color:#1a1a1a}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:6px 8px;text-align:left;vertical-align:top}th{background:#f3f3f3}.n{text-align:right}.fit{color:#14532d;font-weight:600}.muted{color:#666}</style>",
           f"<h1>Collector run, {esc(when)}</h1>",
           f"<p class=muted>Every search page this run read, with its link (open it to see what it saw), and every listing that fit your search. The cars are on {link(base.rstrip('/') + '/searches', 'your Auto search page')}, checked and ranked.</p>"]
    if deals:
        out.append("<h2>New good or great deals</h2><ul>")
        for d in deals.values():
            out.append(f"<li>{esc('Great' if d.get('tier') == 'great' else 'Good')} deal: {link(d.get('url'), d.get('title', 'listing'))}, ${d.get('price', 0):,}</li>")
        out.append("</ul>")
    out.append("<h2>Pages searched</h2><table><tr><th>Search</th><th>Where</th><th class=n>Listings read</th><th class=n>Fit</th><th class=n>New</th></tr>")
    for r in rows:
        out.append(f"<tr><td>{esc(r['search'])}</td><td>{link(r['url'], r['where'])}</td><td class=n>{r['read']}</td><td class='n{' fit' if r['fit'] else ''}'>{r['fit']}</td><td class=n>{r['new']}</td></tr>")
    out.append("</table>")
    fits = unique_fits(rows)
    out.append(f"<h2>Listings that matched the filters ({len(fits)}, not yet checked)</h2>")
    out.append(f"<p class=muted>Each is checked (VIN, accidents, title, scam signs, price) on {link(base.rstrip('/') + '/searches#last-run', 'your Auto search page')}: only the cars that pass are listed there as worth a look.</p>")
    if fits:
        out.append("<table><tr><th>Listing</th><th>Where</th><th>Search</th></tr>")
        for r, k in fits:
            out.append(f"<tr><td>{link(k['url'], k['label'])}</td><td>{esc(r['where'])}</td><td>{esc(r['search'])}</td></tr>")
        out.append("</table>")
    else:
        out.append("<p class=muted>None this run: the listings read didn't match the search's years, price or miles.</p>")
    notes = run_notes()
    if notes:
        out.append(f"<h2>Run notes</h2><p class=muted>From the run's log ({esc(on_disk(LOG))}; every run's report and log are kept in {esc(on_disk(RUNS))}): listings opened, the deep check, alerts and anything that went wrong.</p><ul>")
        out += [f"<li>{esc(n)}</li>" for n in notes]
        out.append("</ul>")
    REPORT.parent.mkdir(parents=True, exist_ok=True)
    REPORT.write_text("\n".join(out), encoding="utf-8")


class RunLog:
    """
    What a run prints, also kept in LOG (overwritten each run) and in memory for the report's "Run notes": a scheduled
    run has no console, so how many listings it opened, why there was no deep check and which alerts went out were lost
    (the audit of the run of Dec 11, 7:48 AM couldn't tell). Never given the key or the phone topic: only runs print here.
    """

    def __init__(self, out, path: Path):
        self.out, self.lines, self.buf = out, [], ""
        path.parent.mkdir(parents=True, exist_ok=True)
        self.file = path.open("w", encoding="utf-8")

    def write(self, s: str) -> int:
        if self.out is not None:
            try:
                self.out.write(s)
            except Exception:
                pass
        self.file.write(s)
        self.file.flush()
        self.buf += s
        *done, self.buf = self.buf.split("\n")
        self.lines += done
        return len(s)

    def flush(self) -> None:
        if self.out is not None:
            try:
                self.out.flush()
            except Exception:
                pass


def archive_run(started: float) -> None:
    """
    A copy of this run's report and log in RUNS, named by when the run started, the newest KEEP_RUNS kept: the next run
    overwrites last-run.html and last-run.log, so a run nobody read before the next one was lost to the audit (the 7:48
    AM log of Dec 11 was gone by 1:48 PM). A file this run didn't write (it stopped before its report) isn't copied.
    """
    name = time.strftime("%Y-%m-%d_%H%M", time.localtime(started))
    try:
        RUNS.mkdir(parents=True, exist_ok=True)
        for src, ext in ((REPORT, ".html"), (LOG, ".log")):
            if src.exists() and src.stat().st_mtime >= started:
                shutil.copyfile(src, RUNS / f"{name}{ext}")
        for ext in (".html", ".log"):
            for old in sorted(RUNS.glob(f"*{ext}"))[:-KEEP_RUNS]:
                old.unlink()
    except OSError as e:
        print("Couldn't keep a copy of this run:", str(e)[:120])


# The run's lines worth a second look in the report: opens, the deep check, alerts, and what went wrong.
NOTE = re.compile(r"^\s*(Opened \d|Deep check|Phone alert|Not a deal|couldn't open)|skipped|blocked|logged out|log in", re.I)


def run_notes() -> list[str]:
    return [l.strip() for l in getattr(sys.stdout, "lines", []) if NOTE.search(l)][:40]


def listing_key(url: str) -> str:
    """One key per listing (a Facebook item by its number; otherwise the address without its query or trailing slash)."""
    m = re.search(r"facebook\.com/marketplace/item/(\d+)", url or "")
    return f"facebook:{m.group(1)}" if m else (url or "").split("?")[0].split("#")[0].rstrip("/").lower()


def best_opens(cands: list[tuple[dict, str, float]], state: dict, n: int) -> list[tuple[dict, str]]:
    """The n listings to open: each once (by listing), never one opened before for its search, lowest score first
    (the asking price against the search's most you'll pay; ties keep the order they were read)."""
    out, keys, before = [], set(), {}
    for s, u, score in sorted(cands, key=lambda c: c[2]):
        k, sid = listing_key(u), str(s["id"])
        if sid not in before:
            before[sid] = {listing_key(x) for x in state["seen"].get(sid, [])}
        # A Craigslist repost (the same title words in its address, the same price against the search's most) is the
        # same car: one open is enough (Dec 11: one dealer's Camry was up eight times).
        m = re.search(r"craigslist\.org/(?:view/)?d/([^/]+)/", u)
        repost = (sid, m.group(1), score) if m else None
        if k in keys or k in before[sid] or (repost and repost in keys):
            continue
        keys.add(k)
        if repost:
            keys.add(repost)
        out.append((s, u))
        if len(out) >= n:
            break
    return out


def unique_fits(rows: list[dict]) -> list[tuple[dict, dict]]:
    """Every listing that matched, once: the same car shows on several search pages (one per query and place)."""
    seen, out = set(), []
    for r in rows:
        for k in r["kept"]:
            key = listing_key(k["url"])
            if key not in seen:
                seen.add(key)
                out.append((r, k))
    return out


DEEP_PER_RUN = int(os.environ.get("VV_DEEP", "3"))
DEEP_KEEP_DAYS = 7


def run_fits(rows: list[dict]) -> list[dict]:
    return [{"url": k["url"], "label": k["label"], "where": r["where"], "search": r["search"]} for r, k in unique_fits(rows)]


def deep_checks(cfg: dict, rows: list[dict], state: dict) -> list[dict]:
    """
    VinVerdict's deep check of the best cars this run found (Auto search plan, step 4): the full check with the price
    check and the free AI analyst, one car per request. VinVerdict picks the car and refuses beyond the day's even share
    of the free quota; this only remembers which listings were checked (a week, unless the price drops) and how many
    today, so the same car isn't checked twice. Every answer from the last week rides along with each run's report
    (newest 10), so the Auto search page keeps showing it while the car is listed; the phone note names only new ones.
    """
    fits = run_fits(rows)
    now = time.time()
    checked = {k: v for k, v in state.get("deep", {}).items() if now - v.get("at", 0) < DEEP_KEEP_DAYS * 86400}
    state["deep"] = checked
    if not fits or DEEP_PER_RUN < 1:
        print("Deep check: none (no listing in this run fits a search)." if not fits else "Deep check: off (VV_DEEP is 0).")
        return kept_answers(checked)
    day = time.strftime("%Y-%m-%d", time.gmtime())
    for _ in range(DEEP_PER_RUN):
        today = sum(1 for v in checked.values() if v.get("day") == day)
        done = [{"key": k, "price": v["price"]} for k, v in checked.items()]
        got = api(cfg, {"op": "deep", "fits": fits, "done": done, "today": today}, timeout=90)
        result = got.get("result")
        if "error" in got or not result:
            if got.get("error") and got["error"] != "Unknown request.":
                print("Deep check:", got["error"])
            elif got.get("stop"):
                print("Deep check:", got["stop"])
            break
        checked[result["key"]] = {"at": now, "day": day, "price": result["price"], "result": result}
        state["deep"] = checked
        save(STATE, state)
        print(f"Deep check: {result['name']} ${result['price']:,}: {result['decision']}")
        if got.get("left", 0) < 1:
            break
    state["deep"] = checked
    return kept_answers(checked)


def kept_answers(checked: dict) -> list[dict]:
    """The last week's deep-check answers, newest first, at most 10 (what a run report carries)."""
    rows = sorted((v for v in checked.values() if isinstance(v.get("result"), dict)), key=lambda v: -v.get("at", 0))
    return [v["result"] for v in rows[:10]]


def send_run(cfg: dict, rows: list[dict], deals: dict, base: str, since: str, deep: list[dict] | None = None) -> set[str]:
    """
    The run's report to VinVerdict, shown on the Auto search page ("Last collector run": every listing checked and
    sorted), and, only when new cars are worth a look (a VIN NHTSA confirms, no accident mentioned, a believable price,
    a clean title on record), a short phone note naming them (Amogh, 2026-12-09 and 2026-12-10). A failure here never
    stops the run's own results. Returns the listings (by listing_key) the whole run's review left out or the deep
    check said to skip, so the run's "good deal" notices leave them out too.
    """
    report = {
        "pages": [{"search": r["search"], "searchId": r["searchId"], "where": r["where"], "url": r["url"], "read": r["read"], "fit": r["fit"], "new": r["new"], **({"error": str(r["error"])[:120]} if r.get("error") else {})} for r in rows],
        "fits": run_fits(rows),
        "deals": len(deals),
        "deep": deep or [],
    }
    if not report["pages"]:
        return set()
    got = api(cfg, {"op": "run", "report": report, "since": since})
    if "error" in got:
        print("Run report not saved on VinVerdict:", got["error"])
        return set()
    summary = got.get("summary")
    if summary and cfg.get("phone"):
        link = base.rstrip("/") + "/searches#last-run"
        phone_send(cfg, {"title": "VinVerdict: new cars worth a look", "message": f"{summary}. Tap to see their checks.", "click": link, "tags": ["mag"], "priority": 3,
                         "actions": [{"action": "view", "label": "See the report", "url": link}]})
    return {listing_key(u) for u in got.get("notDeals") or [] if isinstance(u, str)}


def phone_setup(arg: str) -> int:
    cfg = load(CONFIG, None)
    if not cfg or not cfg.get("key"):
        print("Set up the collector first (--setup with your collector key).")
        return 2
    if arg == "off":
        cfg.pop("phone", None)
        save(CONFIG, cfg)
        print("Phone alerts are off.")
        return 0
    if not cfg.get("phone"):
        cfg["phone"] = new_topic()
        save(CONFIG, cfg)
    print("Phone alerts for Great deals (free, no account):")
    print("  1. Install the free ntfy app on your phone (App Store or Google Play: 'ntfy').")
    print("  2. Open it, tap +, and subscribe to this topic (type it exactly; keep it private):")
    print(f"       {cfg['phone']}")
    print("  3. Leave 'Use another server' off (ntfy.sh). A test alert is on its way now.")
    ok = phone_send(cfg, {"title": "VinVerdict alerts are on", "message": "You'll get a Great or Good deal here when its VIN matches NHTSA's record, a clean title is on record and no accident or title question shows. Tap an alert to open the listing.", "tags": ["car"]})
    print("Test alert sent." if ok else "Couldn't reach ntfy just now; alerts will still be tried on each run.")
    return 0


def run(show: bool) -> int:
    cfg = load(CONFIG, None)
    if not cfg or not cfg.get("key"):
        print("No collector key yet: make one on VinVerdict's Auto search page, then run --setup <key>.")
        return 2
    got = api(cfg, {"op": "searches"})
    if "error" in got:
        print("VinVerdict said:", got["error"])
        return 1
    searches = got.get("searches", [])
    if not searches:
        print(got.get("note", "No active searches."))
        return 0
    script = api(cfg, {"op": "script"}).get("script")
    if not script:
        print("Couldn't get the collector's reader from VinVerdict.")
        return 1

    since = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    deals: dict[str, dict] = {}
    drops: dict[str, dict] = {}

    def keep(found, dropped=None) -> None:
        # One entry per car: a reposted Craigslist car has a new address each time but the same VIN (Dec 11: one
        # Las Vegas dealer's Camry Hybrid was listed three times among the run's new deals).
        for d in found or []:
            k = f"vin:{d['vin'].upper()}" if isinstance(d.get("vin"), str) and d["vin"] else d["url"]
            if k not in deals or d["price"] < deals[k]["price"]:
                deals[k] = d
        # Price drops on cars you're working on (the tracker): the biggest drop seen for each car this run.
        for d in dropped or []:
            if d["url"] not in drops or d["drop"] > drops[d["url"]]["drop"]:
                drops[d["url"]] = d

    # The daily dealer and private-seller search (MarketCheck) for any search that's due: on VinVerdict's server,
    # inside the free quota, so Auto search stays fresh even when no one opens it.
    # Its finds go in the run's report like a page's, so the run card shows them and the deep check can pick them.
    dealer_pages: list[dict] = []
    for s in searches:
        r = api(cfg, {"op": "dealers", "search": s["id"], "since": since})
        for x in r.get("searches", []):
            print(f"{x['name']}: dealers and private sellers: {x['note'] if x['ran'] else 'skipped (' + x['note'] + ')'}")
            keep(x.get("deals"), x.get("drops"))
            if x.get("ran"):
                kept = [k for k in x.get("kept") or [] if isinstance(k, dict) and isinstance(k.get("url"), str)]
                dealer_pages.append({"search": x["name"], "searchId": x["search"], "where": "Dealers MarketCheck", "url": None,
                                     "read": x.get("checked", 0), "fit": len(kept), "new": 0, "kept": [{"url": k["url"], "label": str(k.get("label") or k["url"])[:140]} for k in kept]})
        if "error" in r:
            print(f"{s['name']}: dealer search: {r['error']}")
    # Read the searches again: a search's first dealer run gives it its believable-price floor, which its Facebook and
    # Craigslist pages start at (the live run of 2026-12-11 read new searches before their first dealer run: no floor).
    again = api(cfg, {"op": "searches"})
    if again.get("searches"):
        searches = again["searches"]

    state = load(STATE, {"done": {}, "seen": {}})
    queue = (
        [(s, "web", site, site_url(s, site)) for s in searches for site in SITES]
        + [(s, "fb", hub, fb_url(s, hub)) for s in searches for hub in FB_HUBS]
        + [(s, "cl", site, cl_url(s, site)) for s in searches for site in CL_SITES]
    )
    queue.sort(key=lambda x: state["done"].get(f"{x[0]['id']}|{x[1]}|{x[2]}", 0))
    todo = queue[:PAGES_PER_RUN]
    # The market sampler's pages that waited longest (stale first), after the searches' own pages.
    market = market_queue(next((s.get("zip") for s in searches if s.get("zip")), None) or "08540")
    market.sort(key=lambda x: state["done"].get(f"{x[0]['id']}|{x[1]}|{x[2]}", 0))
    todo += market[:MARKET_PAGES]

    from playwright.sync_api import sync_playwright

    added_total = 0
    market_total = 0
    opened = 0
    to_open: list[tuple[dict, str, float]] = []
    # What this run searched and found, for the report (REPORT): every search page with its link and counts, and the
    # listings that fit, with their links.
    report: list[dict] = list(dealer_pages)
    with sync_playwright() as p:
        # A real browser window (most listing sites refuse a hidden one), placed off-screen unless --show.
        ctx = p.chromium.launch_persistent_context(str(PROFILE), headless=False, viewport={"width": 1280, "height": 900}, locale="en-US", args=NO_THROTTLE + ([] if show else ["--window-position=-32000,-32000"]))
        page = ctx.new_page()
        walled: set[str] = set()
        for s, kind, hub, url in todo:
            site = site_of(kind, hub)
            if site in walled:
                continue
            try:
                page.goto(url, wait_until="domcontentloaded", timeout=45000)
                page.wait_for_timeout(9000 if kind == "web" else 5000)
                if kind == "fb" and ("/login" in page.url or "checkpoint" in page.url):
                    print("Facebook is asking to log in or check the account: run --login, then try again. Stopping Facebook for this run.")
                    todo = [t for t in todo if t[1] != "fb"]
                    continue
                if bot_wall(page):
                    # Said on the run card, and the site's other pages wait for the next run (each would be refused).
                    walled.add(site)
                    where = f"{'Facebook' if kind == 'fb' else 'Craigslist' if kind == 'cl' else 'Web'} {hub}"
                    report.append({"search": s["name"], "searchId": None if str(s["id"]).startswith("market-") else s["id"], "where": where, "url": url, "read": 0, "fit": 0, "new": 0, "error": BOT_WALL, "kept": []})
                    print(f"{s['name']}: {where}: {BOT_WALL}; skipping {site} for this run")
                    state["done"][f"{s['id']}|{kind}|{hub}"] = time.time()
                    pause()
                    continue
                for _ in range(10 if kind == "web" else 6):
                    page.mouse.wheel(0, 1400)
                    page.wait_for_timeout(700)
                items = collect_page(page, script)
                if str(s["id"]).startswith("market-"):
                    r = api(cfg, {"op": "market", "items": items}) if items else {"kept": 0, "added": 0}
                    where = f"Market sampler: {'Facebook' if kind == 'fb' else 'Craigslist' if kind == 'cl' else 'Web'} {hub} ({r.get('kept', 0)} kept, {r.get('added', 0)} new)"
                    report.append({"search": s["name"], "searchId": None, "where": where, "url": url, "read": len(items), "fit": 0, "new": 0, "error": r.get("error"), "kept": []})
                    market_total += r.get("added", 0) if isinstance(r.get("added"), int) else 0
                    state["done"][f"{s['id']}|{kind}|{hub}"] = time.time()
                    save(STATE, state)
                    print(f"{s['name']}: {where}: {len(items)} read" + (f" ({r['error']})" if "error" in r else ""))
                    pause()
                    continue
                r = api(cfg, {"op": "add", "search": s["id"], "items": items, "since": since}) if items else {"added": 0, "matched": 0}
                keep(r.get("deals"), r.get("drops"))
                added_total += r.get("added", 0) if isinstance(r.get("added"), int) else 0
                kept = [u for u in (r.get("kept") or []) if isinstance(u, str)]
                label = {i.get("u"): card_label(i.get("t") or "") for i in items if isinstance(i, dict)}
                report.append({"search": s["name"], "searchId": s["id"], "where": f"{'Facebook' if kind == 'fb' else 'Craigslist' if kind == 'cl' else 'Web'} {hub}", "url": url,
                               "read": len(items), "fit": r.get("matched", 0), "new": r.get("added", 0), "error": r.get("error"),
                               "kept": [{"url": u, "label": label.get(u) or label.get(u.rstrip("/")) or u} for u in kept]})
                state["done"][f"{s['id']}|{kind}|{hub}"] = time.time()
                print(f"{s['name']}: {'Facebook' if kind == 'fb' else 'Craigslist' if kind == 'cl' else 'Web'} {hub}: {len(items)} read, {r.get('matched', 0)} fit, {r.get('added', 0)} new" + (f" ({r['error']})" if "error" in r else ""))
                # Cards to open later (their miles, VIN and words aren't on a Facebook, Craigslist or OfferUp card; the
                # big sites' cards have them): the ones that fit, ranked by the server, gathered from every page first.
                # An OfferUp card hides a rebuilt title and a dealer seller (Dec 11: a $8,999 2016 Camry Hybrid fit
                # from its card; its page says "Rebuilt title", sold by a verified dealer).
                if kind in ("fb", "cl") or site == "offerup":
                    ranked = [o for o in r.get("opens") or [] if isinstance(o, dict) and isinstance(o.get("u"), str)]
                    for o in ranked or [{"u": u, "score": 1} for u in r.get("open", []) if isinstance(u, str)]:
                        to_open.append((s, o["u"], o.get("score") if isinstance(o.get("score"), (int, float)) else 1))
                save(STATE, state)
            except Exception as e:
                print(f"{s['name']}: {hub}: skipped ({str(e)[:80]})")
            pause()
        # Open the run's most promising new listings, cheapest against the most you'll pay first, from every page
        # together (the run of Dec 11 read 1,124 listings and opened only the first pages' cards, in page order).
        for s, u in best_opens(to_open, state, LISTINGS_PER_RUN):
            pause()
            try:
                page.goto(u, wait_until="domcontentloaded", timeout=45000)
                page.wait_for_timeout(4000)
                text = page.evaluate("() => document.body.innerText")[:6000]
                item = {"u": u, "t": text, "p": 1}
                # A Craigslist post's map point (its text has no state, so no distance otherwise).
                if "craigslist.org" in u:
                    g = page.evaluate("() => { const m = document.querySelector('#map[data-latitude]'); return m ? [Number(m.dataset.latitude), Number(m.dataset.longitude)] : null }")
                    if isinstance(g, list) and len(g) == 2:
                        item["g"] = g
                got = api(cfg, {"op": "add", "search": s["id"], "items": [item], "since": since})
                keep(got.get("deals"), got.get("drops"))
            except Exception as e:
                print("  couldn't open a listing:", str(e)[:80])
            seen = state["seen"].setdefault(str(s["id"]), [])
            seen.append(u)
            state["seen"][str(s["id"])] = seen[-3000:]
            opened += 1
            save(STATE, state)
        print(f"Opened {opened} listing{'s' if opened != 1 else ''} of {len({listing_key(u) for _, u, _ in to_open})} that fit.")
        ctx.close()
    save(STATE, state)
    base = cfg.get("base", "https://vinverdict.vercel.app")
    try:
        deep = deep_checks(cfg, report, state)
    except Exception as e:  # a slow or unreachable VinVerdict never stops the run's own report
        print("Deep check skipped:", str(e)[:120])
        deep = kept_answers(state.get("deep", {}))
    save(STATE, state)
    # The run's "good deal" notices (worked out page by page) lose any car the whole run's review left out or the
    # deep check said to skip; then the phone alerts and the PC report go out.
    out = send_run(cfg, report, deals, base, since, deep)
    for k in [k for k, d in deals.items() if listing_key(d["url"]) in out]:
        print(f"  Not a deal after the whole run's review: {deals[k].get('title', deals[k]['url'])}")
        del deals[k]
    phone_alerts(cfg, list(deals.values()), state)
    save(STATE, state)
    write_report(report, deals, base)
    print(f"Report of everything this run searched and found: on your Auto search page ({base.rstrip('/')}/searches#last-run), and on this PC with --report")
    print(f"Done: {added_total} new listings, {len(deals)} new good or great deals, {market_total} new cars in the market table.")
    for d in deals.values():
        print(f"  {'Great' if d['tier'] == 'great' else 'Good'} deal: {d['title']} ${d['price']:,}  {d['url']}")
    for d in drops.values():
        print(f"  Price drop on a car you're working on: {d['title']} now ${d['price']:,} (down ${d['drop']:,})  {d['url']}")
    if drops:
        top = sorted(drops.values(), key=lambda d: -d["drop"])[0]
        notify(f"Price dropped on a car you're working on: {top['title']} now ${top['price']:,} (down ${top['drop']:,}). Open Auto search.")
    if deals:
        best = sorted(deals.values(), key=lambda d: (d["tier"] != "great", d["price"]))[:2]
        notify(f"{len(deals)} new good deal{'s' if len(deals) != 1 else ''}: " + "; ".join(f"{d['title']} ${d['price']:,}" + (f" (${d['under']:,} under typical)" if d.get("under") else "") for d in best) + ". Open Auto search.")
    elif added_total:
        notify(f"{added_total} new listing{'s' if added_total != 1 else ''} found (no new good deals). Open Auto search to see them.")
    return 0


def login() -> int:
    from playwright.sync_api import sync_playwright

    with sync_playwright() as p:
        ctx = p.chromium.launch_persistent_context(str(PROFILE), headless=False, viewport={"width": 1280, "height": 900}, locale="en-US")
        page = ctx.new_page()
        page.goto("https://www.facebook.com/login")
        print("Log in to Facebook in the window that opened, then close the window.")
        try:
            page.wait_for_event("close", timeout=0)
        except Exception:
            pass
        ctx.close()
    print("Saved. The collector will use this login.")
    return 0


def schedule(on: bool) -> int:
    if os.name != "nt":
        print("Scheduling is for Windows; on another system use cron to run this script every 6 hours.")
        return 1
    if not on:
        r = subprocess.run(["schtasks", "/Delete", "/TN", TASK, "/F"], capture_output=True, text=True)
        print("Removed." if r.returncode == 0 else r.stderr.strip())
        return r.returncode
    cmd = f'"{sys.executable}" "{Path(__file__).resolve()}"'
    r = subprocess.run(["schtasks", "/Create", "/SC", "HOURLY", "/MO", "6", "/TN", TASK, "/TR", cmd, "/F"], capture_output=True, text=True)
    if r.returncode != 0:
        print(r.stderr.strip())
        return r.returncode
    # A run missed while the PC slept runs once when it wakes, and a laptop on battery runs too (Amogh 2026-12-12: the
    # PC slept from 12:52 AM to 9:13 PM and all four of the day's runs were skipped). It never wakes the PC.
    fix = (f"$s = (Get-ScheduledTask -TaskName '{TASK}').Settings; $s.StartWhenAvailable = $true; "
           f"$s.DisallowStartIfOnBatteries = $false; $s.StopIfGoingOnBatteries = $false; "
           f"Set-ScheduledTask -TaskName '{TASK}' -Settings $s | Out-Null")
    f = subprocess.run(["powershell", "-NoProfile", "-Command", fix], capture_output=True, text=True)
    print("Scheduled every 6 hours while this PC is on; a run missed while it slept runs when it wakes, on battery too."
          if f.returncode == 0 else "Scheduled every 6 hours while this PC is on and plugged in (couldn't set catch-up runs: " + f.stderr.strip()[:120] + ")")
    return 0


def main() -> int:
    # Listing titles carry dashes and emoji the Windows console can't show: never let that stop a run.
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--setup", metavar="KEY", help="save the collector key from VinVerdict's Auto search page")
    ap.add_argument("--base", default="https://vinverdict.vercel.app", help="VinVerdict's address (default: the live site)")
    ap.add_argument("--login", action="store_true", help="log in to Facebook once in the collector's browser")
    ap.add_argument("--show", action="store_true", help="show the browser while it runs")
    ap.add_argument("--schedule", action="store_true", help="run every 6 hours (Windows Task Scheduler)")
    ap.add_argument("--unschedule", action="store_true", help="stop the scheduled runs")
    ap.add_argument("--phone", nargs="?", const="on", choices=["on", "off"], help="phone alerts for Great or Good verified deals through the free ntfy app (off: stop them)")
    ap.add_argument("--report", action="store_true", help="open the last run's report (every page searched and listing found) in your browser")
    a = ap.parse_args()
    if a.setup:
        if not a.setup.startswith("vvc_") or len(a.setup) != 52:
            print("That doesn't look like a collector key (it starts with vvc_ and is 52 characters).")
            return 2
        save(CONFIG, {"key": a.setup, "base": a.base})
        print(f"Saved in {CONFIG}.")
        return 0
    if a.login:
        return login()
    if a.phone:
        return phone_setup(a.phone)
    if a.report:
        if not REPORT.exists():
            print("No report yet: it's written at the end of each run.")
            return 1
        import webbrowser
        webbrowser.open(on_disk(REPORT).as_uri())
        print(f"Opened {on_disk(REPORT)} (every run's report and log: {on_disk(RUNS)})")
        return 0
    if a.schedule or a.unschedule:
        return schedule(a.schedule)
    started = time.time()
    sys.stdout = sys.stderr = RunLog(sys.stdout, LOG)
    try:
        return run(a.show)
    finally:
        archive_run(started)


if __name__ == "__main__":
    raise SystemExit(main())
