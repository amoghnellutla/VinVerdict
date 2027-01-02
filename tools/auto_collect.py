"""VinVerdict auto-collector: searches Facebook Marketplace and Craigslist nationwide for the owner's saved searches,
on the owner's own PC, and sends what it finds to VinVerdict (Auto search page).

Why on the PC: Facebook needs the owner's login and both sites block servers. It runs in its own browser profile
(the owner logs in to Facebook there once), reads only search results and listing pages, slowly, and never
messages or posts. Facebook's rules don't allow automated searching, so there is some risk to that Facebook account.

Nationwide: the big listing sites' own nationwide searches (AutoTempest, which shows CarGurus, Cars.com, Carvana and
TrueCar on one page; Autotrader with no distance limit; CarMax; Carvana; TrueCar; Autolist, whose every card names its VIN; OfferUp near the PC), Facebook from 12 hub cities at 500 miles each (radius=805 km, checked on the live site Dec 2026; that
covers the lower 48), Craigslist from 35 regional sites. Every run reads every Craigslist page (its plain HTML lists every result, so no
browser), and the stalest 30 browser pages (the big sites and Facebook hubs) with a pause of 5-11 seconds between
pages, each scrolled until no more listings load; then it opens up to 20 new listings to read their miles, VIN and
description. A site whose bot check refuses the browser is waited for, then tried again at the end of the run; still
refused, the run card says so (--unblock opens it to pass its check by hand once).

The "Nationwide sedan" search names no car: its many searches take turns (tools/profile_jobs.py), one page for each of its
Craigslist areas and 30 browser pages a run on top of the above, and 12 listings opened. Its sites aren't asked again
until the time they gave (Retry-After), or 6 to 48 hours. VV_PROFILE_PAGES and VV_PROFILE_LISTINGS change the two numbers.

Usage (from the VinVerdict folder; needs: python -m pip install playwright && python -m playwright install chromium):
  python tools/auto_collect.py --setup vvc_...        save the collector key from Auto search (and --base URL)
  python tools/auto_collect.py --login                open the collector's browser to sign in to a site (not needed: Facebook is read logged out)
  python tools/auto_collect.py --unblock              open the sites a bot check refused, to pass the check by hand once
  python tools/auto_collect.py                        one run now (add --show to watch it)
  python tools/auto_collect.py --ask                  what the scheduled runs do: a pop-up first (start now, snooze, skip;
                                                      starts by itself after 3 minutes), then the browser in the screen's
                                                      bottom-right corner with a strip saying what it's searching
  python tools/auto_collect.py --schedule             run every 6 hours, at 0, 6, 12 and 18 UTC all year (Windows Task Scheduler); --unschedule
  python tools/auto_collect.py --phone                phone notifications (free ntfy app): the best cars now, a 12 PM digest; --phone off
                                                      (once VinVerdict is on the phone's Home Screen with notifications on, it gets them instead)
  python tools/auto_collect.py --watch                run now in the screen's corner, without the pop-up
  python tools/auto_collect.py --work                 only the deep checks in line, hidden, no search pages (the PC agent runs it when a
                                                      just-found listing is promising)
  python tools/auto_collect.py --flush                send the due notifications now: the installed app's, and from 12 PM the ntfy digest (the 7 AM / 12 PM task)
  python tools/auto_collect.py --report               open the last run's report: every page searched and listing found
VV_TRAVERSE (or "traverse" in collector.json): "on" reads each results page to the end of its list (tools/traverse.py), at
most VV_EXTRA_PAGES (1000) more pages a run; "watch" reads the old way and records how much of each list that was; "off" is
the old way alone.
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
import traceback
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import coverage  # noqa: E402
import nightly_audit  # noqa: E402
import live_audit  # noqa: E402
import profile_jobs as pj  # noqa: E402
import traverse as tv  # noqa: E402

# VV_COLLECTOR_HOME: a different folder for the key, state and browser (tests use one, so the owner's own setup is untouched).
HOME = Path(os.environ["VV_COLLECTOR_HOME"]) if os.environ.get("VV_COLLECTOR_HOME") else Path(os.environ.get("LOCALAPPDATA", Path.home())) / "VinVerdict"
CONFIG = HOME / "collector.json"
POOL = HOME / "nation-pool.json"
REPORT = HOME / "last-run.html"
LOG = HOME / "last-run.log"
# The same for a run between the searches (--work), so it never takes the place of the last search run's log.
WORK_LOG = HOME / "last-work.log"
# What happened to each promising offer, one JSON line per event (work_trace).
WORK_TRACE = HOME / "work-trace.jsonl"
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
# Every other area the nationwide search reads (2027-01-02): a plain page each, a few seconds. The fast lane keeps to CL_SITES.
CL_MORE = [
    "bham", "anchorage", "littlerock", "hartford", "delaware", "honolulu", "boise", "desmoines", "wichita", "louisville", "neworleans", "maine",
    "jackson", "billings", "omaha", "nh", "cnj", "albuquerque", "fargo", "oklahomacity", "providence", "columbia", "siouxfalls", "vermont",
    "richmond", "charlestonwv", "milwaukee", "wyoming",
]
# No number of pages ends a run (Amogh, 2027-01-02: "dont keep a limit at all. read all the listings"). A list is read to its
# end; a site that refuses is left alone for the run; and RUN_MOST leaves room before the next run. ALL is only there so a test
# or an environment variable can ask for a short run.
ALL = 100_000
PAGES_PER_RUN = int(os.environ.get("VV_PAGES", str(ALL)))
LISTINGS_PER_RUN = int(os.environ.get("VV_LISTINGS", str(ALL)))
# Past this many seconds a run opens no more search pages or listings: what's left is first in line in the next one.
RUN_MOST = int(os.environ.get("VV_RUN_MOST", str(3 * 3600)))
# The last part of it is for opening the cars found: pages alone could use it all, and no car's own words would be read.
PAGES_MOST = RUN_MOST * 5 // 6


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
    """Whole or not at all: written beside the file, then put in its place, so a run stopped mid-write (a crash, the PC
    turned off) leaves the last good copy, never half of one (which would read as an empty state: every car forgotten)."""
    HOME.mkdir(parents=True, exist_ok=True)
    text = json.dumps(data)
    tmp = path.with_name(path.name + ".tmp")
    with tmp.open("w", encoding="utf-8") as f:
        f.write(text)
        f.flush()
        os.fsync(f.fileno())
    for wait in (0.05, 0.2, 0.5, 1, None):
        try:
            os.replace(tmp, path)
            return
        except PermissionError:  # another program is reading it this moment (Windows)
            if wait is None:
                tmp.unlink(missing_ok=True)
                raise
            time.sleep(wait)


# The nationwide search's night check and its pause (nightly_audit.py). Nothing is sent or kept before its first night.
NIGHT = nightly_audit.Night(HOME, save)


def with_ages(payload: dict, now: float | None = None) -> dict:
    """Each reading's `read_at` (this PC's clock) as its `age` in seconds when it's sent: the newer reading of a listing
    wins on the server whichever arrives first, and a wrong clock on this PC can't change which that is."""
    if not isinstance(payload.get("items"), list):
        return payload
    now = time.time() if now is None else now
    return {**payload, "items": [{**{k: v for k, v in it.items() if k != "read_at"}, "age": max(0, round(now - it["read_at"]))}
                                 if isinstance(it, dict) and isinstance(it.get("read_at"), (int, float)) else it for it in payload["items"]]}


# The going search's own record of what it covered (coverage.py); None outside a search.
COVER: "coverage.RunCoverage | None" = None


def cover_log(record: dict) -> None:
    """One page, search or offers record, for the run's coverage report and the live auditor. Nothing outside a search."""
    if COVER:
        COVER.log(record)
    LIVE.record(record)


def collector_version() -> str:
    """The commit this copy of the collector is at, with a + when its files were changed since; "unknown" without git."""
    def git(*a: str) -> str:
        return subprocess.run(["git", "-C", str(Path(__file__).resolve().parent), *a], capture_output=True, text=True, timeout=10, check=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout.strip()
    try:
        return git("rev-parse", "--short=12", "HEAD") + ("+" if git("status", "--porcelain", "--untracked-files=no", "--", ".") else "")
    except (OSError, subprocess.SubprocessError):
        return "unknown"


def cover_begin(started: float) -> None:
    """Starts the coverage report of a search. It also says which search times went by with none, and finishes the report of one that was killed."""
    global COVER
    try:
        COVER = coverage.RunCoverage(HOME, started, collector_version(), key_of=listing_key)
    except Exception as e:
        print(f"No coverage report this run ({type(e).__name__}).")


def cover_end(why: str | None = None) -> None:
    global COVER
    mine, COVER = COVER, None
    if mine:
        mine.finish(why)


# The live auditor (tools/live_audit.py): told of every page load, plain read, request and step while a search runs.
LIVE = live_audit.Off()


def live_start(started: float) -> None:
    """Starts it with a search."""
    global LIVE
    try:
        LIVE = live_audit.LiveAudit(HOME, started, page_closed, listing_site, version=collector_version()).begin()
    except Exception as e:
        LIVE = live_audit.Off()
        print(f"Live auditor: {type(e).__name__} (the search goes on)")


def live_end(why: str | None = None) -> None:
    global LIVE
    LIVE.end(why)
    LIVE = live_audit.Off()


def api(cfg: dict, payload: dict, timeout: int = 60) -> dict:
    """POST to VinVerdict's collector API with the key; never prints the key."""
    t = time.monotonic()
    try:
        got = _api(cfg, payload, timeout)
    except Exception as e:
        LIVE.sent(payload, None, round((time.monotonic() - t) * 1000), type(e).__name__)
        if COVER:
            COVER.answered(payload, {"error": "no answer"})
        raise
    LIVE.sent(payload, got, round((time.monotonic() - t) * 1000))
    if COVER:
        COVER.answered(payload, got)
    return got


def _api(cfg: dict, payload: dict, timeout: int) -> dict:
    body = json.dumps({"key": cfg["key"], **NIGHT.carry(), **with_ages(payload)}).encode()
    req = urllib.request.Request(cfg["base"].rstrip("/") + "/api/collector", data=body, headers={"Content-Type": "application/json", "User-Agent": "VinVerdict-collector/1"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            said = json.loads(e.read().decode("utf-8"))
            # "stale": the nationwide search's slot is another machine's now (send_run and nation_take go by it).
            return {"error": said.get("error", f"HTTP {e.code}"), **({"stale": True} if said.get("stale") is True else {})}
        except Exception:
            return {"error": f"HTTP {e.code}"}


class PhotoMemory:
    """
    Feeds VinVerdict's photo memory (step 4: same photos under another listing, price or place) with each card's
    thumbnail, in the background so the run never waits on it. Each listing is sent once every 30 days (state
    "photos"); VinVerdict reads the photo from the site's own image host and keeps only its fingerprint. When the
    memory isn't set up yet (20261216_photos.sql not run), it stops and forgets what it marked, to send it next time.
    """

    BATCH = 40
    AGAIN_DAYS = 30

    def __init__(self, cfg: dict, state: dict):
        import queue
        import threading
        self.cfg, self.state = cfg, state
        self.sent = state.setdefault("photos", {})
        cutoff = time.time() - self.AGAIN_DAYS * 86400
        for u in [u for u, at in self.sent.items() if not isinstance(at, (int, float)) or at < cutoff]:
            del self.sent[u]
        self.marked: list[str] = []
        self.buf: list[dict] = []
        self.kept = 0
        self.off = False
        self.q: queue.Queue = queue.Queue()
        self.worker = threading.Thread(target=self._work, daemon=True)
        self.worker.start()

    def add(self, items: list[dict]) -> None:
        """Called from the main thread with a page's cards (those with a thumbnail and not sent lately)."""
        if self.off:
            return
        for it in items:
            u, i = it.get("u"), it.get("i")
            if not isinstance(u, str) or not isinstance(i, str) or u in self.sent:
                continue
            self.sent[u] = time.time()
            self.marked.append(u)
            self.buf.append({"u": u, "t": it.get("t", ""), "i": i})
            if len(self.buf) >= self.BATCH:
                self.q.put(self.buf)
                self.buf = []

    def _work(self) -> None:
        while True:
            batch = self.q.get()
            if batch is None:
                return
            if self.off:
                continue
            try:
                r = api(self.cfg, {"op": "photos", "items": batch}, timeout=60)
            except Exception:
                continue  # a network blip loses one batch's thumbnails; the cars themselves were already sent
            if isinstance(r.get("kept"), int):
                self.kept += r["kept"]
            elif "photo memory" in str(r.get("error", "")):
                self.off = True

    def close(self, wait: float = 90) -> None:
        """Sends what's left and waits up to `wait` seconds (main thread, at the end of the run)."""
        if self.buf:
            self.q.put(self.buf)
            self.buf = []
        self.q.put(None)
        self.worker.join(timeout=wait)
        if self.off:
            for u in self.marked:
                self.sent.pop(u, None)
            print("Photo memory: not set up yet (run supabase/migrations/20261216_photos.sql once); thumbnails will be sent next time.")
        elif self.marked:
            print(f"Photo memory: {self.kept} of {len(self.marked)} new listing photo{'s' if len(self.marked) != 1 else ''} fingerprinted.")


OFFLINE_WAIT = 180


def reach(cfg: dict, wait: int = OFFLINE_WAIT) -> dict:
    """
    The run's searches, waiting up to `wait` seconds for the internet. A run missed while the PC slept starts as soon
    as it wakes (2b61a75), often before Wi-Fi is back, and its first call crashed the run with nothing in the log.
    """
    end, said = time.time() + wait, False
    while True:
        try:
            # `profile`: this collector knows the nationwide search (tools/profile_jobs.py); an older one is never given it.
            return api(cfg, {"op": "searches", "profile": 1})
        except OSError as e:  # no connection, name lookup failed, timed out
            if time.time() >= end:
                return {"error": f"no internet after {wait // 60} minutes ({str(e)[:60]}); the next run comes at its usual time"}
            if not said:
                print(f"No internet yet (the PC may have just woken up): waiting up to {wait // 60} minutes.")
                said = True
            time.sleep(15)


def floor_of(s: dict):
    """Where a Facebook or Craigslist search starts: an explicit price band, else the search's believable-price floor
    from VinVerdict (below it a car is bait or a down payment shown as the price), else $1,000. Never cheapest
    first (the live run of 2026-12-11: sorted cheapest first, all 24 Facebook cards sat at the floor itself, "$5,000
    down" bait and other makes; a new listing priced right is what a run every 6 hours should catch)."""
    return s.get("minPrice") or s.get("floor") or "1000"


def fb_url(s: dict, hub: str) -> str:
    """Never sorted: logged out, a sorted search shows mostly other models (2027-01-02, "Honda Accord hybrid": newest first, 3 Accords
    in 24 cards around Chicago and around Atlanta; in Facebook's own order 14 of 14 and 13 of 14, and that was the whole list)."""
    q = {"query": f"{s['make']} {s['model']}{' hybrid' if s.get('hybrid') else ''}", "radius": "805", "minPrice": floor_of(s), "minYear": s["minYear"], "maxYear": s["maxYear"]}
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
    if site == "truecar":  # searchRadius=5000: the whole US (without it, the cars within about 40 miles: Dec 22, 7 cars against 30 of a nationwide page)
        return f"https://www.truecar.com/used-cars-for-sale/listings/{make}/{model}{'-hybrid' if hyb else ''}/year-{y0}-{y1}/?" + urllib.parse.urlencode({**({"price_low": bot} if bot else {}), **({"price_high": top} if top else {}), "searchRadius": 5000, "sort[]": "price_asc"})
    if site == "offerup":  # near the PC's location
        return "https://offerup.com/search?" + urllib.parse.urlencode({"q": f"{s['make']} {s['model']}{' hybrid' if hyb else ''}", **({"PRICE_MIN": bot} if bot else {}), **({"PRICE_MAX": top} if top else {})})
    if site == "autolist":
        return autolist_url(s)
    raise ValueError(site)


def autolist_url(s: dict) -> str:
    """Autolist's nationwide search (radius=any), cheapest first: dealers' cars across the US, and every card links to
    its car by VIN (Amogh wants only listings that show one). Checked in the collector's browser on Dec 23, 2026: no bot
    check, 20 cards a page, the filters below honoured ("2013-2017", "$8,000-$15,000": 128 Camry Hybrids). Its cars are
    mostly CarGurus' (its photos are CarGurus'): on three pages, 2 of the 20 cars weren't among AutoTempest's 129 to 228
    cards for the same search. What it adds is the VIN on every card (NHTSA decoded 6 of 6 to the car the card names),
    so the same car found on Cars.com or CarGurus without one joins it (review's sameCar: same year and odometer). Its
    search lives in the address's fragment, and it names a hybrid as its own model ("Camry Hybrid", "Accord Hybrid").
    robots.txt allows every path."""
    y0, y1, top, bot = s["minYear"], s["maxYear"], s.get("maxPrice"), s.get("minPrice") or s.get("floor")
    q = {"make": s["make"], "model": f"{s['model']}{' Hybrid' if s.get('hybrid') else ''}", "year_min": y0, "year_max": y1}
    if bot:
        q["price_min"] = bot
    if top:
        q["price_max"] = top
    if s.get("maxMiles"):
        q["mileage_max"] = s["maxMiles"]
    q.update({"radius": "any", "sort_filter": "price:asc"})
    return "https://www.autolist.com/listings#" + urllib.parse.urlencode(q, quote_via=urllib.parse.quote)


# CarMax left out (2026-12-11): its bot check refused every page, every run.
# Not OfferUp (out 2027-01-02): its robots.txt asks automated visitors to keep off its search, and two runs found nothing new there.
SITES = ["autotempest", "autotrader", "carvana", "truecar", "autolist"]
# The market sampler (Amogh, 2026-12-09): every Camry Hybrid (2013+) and Accord Hybrid (2014+) at any price, read
# in price bands so each page isn't only the cheapest cars, and sent to VinVerdict's market table as comparison data
# (op "market"; supabase/migrations/20261209b_market_listings.sql). Never candidates, never alerts; free (no quota).
MARKET = [
    {"id": "market-camry-hybrid", "name": "Market: Camry Hybrid", "make": "Toyota", "model": "Camry", "hybrid": True, "minYear": 2013},
    {"id": "market-accord-hybrid", "name": "Market: Accord Hybrid", "make": "Honda", "model": "Accord", "hybrid": True, "minYear": 2014},
]
MARKET_BANDS = [(1000, 10000), (10000, 14000), (14000, 18000), (18000, 23000), (23000, None)]
MARKET_LOCAL_BANDS = [(6000, 16000), (16000, None)]
MARKET_SITES = ["autotempest", "autotrader", "truecar", "autolist"]
MARKET_PAGES = int(os.environ.get("VV_MARKET_PAGES", "60"))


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
    # The address Craigslist itself sends every site's search to now (each <site>.craigslist.org/search/cta answered
    # 301 to it, Dec 13): its plain page lists every result (up to about 360), read without the browser (cl_static).
    q = {"cat": "cta", "query": f"{s['model']}{' hybrid' if s.get('hybrid') else ''}", "min_auto_year": s["minYear"], "max_auto_year": s["maxYear"], "min_price": floor_of(s), "sort": "date"}
    if s.get("maxPrice"):
        q["max_price"] = s["maxPrice"]
    if s.get("maxMiles"):
        q["max_auto_miles"] = s["maxMiles"]
    if s.get("seller") == "private":
        q["purveyor"] = "owner"
    elif s.get("seller") == "dealer":
        q["purveyor"] = "dealer"
    return pj.cl_page(site, q)


# ---- Craigslist without the browser (2026-12-13) ----------------------------------------------------------------
# A Craigslist search page's plain HTML lists every result (the San Francisco page for "toyota": 358), where the
# browser's reader stopped at 80 cards. Not every result of a wide search: 312 of a 1,049-car one, with no total and no
# next page (2027-01-01), so a page of 300 or more is recorded as cut short. Read with a plain request, a few seconds apart: every Craigslist page every
# run, in about 5 minutes, and none of the run's browser pages spent on it. A refusal (403, 429, Craigslist's "This
# IP has been automatically blocked") stops the plain reads for the run; the rest go through the browser as before.
BROWSER_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
CL_CARD = re.compile(r'<li class="cl-static-search-result"[^>]*>\s*<a href="(https://[^"]+)"[^>]*>(.*?)</a>', re.S)
CL_LD = re.compile(r'<script[^>]*ld\+json[^>]*>(.*?)</script>', re.S)
CL_PART = re.compile(r'<div class="(title|price|location)">(.*?)</div>', re.S)


class ClLimited(Exception):
    """Craigslist refused a plain read. `after`: its Retry-After header, when it sent one."""

    def __init__(self, why: str, after: str | None = None):
        super().__init__(why)
        self.after = after


def _unhtml(x: str) -> str:
    import html as _html
    return re.sub(r"\s+", " ", _html.unescape(re.sub(r"<[^>]+>", " ", x))).strip()


class ClCards(list):
    """A plain page's cards. `boxes`: the results on the page, counted without reading them; `twice`: the same post again."""

    boxes, twice, refused, towns = 0, 0, None, 0

    def without_town(self) -> int:
        """Cards without their town, when that's most of a full page: Craigslist's list of places is no longer read."""
        return len(self) - self.towns if len(self) >= 20 and self.towns * 2 < len(self) else 0


def cl_places(page_html: str) -> dict[tuple[str, str], str]:
    """
    Where each post's car is, by its title and price: "Coquitlam, BC", from the list Craigslist puts in the page for search
    engines. A card shows only what its seller typed there ("Call 510-256-3207"). Two posts alike in two towns: neither's.
    """
    out: dict[tuple[str, str], str] = {}
    for body in CL_LD.findall(page_html):
        try:
            rows = json.loads(body).get("itemListElement") or []
        except (ValueError, AttributeError):
            continue
        for row in rows if isinstance(rows, list) else []:
            try:
                item, offer = row["item"], row["item"]["offers"]
                at = offer["availableAtOrFrom"]["address"]
                town, region = _unhtml(str(at.get("addressLocality") or "")), str(at.get("addressRegion") or "").strip().upper()
                key = (_unhtml(str(item["name"])), re.sub(r"\D", "", str(offer.get("price") or "").split(".")[0]))
            except (KeyError, TypeError, AttributeError):
                continue
            if re.fullmatch(r"[^\W\d_][\w .'’-]{1,40}", town) and re.fullmatch(r"[A-Z]{2,3}", region):
                place = f"{town}, {region}"
                out[key] = place if out.get(key, place) == place else ""
    return out


def cl_cards(page_html: str) -> list[dict]:
    """The results on a Craigslist search page's plain HTML, as the reader's cards ({u, t}): title, price, place. A post
    with no price is one too (its own page may say it)."""
    out, seen = ClCards(), set()
    out.boxes = page_html.count('<li class="cl-static-search-result"')
    places = cl_places(page_html)
    for href, inner in CL_CARD.findall(page_html):
        u = href.split("?")[0].split("#")[0]
        if u in seen:
            out.twice += 1
        if not re.match(r"^https://(?:[a-z0-9-]+\.)?craigslist\.org/", u) or u in seen:
            continue
        parts = {k: _unhtml(v) for k, v in CL_PART.findall(inner)}
        if not parts.get("title"):
            continue
        seen.add(u)
        # The town Craigslist knows comes before the seller's own words for it.
        # (a page without most of them is told: `without_town`)
        place, said = places.get((parts["title"], re.sub(r"\D", "", parts.get("price", ""))), ""), parts.get("location", "")
        out.towns += bool(place)
        out.append({"u": u, "t": "\n".join(x for x in (parts["title"], parts.get("price", ""), place, said if said != place else "") if x)})
    return out


# A page with this many results may be cut short, and Craigslist doesn't say so (2027-01-02: 267 of 537 around Reno; every page
# under 200 held the same posts as its two halves).
CL_FULL = 200
CL_PARTS = 24  # the most pages one search is read in


def cl_whole(url: str, read=None, rest=None) -> tuple[list[dict], bool]:
    """
    A Craigslist search read whole: a page that may be cut short is asked for again in two halves by model year, and each half
    the same way. `boxes` on the answer is what its fullest unsplit page showed, so a caller still sees one that stays too full.
    A refusal in between keeps what was read and is on the answer as `refused`: nothing more is asked.
    """
    read, rest = read or cl_read, rest or (lambda: time.sleep(random.uniform(1.5, 3.0)))
    items, there = read(url)
    size = lambda x: getattr(x, "boxes", None) or len(x)  # noqa: E731
    p = urllib.parse.urlsplit(url)
    q = dict(urllib.parse.parse_qsl(p.query))
    years = [int(q[k]) for k in ("min_auto_year", "max_auto_year") if str(q.get(k, "")).isdigit()]
    if not there or size(items) < CL_FULL or len(years) < 2 or years[0] >= years[1]:
        return items, there
    out, seen, fullest, pages = ClCards(items), {c["u"] for c in items}, 0, 1
    out.twice, out.refused = getattr(items, "twice", 0), None
    halves = lambda a, b: [(a, (a + b) // 2), ((a + b) // 2 + 1, b)]  # noqa: E731
    line = halves(*years)
    while line:
        a, b = line.pop(0)
        if pages >= CL_PARTS:
            fullest = max(fullest, CL_FULL)
            break
        rest()
        try:
            part, ok = read(urllib.parse.urlunsplit(p._replace(query=urllib.parse.urlencode({**q, "min_auto_year": a, "max_auto_year": b}))))
        except ClLimited as e:
            out.refused, fullest = e, max(fullest, CL_FULL)
            break
        except Exception as e:
            print(f"  Craigslist {a}-{b}: couldn't be read ({type(e).__name__})")
            fullest = max(fullest, CL_FULL)
            continue
        pages += 1
        for c in part if ok else []:
            if c["u"] not in seen:
                seen.add(c["u"])
                out.append(c)
        if ok and size(part) >= CL_FULL and a < b:
            line += halves(a, b)
        else:
            fullest = max(fullest, size(part) if ok else CL_FULL)
    out.boxes = fullest
    print(f"  Craigslist showed {len(items)} and had more: {len(out)} in {pages} pages by year.")
    return out, there


def cl_static(url: str) -> list[dict]:
    return cl_read(url)[0]


def cl_read(url: str) -> tuple[list[dict], bool]:
    """A Craigslist search page's cards, and whether it really is that area's results (an area with no such car has none)."""
    t, status, why = time.monotonic(), 200, ""
    try:
        return _cl_read(url)
    except ClLimited as e:
        status, why = 403, str(e)
        raise
    except Exception as e:
        status, why = getattr(e, "code", None), type(e).__name__  # a 404 is a wrong address, not a slow page
        raise
    finally:
        LIVE.visit(url, url, status, round((time.monotonic() - t) * 1000), "read", why if status is None else "")


def _cl_read(url: str) -> tuple[list[dict], bool]:
    if not url.startswith("https://www.craigslist.org/search/area/"):
        raise ValueError("not a Craigslist search page")
    req = urllib.request.Request(url, headers={"User-Agent": BROWSER_UA, "Accept": "text/html", "Accept-Language": "en-US,en;q=0.9"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            body = r.read(6_000_000).decode("utf-8", "replace")
            # A circle's page (profile_jobs.WIDE) is answered at the city's own address, and has to say how far it reaches: one
            # that lost its miles is only that city's.
            there = f"radius={pj.WIDE_MILES}" in r.geturl() if "search_distance=" in url else "/search/area/" in r.geturl()
    except urllib.error.HTTPError as e:
        if e.code in (403, 429):
            raise ClLimited(f"HTTP {e.code}", (e.headers or {}).get("Retry-After")) from e
        raise
    if "This IP has been automatically blocked" in body:
        raise ClLimited("blocked")
    cards = cl_cards(body)
    if (n := cards.without_town()):
        LIVE.issue("no-towns", "craigslist", f"{n} of {len(cards)} cards")
    return cards, there and "cl-static-search-results" in body


# ---- Seeing the plain reads (Amogh 2026-12-15: "i am not able to see what it is viewing everything i should be able
# to see") ----------------------------------------------------------------------------------------------------------
# A page read without the browser left the shown window on a blank tab. Now the window shows what was read: the site,
# area and page, every listing on it (title, price, place) and which fit his search, first. Drawn from the text
# already read (nothing more is asked of Craigslist); every value is escaped, and links open in a new tab.
def cl_view_html(head: str, sub: str, step: str, url: str, items: list[dict], named: list[dict], kept: list[str]) -> str:
    import html as _h
    e = lambda x: _h.escape(str(x), quote=True)  # noqa: E731
    fit = {u.rstrip("/") for u in kept}
    named_u = {c["u"] for c in named}

    def row(c: dict) -> str:
        lines = [x for x in c["t"].split("\n") if x]
        title, rest = (lines[0] if lines else c["u"]), lines[1:]
        tag = ('<span class="tag fit">Fits your search</span>' if c["u"].rstrip("/") in fit
               else '<span class="tag">Read</span>' if c["u"] in named_u else '<span class="tag off">Another car</span>')
        return (f'<li class="{"fit" if c["u"].rstrip("/") in fit else ""}">{tag}<a href="{e(c["u"])}" target="_blank" rel="noopener noreferrer">{e(title)}</a>'
                f'<span class="meta">{e(" · ".join(rest))}</span></li>')

    order = sorted(items, key=lambda c: (c["u"].rstrip("/") not in fit, c["u"] not in named_u))
    n_fit = sum(1 for c in items if c["u"].rstrip("/") in fit)
    return f"""<!doctype html><html><head><meta charset="utf-8"><title>{e(head)}</title><style>
body{{margin:0;font:15px/1.45 system-ui,Segoe UI,sans-serif;background:#f6f4ee;color:#1d2228}}
header{{position:sticky;top:0;background:#1f4e8c;color:#fff;padding:14px 18px}}
h1{{margin:0;font-size:18px}} header p{{margin:4px 0 0;opacity:.9}}
.sum{{padding:10px 18px;border-bottom:1px solid #ddd8cc;background:#fff}}
.sum a{{color:#1f4e8c}} ul{{list-style:none;margin:0;padding:0 18px 24px}}
li{{padding:9px 0;border-bottom:1px solid #e3dfd4;display:flex;flex-wrap:wrap;gap:4px 10px;align-items:baseline}}
li a{{color:#1d2228;font-weight:600;text-decoration:none;overflow-wrap:anywhere}} li a:hover{{text-decoration:underline}}
li.fit{{background:#e8f3ea;margin:0 -18px;padding:9px 18px}}
.meta{{color:#5d6470;font-size:14px}} .tag{{font-size:12px;font-weight:600;padding:1px 7px;border-radius:4px;background:#e6e2d8}}
.tag.fit{{background:#2e7d4f;color:#fff}} .tag.off{{background:transparent;color:#8a8f98;border:1px solid #d8d3c7}}
</style></head><body>
<header><h1>{e(head)}</h1><p>{e(sub)} &nbsp; {e(step)}</p></header>
<div class="sum">Read straight from Craigslist (faster, and it doesn't use the browser): <b>{len(items)}</b> listings on this page,
<b>{len(named)}</b> name the car, <b>{n_fit}</b> fit your search. <a href="{e(url)}" target="_blank" rel="noopener noreferrer">Open this page on Craigslist</a></div>
<ul>{"".join(row(c) for c in order) or "<li>No listings on this page.</li>"}</ul></body></html>"""


def show_read(win, head: str, sub: str, step: str, url: str, items: list[dict], named: list[dict], kept: list[str]) -> None:
    """Shows a page read without the browser in the shown window (never stops the run)."""
    try:
        page = win.alive()
        page.set_content(cl_view_html(head, sub, step, url, items, named, kept), wait_until="domcontentloaded", timeout=5000)
        win.fit(force=True)
    except Exception as ex:
        print("Couldn't show the page read:", str(ex)[:80])


# ---- When a site checks for a robot (2026-12-13) -----------------------------------------------------------------
# Autotrader and TrueCar showed their bot checks on some pages of the Dec 13 run, and the run then skipped the site
# for every search. Now: wait for the check to let the browser in (many clear by themselves within seconds; a shown
# run waits longer, so whoever is at the PC can do a "Press & Hold"); still blocked, the site's pages are tried once
# more at the end of the run, after its home page; still blocked, the run card says so and how to unblock it once:
# --unblock opens the sites in the collector's own browser to pass their check by hand (its cookies are kept).
SITE_HOME = {"autotempest": "https://www.autotempest.com/", "autotrader": "https://www.autotrader.com/", "carvana": "https://www.carvana.com/",
             "truecar": "https://www.truecar.com/", "offerup": "https://offerup.com/", "carmax": "https://www.carmax.com/", "facebook": "https://www.facebook.com/marketplace/",
             "autolist": "https://www.autolist.com/"}
SITE_NAME = {"autotempest": "AutoTempest", "autotrader": "Autotrader", "carvana": "Carvana", "truecar": "TrueCar", "offerup": "OfferUp", "carmax": "CarMax", "facebook": "Facebook", "craigslist": "Craigslist",
             "autolist": "Autolist"}
# A check that refuses the collector's browser even after a person's Press & Hold (TrueCar, Dec 15: "Please try
# again") lets his everyday Chrome in, and Lens there adds the cars that fit to Auto search (/api/lens op "rate").
# Facebook logged out in the collector's browser still shows a search page, but only its first 24 listings, with a
# log-in box where more would load (Dec 15: every Facebook page of every run read 24, and scrolling loaded none).
# Logged out is on purpose (Amogh, 2026-12-16: "I will not login into facebook as my facebook account may get banned"):
# said as how Facebook is read, never as something to fix.
FB_LOGGED_OUT = ("Facebook is read without logging in (so no Facebook account is at risk): each Facebook page shows its"
                 " first 24 listings.")
# The run card's words for each such page (lib/searches/collector-run keeps 120 characters; LastRunCard says the rest).
FB_LOGGED_OUT_PAGE = "Facebook logged out: only its first 24 listings"


# ---- TrueCar's pace (2026-12-22) ----------------------------------------------------------------------------------
# TrueCar's "Press & Hold" isn't on every page: in the 29 runs of Dec 13-22 the first TrueCar page was never refused,
# a later one was read in 5 of 6 tries with 11 to 22 other pages between, and in none of 27 with fewer between. Since
# Dec 19 its refused pages were the stalest, so they came one after another at the start of the run: the second was
# refused, then every one after it. Now a run reads at most TRUECAR_PAGES of them, spread through the run at least
# TRUECAR_GAP of the browser's pages apart, and they're the searches' own (the market sampler's TrueCar pages are left
# out: they took most of its 10 pages a run and were refused). Nothing is done to the check itself. AutoTempest's
# pages carry more of TrueCar's cars (its "Other" results, after "More Other Results": Dec 22, 9 nationwide on a
# Camry Hybrid page, 1 of them also on TrueCar's own page, then read within about 40 miles; site_url now reads it nationwide).
TRUECAR_PAGES = int(os.environ.get("VV_TRUECAR_PAGES", "3"))
TRUECAR_GAP = 12


# A second try in the same run got in 0 times of 207 (every run to 2027-01-02); Autotrader's did 29 times of 33.
NO_SECOND_TRY = {"truecar"}


def truecar_most(state: dict) -> int:
    """How many TrueCar pages a run may ask for: one in the run after a refusal, then one more after each run it let all of them through."""
    n = state.get("truecar_most")
    return min(TRUECAR_PAGES, max(1, n)) if isinstance(n, int) and not isinstance(n, bool) else TRUECAR_PAGES


def truecar_went(state: dict, refused: bool, read: int) -> None:
    if refused:
        state["truecar_most"] = 1
    elif read:
        state["truecar_most"] = min(TRUECAR_PAGES, truecar_most(state) + 1)


def spread_truecar(todo: list[tuple], most: int = TRUECAR_PAGES, gap: int = TRUECAR_GAP) -> list[tuple]:
    """The run's pages with TrueCar's spread out: its first `most` pages (in the order given), each `gap` or more of
    the browser's pages after the one before (Craigslist's plain page reads don't count); the others wait for a later
    run. Every other page keeps its order."""
    tc = [x for x in todo if x[1] == "web" and site_of(x[1], x[2]) == "truecar"]
    rest = [x for x in todo if not (x[1] == "web" and site_of(x[1], x[2]) == "truecar")]
    browser = [i for i, x in enumerate(rest) if x[1] != "cl"] + [len(rest)]
    mine = tc[:max(0, most)]
    if not mine:
        return rest
    step = max(gap, (len(browser) - 1) // len(mine))
    before: dict[int, tuple] = {}
    for j, x in enumerate(mine):
        if j * step < len(browser):
            before[browser[j * step]] = x
    out: list[tuple] = []
    for i, x in enumerate(rest + [None]):
        if i in before:
            out.append(before[i])
        if x is not None:
            out.append(x)
    return out


def run_order(his: list[tuple], nation: list[tuple], market: list[tuple], most: int = TRUECAR_PAGES) -> list[tuple]:
    """One run's pages: his own searches (Camry, Accord) to their last page, the nationwide search straight after them,
    then the market sampler, which only feeds the price model (Amogh, 2027-01-01: "so everything stays together"). None of
    his pages waits behind a nationwide one. TrueCar's stay `TRUECAR_GAP` browser pages apart across all of it, and the
    nationwide search adds one at most."""
    first = spread_truecar(his, most)
    is_tc = lambda x: x[1] == "web" and site_of(x[1], x[2]) == "truecar"  # noqa: E731
    seen = [x for x in first if x[1] != "cl"]
    since = next((n for n, x in enumerate(reversed(seen)) if is_tc(x)), TRUECAR_GAP)
    rest = [x for x in nation if not is_tc(x)] + market
    mine = [x for x in nation if is_tc(x)][:1]
    if mine:
        wait, at = max(0, TRUECAR_GAP - since), 0
        while wait and at < len(rest):
            wait -= rest[at][1] != "cl"
            at += 1
        if not wait:
            rest.insert(at, mine[0])
    return first + rest


def lens_chrome() -> tuple[str, str] | None:
    """Chrome and the profile in it where Lens is loaded (chrome://extensions, Load unpacked: extension/dist), or None.
    The refused pages open there, so Lens can add their cars (the default browser can be another one: Edge on this PC,
    Dec 22, with Lens in no browser at all, so the pages it opened added nothing)."""
    local = Path(os.environ.get("LOCALAPPDATA", ""))
    exe = next((str(p) for p in [Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "Google/Chrome/Application/chrome.exe",
                                  Path(os.environ.get("ProgramFiles(x86)", r"C:\Program Files (x86)")) / "Google/Chrome/Application/chrome.exe",
                                  local / "Google/Chrome/Application/chrome.exe"] if p.is_file()), None)
    data = local / "Google" / "Chrome" / "User Data"
    if not exe or not data.is_dir():
        return None
    for prof in sorted(p for p in data.iterdir() if p.is_dir()):
        for name in ("Secure Preferences", "Preferences"):
            try:
                ext = json.loads((prof / name).read_text(encoding="utf-8", errors="ignore")).get("extensions", {}).get("settings", {})
            except Exception:
                continue
            for e in ext.values() if isinstance(ext, dict) else []:
                where = e.get("path") if isinstance(e, dict) else None
                if not isinstance(where, str) or not Path(where).is_absolute():
                    continue
                try:
                    if "VinVerdict Lens" in (Path(where) / "manifest.json").read_text(encoding="utf-8", errors="ignore"):
                        return exe, prof.name
                except OSError:
                    continue
    return None


# Facebook cuts a listing's description at "See more" (a span Playwright can't click: "not visible"). The "See more"
# after "Seller's description" is clicked from the page's own script, so the whole description is read (Dec 15: a
# $9,950 2017 Camry Hybrid XLE said "Prior salvage title" behind it, and the run never saw it).
# TrueCar's listing page (Best so far fix, 2026-12-24): the car's own history summary (AutoCheck: accidents, owners, use)
# sits in a "History" section that loads late, after a "Recommended for you" row whose cards carry their own "No
# accidents" and "Clean title" badges. The run of Dec 23 read the page with no history in it, and the car (VIN
# 4T1BD1FK2EU110362, 4 accidents reported) was stored as if nothing were known: it led Best so far. The History tab is
# brought into view, and its section's text goes first in what is sent, so it is read as this car's and never cut off.
TC_HISTORY_TAB = r"""() => {
  const tab = [...document.querySelectorAll('a,button,[role=tab]')].find(e => /^history$/i.test((e.innerText || '').trim()));
  if (tab) tab.scrollIntoView({ block: 'center' });
  return !!tab;
}"""
# Raw strings: in a plain one Python turns the \b of a regular expression into a backspace character, and the reader
# matched no page at all until Dec 24 (found by running the collector end to end; tools/test_history_section.py).
TC_HISTORY_TEXT = r"""() => {
  const heads = [...document.querySelectorAll('h2,h3,h4')].filter(e => /^(vehicle )?history\b/i.test((e.innerText || '').trim()));
  for (const h of heads) {
    const s = h.closest('section') || h.parentElement;
    const t = ((s && s.innerText) || '').trim();
    if (t.length > 20 && t.length < 3000) return t;
  }
  return '';
}"""


HISTORY_START = "Vehicle history (this car):"
HISTORY_END = "End of vehicle history (this car)."


def with_history(history: str, body: str, cap: int = 6000) -> str:
    """The page text to send: this car's history section first, between two marker lines VinVerdict reads it by (and
    leaves out when it reads the car's year, price and miles), then the page, within `cap`."""
    h = (history or "").strip()[:2500]
    head = f"{HISTORY_START}\n{h}\n{HISTORY_END}\n" if h else ""
    return (head + body)[:cap]


def read_history(page, wait, url: str) -> str:
    """This car's own history section, on a site whose listing page has one (TrueCar): scrolled to so it loads, then
    read. Empty when the page shows none or it can't be read: never taken as a clean history."""
    if "truecar.com" not in url:
        return ""
    try:
        if page.evaluate(TC_HISTORY_TAB):
            wait(2500)
        return page.evaluate(TC_HISTORY_TEXT) or ""
    except Exception:
        return ""


FB_SEE_MORE = """() => {
  const all = [...document.querySelectorAll('span, div')];
  const head = all.find((e) => e.textContent.trim() === "Seller's description" && e.children.length <= 1);
  const more = all.filter((e) => e.textContent.trim() === 'See more' && e.children.length <= 1);
  const m = head ? more.find((e) => head.compareDocumentPosition(e) & Node.DOCUMENT_POSITION_FOLLOWING) : null;
  if (!m) return false;
  (m.closest('[role=button]') || m).click();
  return true;
}"""


def expand_fb(page, wait) -> bool:
    """Opens a Facebook listing's whole description; True when there was a "See more" to open."""
    try:
        opened = bool(page.evaluate(FB_SEE_MORE))
    except Exception:
        return False
    if opened:
        wait(1000)
    return opened


def fb_logged_in(cookies: list[dict]) -> bool:
    """Whether the browser is logged in to Facebook: its session cookie (c_user, the account's number) is set."""
    return any(c.get("name") == "c_user" and c.get("value") for c in cookies or [])


UNBLOCK_HINT = ("Open the page in your everyday Chrome with Lens: the cars that fit go into Auto search. Or on the PC: the tray's"
                " Unblock sites (or auto_collect.py --unblock), then pass its check once.")


def wait_wall(page, win, status, site: str, shown: bool) -> bool:
    """True once the bot check lets the browser in (it's polled, nothing is clicked)."""
    name = SITE_NAME.get(site, site)
    try:
        text = page.evaluate("() => document.title + '\\n' + (document.body ? document.body.innerText.slice(0, 1500) : '')")
    except Exception:
        text = ""
    if wall_kind(text) == "block":
        status.say(f"{name} refused this browser", "Its block page has nothing to press: tried again at the end of the run, then opened in your own Chrome for Lens", None)
        win.wait(6000)
        return not bot_wall(page)
    status.say(f"{name} is checking for a robot", "Waiting for it to let the browser in" + (" (if it shows Press & Hold, you can do it in this window)" if shown else ""), None)
    end = time.time() + (45 if shown else 20)
    while time.time() < end:
        win.wait(2500)
        if not bot_wall(page):
            return True
    return False


# "More results", "Load more", AutoTempest's "More Other Results" (never "Read More" on a card's description).
MORE_BUTTON = re.compile(r"^\s*(?:(?:show |view |see |load )?more(?: [\w.]+)? results|load more|show more)\s*$", re.I)


def load_all(page, win, kind: str) -> None:
    """Scrolls (and presses a "More results" button) until no more listings load: every card on the page, not the
    first screenfuls (Facebook's pages read 24 cards, AutoTempest's stopped at 80 on Dec 13)."""
    count = "() => document.querySelectorAll('a[href]').length"
    rounds = 30 if kind == "fb" else 25
    last, still = -1, 0
    for _ in range(rounds):
        page.mouse.wheel(0, 2200)
        win.wait(900 if kind == "fb" else 700)
        try:
            more = page.get_by_text(MORE_BUTTON)
            for k in range(min(more.count(), 4)):
                if more.nth(k).is_visible():
                    tv.press(page, more.nth(k).element_handle())
                    win.wait(1800)
        except Exception:
            pass
        try:
            n = page.evaluate(count)
        except Exception:
            break
        still = still + 1 if n == last else 0
        if still >= 3:
            break
        last = n


def pause() -> None:
    time.sleep(random.uniform(5, 11))


# ---- Watching a run (Amogh 2026-12-12: "make the run more interactive for me to see what is searching") ----------
# A scheduled run (--ask) first asks with a pop-up: start now, snooze, or skip (he may be on a call and need the PC's
# memory), starting by itself after ASK_SECONDS. Then the search browser shows in the screen's bottom-right corner
# (a third of its width, pages still laid out desktop-wide), with a status strip above it saying what it's searching.

ASK_SECONDS = 180
SNOOZE_TASK = TASK + " (snoozed)"
ASKED = HOME / "runs" / "asked.log"
_CLOCK = re.compile(r"^(\d{1,2})(?::(\d{2}))?\s*([ap])\.?\s*m?\.?$|^(\d{1,2}):(\d{2})$", re.I)
_SPAN = re.compile(r"^(?:(\d+(?:\.\d+)?)\s*h(?:ours?|rs?)?)?\s*(?:(\d+)\s*m(?:in(?:ute)?s?)?)?$|^(\d+)$", re.I)


def snooze_minutes(text: str, now: float | None = None) -> int | None:
    """
    How long a typed snooze is, in minutes: a length ("45 min", "2 h", "1.5 hours", "1h 30m", "90" = minutes) or a
    clock time ("4:30 PM", "4pm", "16:30", the next time it comes round). None when it isn't one, or is under a minute
    or over a day.
    """
    t = re.sub(r"\s+", " ", (text or "").strip().lower())
    if not t:
        return None
    c = _CLOCK.match(t)
    if c:
        if c.group(4) is not None:  # "16:30", or "4:30" with no AM/PM: whichever 4:30 comes first
            h, m = int(c.group(4)), int(c.group(5))
            if h > 23 or m > 59:
                return None
            hours = [h, h + 12] if 1 <= h <= 11 else [h]
        else:  # "4pm", "4:30 PM", "9 a.m."
            h, m = int(c.group(1)), int(c.group(2) or 0)
            if not 1 <= h <= 12 or m > 59:
                return None
            hours = [h % 12 + (12 if c.group(3) == "p" else 0)]
        lt = time.localtime(time.time() if now is None else now)
        here = lt.tm_hour * 60 + lt.tm_min
        mins = min(((x * 60 + m) - here) % 1440 for x in hours) or 1440
    else:
        s = _SPAN.match(t)
        if not s or not any(s.groups()):
            return None
        mins = int(s.group(3)) if s.group(3) else round(float(s.group(1) or 0) * 60) + int(s.group(2) or 0)
    return mins if 1 <= mins <= 1440 else None


def has_playwright() -> bool:
    from importlib.util import find_spec
    return "playwright" in sys.modules or find_spec("playwright") is not None


def own_python() -> Path | None:
    """The project's own Python (.venv), when it's there and has Playwright."""
    v = Path(__file__).resolve().parent.parent / ".venv"
    p = v / "Scripts" / "python.exe"
    return p if p.exists() and (v / "Lib" / "site-packages" / "playwright").is_dir() else None


NO_PLAYWRIGHT = "This Python has no Playwright, which opens the pages. Run: python -m pip install playwright, then python -m playwright install chromium"


def windowless_python() -> str:
    """
    The Python a scheduled run uses: pythonw.exe, which opens no console window. With python.exe each run also opened
    a black window of log text next to the pop-up and the corner browser, and closing it killed the run mid-search.
    The pop-up, the strip and the report show the run; its log is still kept (last-run.log, runs\\).
    Never a Python without Playwright when the project's own has it: `python ... --schedule` in a plain terminal put the
    tasks on Windows' Python, and the 7 AM run of 2026-12-31 stopped before its first page.
    """
    p = Path(sys.executable) if has_playwright() else own_python() or Path(sys.executable)
    w = p.with_name("pythonw.exe")
    return str(w if p.name.lower() == "python.exe" and w.exists() else p)


TRAIN_DAYS = 7


def train_weekly(state: dict, now: float | None = None, start=None) -> str | None:
    """
    The price model (plan step 5): once a week, at the end of a run, tools/train_price.py trains it again from the
    market table, in the background (the run never waits; it takes under a minute) with no window. Its output goes to
    train.log; it keeps a new model only when it beats the current one on cars neither saw.
    """
    now = time.time() if now is None else now
    if now - float(state.get("trained", 0)) < TRAIN_DAYS * 86_400:
        return None
    state["trained"] = now
    if start is None:
        def start():
            HOME.mkdir(parents=True, exist_ok=True)
            log = open(HOME / "train.log", "w", encoding="utf-8")
            flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) | getattr(subprocess, "DETACHED_PROCESS", 0)
            subprocess.Popen([windowless_python(), "-I", str(Path(__file__).with_name("train_price.py"))], stdout=log, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, creationflags=flags, close_fds=True)
    try:
        start()
    except OSError as e:
        return f"Price model: couldn't start the weekly training ({str(e)[:80]})."
    return f"Price model: training again in the background (weekly; see {on_disk(HOME / 'train.log')})."


def _ps(cmd: str) -> subprocess.CompletedProcess:
    return subprocess.run(["powershell", "-NoProfile", "-Command", cmd], capture_output=True, text=True, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))


def next_regular_run() -> float | None:
    """When the scheduled task runs next (seconds since 1970), or None."""
    r = _ps(f"$i = Get-ScheduledTask -TaskName '{TASK}' | Get-ScheduledTaskInfo; ([DateTimeOffset]$i.NextRunTime).ToUnixTimeSeconds()")
    try:
        return float(r.stdout.strip())
    except ValueError:
        return None


LOCK = HOME / "run.lock"


def running(pid: int) -> bool:
    """Whether process `pid` is still going (a lock left by a run the PC restarted under is cleared at once)."""
    if os.name != "nt":
        try:
            os.kill(pid, 0)
            return True
        except ProcessLookupError:
            return False
        except OSError:
            return True
    import ctypes
    k = ctypes.windll.kernel32
    h = k.OpenProcess(0x1000, False, pid)  # PROCESS_QUERY_LIMITED_INFORMATION
    if not h:
        return False
    code = ctypes.c_ulong()
    ok = k.GetExitCodeProcess(h, ctypes.byref(code))
    k.CloseHandle(h)
    return not ok or code.value == 259  # STILL_ACTIVE


RUN_DEAD = 12 * 3600  # no run lasts this long: a process with its number is some other program


def take_lock() -> bool:
    """
    One run at a time (two would fight over the browser profile). A lock is a stopped run's when its process is gone
    (the PC restarted mid-run: the next run would otherwise wait). A run that's still going keeps its lock however long it
    takes: pages are opened for `RUN_MOST`, and the last checks come after that. Only past `RUN_DEAD` is a process with that
    number taken for another program's.
    """
    try:
        HOME.mkdir(parents=True, exist_ok=True)
        if LOCK.exists():
            age = time.time() - LOCK.stat().st_mtime
            try:
                pid = int(LOCK.read_text().strip() or 0)
            except (OSError, ValueError):
                pid = 0
            # No number yet: a run that's writing it this second, unless the file is old.
            if age > RUN_DEAD or (pid and not running(pid)) or (not pid and age > 60):
                LOCK.unlink()
        fd = os.open(LOCK, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
        os.write(fd, str(os.getpid()).encode())
        os.close(fd)
        return True
    except FileExistsError:
        return False
    except OSError:
        return True  # can't tell: run as before


def drop_lock() -> None:
    try:
        if LOCK.exists() and LOCK.read_text().strip() == str(os.getpid()):
            LOCK.unlink()
    except OSError:
        pass


REMOTE = HOME / "remote.json"


def remote_ask(now: float | None = None) -> tuple[str, int] | None:
    """
    What the phone asked for this scheduled run, through the PC agent (agent/, which writes remote.json): ("skip", 0)
    for "Skip the next run", ("snooze", minutes) for "Snooze the next run" while its hold lasts, else None. A skip is
    used once: a catch-up run after it still runs.
    """
    r = load(REMOTE, None)
    if not isinstance(r, dict):
        return None
    now = time.time() if now is None else now
    skip, hold = r.get("skip_before"), r.get("hold_until")
    if isinstance(skip, (int, float)) and now < skip:
        r.pop("skip_before", None)
        try:
            save(REMOTE, r)
        except OSError:
            pass
        return ("skip", 0)
    if isinstance(hold, (int, float)) and now < hold - 30:
        return ("snooze", max(1, int((hold - now + 59) // 60)))
    return None


RUN_MARK = HOME / "run-going.json"  # the search going now: when it started and its process
STOPPED = HOME / "run-stopped.json"  # a search that never finished, until the owner has been told


def run_stopped(why: str | None = None) -> None:
    """Keeps a search that never finished for tell_stopped: this one (`why`), or an earlier one whose process is gone
    without having ended (a crash, the PC turned off). One that's still going is left alone."""
    m = load(RUN_MARK, None)
    if not isinstance(m, dict) or not isinstance(m.get("at"), (int, float)):
        return
    pid = m.get("pid")
    if why is None and isinstance(pid, int) and running(pid) and time.time() - m["at"] < RUN_DEAD:
        return
    try:
        save(RUN_MARK, {"at": m["at"], "why": why})
        os.replace(RUN_MARK, STOPPED)
    except OSError:
        pass


def run_began() -> None:
    run_stopped()  # what an earlier one left, told when this one ends
    try:
        save(RUN_MARK, {"at": time.time(), "pid": os.getpid()})
    except OSError:
        pass


def run_ended(why: str | None = None) -> None:
    """This search ended by itself (`why`: what stopped it short, None when it finished)."""
    if why:
        run_stopped(why)
    try:
        RUN_MARK.unlink(missing_ok=True)
    except OSError:
        pass


def tell_stopped(cfg: dict | None, now: float | None = None) -> bool:
    """
    Tells the owner, once, that a search never finished: on the PC and on the phone. Without it "no new cars" and "no
    search" look the same (the 7 AM run of 2026-12-31 failed and nothing said so). A phone that can't be reached is
    tried again at the next search or delivery, for a day. The 7 AM search and delivery start together: the one that
    takes the file tells.
    """
    now = time.time() if now is None else now
    mine = STOPPED.with_name(f"{STOPPED.name}.{os.getpid()}")
    try:
        os.replace(STOPPED, mine)
    except OSError:
        return False
    m = load(mine, None)
    try:
        mine.unlink(missing_ok=True)
    except OSError:
        pass
    if not isinstance(m, dict) or not isinstance(m.get("at"), (int, float)) or now - m["at"] > 24 * 3600:
        return False
    at = time.strftime("%I:%M %p", time.localtime(m["at"])).lstrip("0")
    day = "" if time.localtime(m["at"])[:3] == time.localtime(now)[:3] else "yesterday's "
    why = m.get("why") if isinstance(m.get("why"), str) else "it crashed, or the PC was turned off or restarted"
    said = f"{'The ' if not day else day.capitalize()}{at} car search didn't finish: {why}. New cars may have been missed. The next search runs at its usual time."
    print(said)
    if not m.get("shown"):
        notify(said)
    if cfg and cfg.get("phone") and not phone_send(cfg, {
        "title": "A car search didn't finish", "message": said, "tags": ["warning"],
        "click": str(cfg.get("base", "https://vinverdict.vercel.app")).rstrip("/") + "/searches#last-run",
        "priority": 2 if quiet_hours(time.localtime(now).tm_hour) else 3,
    }) and not STOPPED.exists():
        try:
            save(STOPPED, {**m, "shown": True})
        except OSError:
            pass
    return True


def note_asked(what: str) -> None:
    """One line per pop-up answer in runs\\asked.log, so a run that was snoozed or skipped is known at the audit."""
    try:
        ASKED.parent.mkdir(parents=True, exist_ok=True)
        with ASKED.open("a", encoding="utf-8") as f:
            f.write(f"{time.strftime('%Y-%m-%d %H:%M')} {what}\n")
    except OSError:
        pass


def snooze(minutes: int) -> str:
    """A one-time run `minutes` from now that asks again, unless it would land within an hour of the next regular run,
    which does the work instead (Amogh's choice). Returns what was done, in words."""
    at = time.time() + minutes * 60
    nxt = next_regular_run()
    if nxt is not None and at >= nxt - 3600:
        return f"No snoozed run: the regular run at {time.strftime('%I:%M %p', time.localtime(nxt)).lstrip('0')} is within an hour of it and does the search."
    py, me = windowless_python().replace("'", "''"), str(Path(__file__).resolve()).replace("'", "''")
    r = _ps(
        f"$a = New-ScheduledTaskAction -Execute '{py}' -Argument '\"{me}\" --ask'; "
        f"$t = New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes({minutes}); "
        "$s = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries; "
        f"Register-ScheduledTask -TaskName '{SNOOZE_TASK}' -Action $a -Trigger $t -Settings $s -Force | Out-Null"
    )
    if r.returncode != 0:
        return "Couldn't set the snoozed run (" + r.stderr.strip()[:100] + "); the next regular run does the search."
    return f"Snoozed: the search runs at {time.strftime('%I:%M %p', time.localtime(at)).lstrip('0')}."


# VinVerdict's own look (src/app/globals.css): solid black, road-sign blue, Bahnschrift (Windows' highway-sign face,
# the nearest to the site's Overpass). No sound: the pop-up must never interrupt a call.
UI = {"bg": "#000000", "surface": "#0e1114", "raised": "#171b1f", "fg": "#eef1ee", "muted": "#a2acb3", "line": "#23292e",
      "line2": "#3a434b", "accent": "#8fb3f5", "accent_hover": "#b3cbf8", "accent_fg": "#0b1730", "bad": "#ff8f80"}
FONT = "Bahnschrift"


def _dark_title(root) -> None:
    """Windows 11's dark title bar on a Tk window (ignored where it isn't offered)."""
    try:
        import ctypes
        hwnd = ctypes.windll.user32.GetParent(root.winfo_id())
        on = ctypes.c_int(1)
        ctypes.windll.dwmapi.DwmSetWindowAttribute(hwnd, 20, ctypes.byref(on), ctypes.sizeof(on))
    except Exception:
        pass


def _mark(tk):
    """The window's icon: a road-sign blue square with a black V, drawn pixel by pixel (no image file)."""
    img = tk.PhotoImage(width=32, height=32)
    img.put(UI["accent"], to=(0, 0, 32, 32))
    for y in range(8, 25):
        dx = (y - 8) * 7 // 16
        for x in (7 + dx, 8 + dx, 9 + dx, 22 - dx, 23 - dx, 24 - dx):
            img.put("#000000", (x, y))
    return img


def _button(tk, parent, text: str, command, primary: bool = False, **kw):
    """A flat button in VinVerdict's colours with hover and keyboard focus (Tab, then Enter or Space)."""
    bg, fg, hover = (UI["accent"], UI["accent_fg"], UI["accent_hover"]) if primary else (UI["raised"], UI["fg"], UI["line2"])
    b = tk.Button(parent, text=text, command=command, bg=bg, fg=fg, activebackground=hover, activeforeground=fg, relief="flat", bd=0,
                  cursor="hand2", font=(FONT, 11 if primary else 10, "bold" if primary else "normal"), highlightthickness=2,
                  highlightbackground=UI["surface"], highlightcolor=UI["accent"], padx=14, pady=8 if primary else 5, **kw)
    b.bind("<Enter>", lambda _e: b.config(bg=hover))
    b.bind("<Leave>", lambda _e: b.config(bg=bg))
    b.bind("<Return>", lambda _e: command())
    return b


def ask_first(searches: list[str] | None = None, seconds: int = ASK_SECONDS) -> tuple[str, int | None]:
    """
    The pop-up before a scheduled run: ("start", None), ("snooze", minutes), ("skip", None), or ("auto", None) when
    nobody answered: a ring drains over the countdown and the run starts when it's empty. Closing the pop-up is the
    same as not answering. No pop-up possible (no screen): start.
    """
    got = _ask_first(searches, seconds)
    # Free the pop-up's Tk here, on the thread that made it. Left as garbage, it was freed later by the status strip's
    # thread and the run crashed at its end ("Tcl_AsyncDelete: async handler deleted by the wrong thread", exit code 3):
    # each worked alone, a scheduled run uses both.
    import gc
    gc.collect()
    return got


def _ask_first(searches: list[str] | None, seconds: int) -> tuple[str, int | None]:
    try:
        import tkinter as tk
        root = tk.Tk()
    except Exception:
        return ("start", None)
    out: dict = {"choice": ("start", None)}
    root.title("VinVerdict")
    root.configure(bg=UI["surface"])
    root.attributes("-topmost", True)
    root.resizable(False, False)
    try:
        root._icon = _mark(tk)  # kept on the window, or Tk drops the image
        root.iconphoto(True, root._icon)
    except Exception:
        pass

    def done(choice: tuple[str, int | None]) -> None:
        out["choice"] = choice
        root.destroy()

    top = tk.Frame(root, bg=UI["surface"])
    top.pack(fill="x", padx=22, pady=(20, 14))
    ring = tk.Canvas(top, width=84, height=84, bg=UI["surface"], highlightthickness=0)
    ring.pack(side="left")
    ring.create_oval(6, 6, 78, 78, outline=UI["line"], width=5)
    arc = ring.create_arc(6, 6, 78, 78, start=90, extent=-359.9, style="arc", outline=UI["accent"], width=5)
    clock = ring.create_text(42, 38, text="3:00", fill=UI["fg"], font=(FONT, 15, "bold"))
    ring.create_text(42, 56, text="to start", fill=UI["muted"], font=(FONT, 8))
    words = tk.Frame(top, bg=UI["surface"])
    words.pack(side="left", padx=(16, 0), fill="x")
    tk.Label(words, text="Your car search is ready", bg=UI["surface"], fg=UI["fg"], font=(FONT, 15, "bold"), anchor="w").pack(anchor="w")
    names = [s for s in (searches or []) if s][:4]
    what = ("For " + ", ".join(names[:-1]) + (" and " if len(names) > 1 else "") + names[-1] + "." if names else "For your saved searches.")
    tk.Label(words, text=what, bg=UI["surface"], fg=UI["muted"], font=(FONT, 10), anchor="w", justify="left", wraplength=330).pack(anchor="w", pady=(4, 0))
    tk.Label(words, text="About 15-20 minutes, its browser in the bottom-right corner.", bg=UI["surface"], fg=UI["muted"], font=(FONT, 10), anchor="w", justify="left", wraplength=330).pack(anchor="w")

    tk.Frame(root, bg=UI["line"], height=1).pack(fill="x")
    body = tk.Frame(root, bg=UI["surface"])
    body.pack(fill="x", padx=22, pady=(16, 18))
    start = _button(tk, body, "Start now", lambda: done(("start", None)), primary=True)
    start.pack(fill="x")
    tk.Label(body, text="Not a good time? Snooze it", bg=UI["surface"], fg=UI["muted"], font=(FONT, 10), anchor="w").pack(anchor="w", pady=(16, 6))
    row = tk.Frame(body, bg=UI["surface"])
    row.pack(fill="x")
    _button(tk, row, "1 hour", lambda: done(("snooze", 60))).pack(side="left")
    _button(tk, row, "2 hours", lambda: done(("snooze", 120))).pack(side="left", padx=8)
    hint = "45 min, 3 h, 4:30 PM"
    typed = tk.Entry(row, width=17, bg=UI["raised"], fg=UI["muted"], insertbackground=UI["fg"], relief="flat", font=(FONT, 10),
                     highlightthickness=2, highlightbackground=UI["raised"], highlightcolor=UI["accent"])
    typed.insert(0, hint)
    typed.pack(side="left", ipady=6, padx=(0, 6))

    def focus_in(_e) -> None:
        if typed.get() == hint:
            typed.delete(0, "end")
            typed.config(fg=UI["fg"])

    def focus_out(_e) -> None:
        if not typed.get().strip():
            typed.delete(0, "end")
            typed.insert(0, hint)
            typed.config(fg=UI["muted"])

    err = tk.Label(body, text="", bg=UI["surface"], fg=UI["bad"], font=(FONT, 9), anchor="w")

    def custom(_e=None) -> None:
        m = snooze_minutes("" if typed.get() == hint else typed.get())
        if m is None:
            err.config(text="Type how long, like 45 min or 2 h, or a time, like 4:30 PM.")
            typed.focus_set()
            return
        done(("snooze", m))

    typed.bind("<FocusIn>", focus_in)
    typed.bind("<FocusOut>", focus_out)
    typed.bind("<Return>", custom)
    _button(tk, row, "Snooze", custom).pack(side="left")
    err.pack(anchor="w", pady=(6, 0))
    skip = tk.Label(body, text="Skip this run", bg=UI["surface"], fg=UI["muted"], font=(FONT, 10, "underline"), cursor="hand2", takefocus=1)
    skip.pack(anchor="w", pady=(10, 0))
    skip.bind("<Button-1>", lambda _e: done(("skip", None)))
    skip.bind("<Return>", lambda _e: done(("skip", None)))
    skip.bind("<Enter>", lambda _e: skip.config(fg=UI["fg"]))
    skip.bind("<Leave>", lambda _e: skip.config(fg=UI["muted"]))
    tk.Label(body, text="The next regular run comes at its usual time.", bg=UI["surface"], fg=UI["line2"], font=(FONT, 8), anchor="w").pack(anchor="w")

    ends = time.monotonic() + seconds

    def tick() -> None:
        left = ends - time.monotonic()
        if left <= 0:
            done(("auto", None))
            return
        s = int(left + 0.999)
        ring.itemconfig(clock, text=f"{s // 60}:{s % 60:02d}")
        ring.itemconfig(arc, extent=-max(0.1, 359.9 * left / seconds))
        root.after(250, tick)

    # Closing the pop-up = not answering: it goes away and the run starts when the countdown ends.
    root.protocol("WM_DELETE_WINDOW", root.withdraw)
    root.bind("<Escape>", lambda _e: root.withdraw())
    root.update_idletasks()
    w, h = root.winfo_reqwidth(), root.winfo_reqheight()
    root.geometry(f"+{(root.winfo_screenwidth() - w) // 2}+{(root.winfo_screenheight() - h) // 3}")
    _dark_title(root)
    tick()
    root.after(50, start.focus_set)
    root.mainloop()
    return out["choice"]



def work_area() -> tuple[int, int, int, int]:
    """The screen's work area (left, top, right, bottom) in real pixels, without the taskbar; 1920x1080 if unknown."""
    try:
        import ctypes
        from ctypes import wintypes
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except Exception:
            pass
        r = wintypes.RECT()
        if ctypes.windll.user32.SystemParametersInfoW(0x30, 0, ctypes.byref(r), 0):
            return (r.left, r.top, r.right, r.bottom)
    except Exception:
        pass
    return (0, 0, 1920, 1080)


# Pages are laid out PAGE_W CSS px wide (about the 1280 x 900 viewport the runs always used: the sites show their
# desktop pages, which the reader expects) and drawn at whatever scale fits the window, however the owner sizes it.
# STRIP_H: the status strip that sits on the window's top edge. PLACE: where he left the window.
PAGE_W, PAGE_H, STRIP_H = 1304, 1000, 46
PLACE = HOME / "window.json"


def dpi_scale() -> float:
    """Real pixels per Chromium unit (1.25 at Windows' 125% scaling)."""
    try:
        import ctypes
        return ctypes.windll.user32.GetDpiForSystem() / 96
    except Exception:
        return 1.0


def corner() -> tuple[dict, tuple[int, int, int, int]]:
    """
    Where the shown browser opens, in Chromium's units: where the owner left it at the end of the last run, if it's
    still on this screen (Amogh 2026-12-12: move it anywhere, snap it to a side, make it bigger or smaller), else the
    bottom-right corner, a third of the screen wide. Also the status strip's first place, in real pixels.
    """
    area = work_area()
    left, top, right, bottom = area
    k = dpi_scale()
    saved = load(PLACE, None)
    nums = isinstance(saved, dict) and all(isinstance(saved.get(x), (int, float)) for x in ("left", "top", "width", "height"))
    if nums and saved["width"] >= 300 and saved["height"] >= 200 and on_screen((saved["left"] * k, saved["top"] * k, (saved["left"] + saved["width"]) * k, (saved["top"] + saved["height"]) * k), area):
        b = {x: round(saved[x]) for x in ("left", "top", "width", "height")}
    else:
        w = (right - left) / 3
        h = w * PAGE_H / PAGE_W + 95 * k  # the page, and the browser's own tab and address bars
        b = {"left": round((right - w) / k), "top": round((bottom - h) / k), "width": round(w / k), "height": round(h / k)}
    if isinstance(saved, dict) and saved.get("maximized"):
        b["maximized"] = True
    px = (b["left"] * k, b["top"] * k, (b["left"] + b["width"]) * k, (b["top"] + b["height"]) * k)
    return b, strip_for(tuple(round(v) for v in px), area)


def on_screen(r: tuple, area: tuple) -> bool:
    """A window (left, top, right, bottom) that can still be grabbed: its title bar is on the screen, mostly."""
    left, top, right, bottom = area
    return r[1] >= top - 8 and r[1] <= bottom - 60 and r[2] >= left + 150 and r[0] <= right - 150


def strip_for(r: tuple, area: tuple) -> tuple[int, int, int, int]:
    """
    The strip's place (x, y, width, height) for a browser at r (left, top, right, bottom, real px): on its top edge,
    else under it when the top is at the screen's top, else inside its bottom (a maximized window).
    """
    left, top, right, bottom = area
    w = max(360, r[2] - r[0])
    x = min(max(left, r[0]), right - w)
    y = r[1] - STRIP_H if r[1] - STRIP_H >= top else r[3] if r[3] + STRIP_H <= bottom else r[3] - STRIP_H - 8
    return (round(x), round(y), round(w), STRIP_H)


def frame_of(hwnd: int) -> tuple[int, int, int, int] | None:
    """A window's visible edges in real px (without Windows 11's invisible resize border); None if it's gone."""
    try:
        import ctypes
        from ctypes import wintypes
        u = ctypes.windll.user32
        if not u.IsWindow(hwnd):
            return None
        r = wintypes.RECT()
        if ctypes.windll.dwmapi.DwmGetWindowAttribute(wintypes.HWND(hwnd), 9, ctypes.byref(r), ctypes.sizeof(r)) != 0:  # extended frame bounds
            u.GetWindowRect(hwnd, ctypes.byref(r))
        return (r.left, r.top, r.right, r.bottom)
    except Exception:
        return None


def browser_hwnd(near: tuple[float, float, float, float]) -> int | None:
    """The run's browser window: Playwright's Chromium (never the owner's own Chrome), the one nearest to `near`."""
    try:
        import ctypes
        from ctypes import wintypes
        u, k32 = ctypes.windll.user32, ctypes.windll.kernel32
        found: list[tuple[float, int]] = []

        @ctypes.WINFUNCTYPE(ctypes.c_bool, wintypes.HWND, wintypes.LPARAM)
        def each(h, _l):
            cls = ctypes.create_unicode_buffer(64)
            u.GetClassNameW(h, cls, 64)
            if cls.value != "Chrome_WidgetWin_1" or not u.IsWindowVisible(h):
                return True
            pid = wintypes.DWORD()
            u.GetWindowThreadProcessId(h, ctypes.byref(pid))
            ph = k32.OpenProcess(0x1000, False, pid.value)
            if not ph:
                return True
            name = ctypes.create_unicode_buffer(1024)
            size = wintypes.DWORD(1024)
            k32.QueryFullProcessImageNameW(ph, 0, name, ctypes.byref(size))
            k32.CloseHandle(ph)
            r = frame_of(h)
            if "ms-playwright" in name.value.lower() and r and r[2] - r[0] >= 200 and r[3] - r[1] >= 150:
                found.append((sum(abs(a - b) for a, b in zip(r, near)), h))
            return True

        u.EnumWindows(each, 0)
        return min(found)[1] if found else None
    except Exception:
        return None


class Status:
    """
    The strip above the search browser: what the run is searching now, how far it is (a line that fills), and at the
    end what it found, with a click to the report. Its own window (a thread with its own Tk), never text put into the
    listing sites' pages, so the sites see nothing added. Silent where it can't show.
    """

    def __init__(self, place: tuple[int, int, int, int] | None, link: str | None = None):
        import queue
        import threading
        self.q: "queue.Queue[tuple | None]" = queue.Queue()
        self.on, self.link, self.thread = place is not None, link, None
        if self.on:
            self.thread = threading.Thread(target=self._loop, args=(place,), daemon=True)
            self.thread.start()

    def _loop(self, place: tuple[int, int, int, int]) -> None:
        self._show(place)
        # Tk must be freed on the thread that made it: left to Python's exit, it crashed the run ("Tcl_AsyncDelete:
        # async handler deleted by the wrong thread", exit code 3). _show's window and callbacks are a cycle: free it here.
        import gc
        gc.collect()

    def _show(self, place: tuple[int, int, int, int]) -> None:
        try:
            import ctypes
            import tkinter as tk
            u = ctypes.windll.user32 if os.name == "nt" else None
            root = tk.Tk()
            root.overrideredirect(True)
            x, y, w, h = place
            root.geometry(f"{w}x{h}+{x}+{y}")
            c = tk.Canvas(root, width=w, height=h, bg=UI["bg"], highlightthickness=0, cursor="arrow")
            c.pack(fill="both", expand=True)
            c.create_rectangle(0, 0, 4, h, fill=UI["accent"], width=0)
            head = c.create_text(14, h // 2 - 8, text="VinVerdict: starting the search", anchor="w", fill=UI["fg"], font=(FONT, 10, "bold"))
            sub = c.create_text(14, h // 2 + 9, text="", anchor="w", fill=UI["muted"], font=(FONT, 9))
            track = c.create_rectangle(0, h - 3, w, h, fill=UI["line"], width=0)
            bar = c.create_rectangle(0, h - 3, 0, h, fill=UI["accent"], width=0)
            state = {"link": None, "frac": 0.0, "w": w, "at": place, "hwnd": None, "hidden": False}
            area = work_area()

            def click(_e) -> None:
                if state["link"]:
                    import webbrowser
                    webbrowser.open(state["link"])

            c.bind("<Button-1>", click)

            def draw_bar() -> None:
                c.coords(bar, 0, h - 3, round(state["w"] * max(0.0, min(1.0, state["frac"]))), h)

            def follow() -> None:
                # The strip stays on the browser's top edge wherever the owner drags, snaps or sizes it; it hides while
                # the browser is minimized, and comes forward with it when he clicks the browser.
                hw = state["hwnd"]
                if not hw or u is None:
                    return
                r = frame_of(hw)
                if r is None:  # the browser was closed: the strip stays where it is (Window.alive says so)
                    state["hwnd"] = None
                    return
                if u.IsIconic(hw):
                    if not state["hidden"]:
                        root.withdraw()
                        state["hidden"] = True
                    return
                if state["hidden"]:
                    root.deiconify()
                    state["hidden"] = False
                at = strip_for(r, area)
                if at != state["at"]:
                    state["at"], state["w"] = at, at[2]
                    c.config(width=at[2])
                    c.coords(track, 0, h - 3, at[2], h)
                    draw_bar()
                    # Sized first, then placed: the other way round, Tk applied each move one step late (the strip
                    # stayed where the window had been when it was maximized).
                    root.update_idletasks()
                    root.geometry(f"{at[2]}x{at[3]}+{at[0]}+{at[1]}")
                    root.update_idletasks()
                # Just above the browser in the stack of windows: it comes forward with the browser, goes behind
                # another app with it, and is never hidden under it (inside a maximized window's bottom edge). Never
                # takes the keyboard.
                me = u.GetParent(root.winfo_id()) or root.winfo_id()
                prev = u.GetWindow(hw, 3)  # GW_HWNDPREV: the window just above the browser
                if prev != me:
                    if prev and u.GetWindowLongW(prev, -20) & 0x8:  # above it is an always-on-top window: go under those
                        prev = 0
                    u.SetWindowPos(me, prev or 0, 0, 0, 0, 0, 0x0001 | 0x0002 | 0x0010)  # no move, size, activate

            def poll() -> None:
                while not self.q.empty():
                    msg = self.q.get_nowait()
                    if msg is None:
                        root.destroy()
                        return
                    if msg[0] == "follow":
                        state["hwnd"] = msg[1]
                        continue
                    h1, h2, frac, link = msg
                    c.itemconfig(head, text=h1[:110])
                    c.itemconfig(sub, text=h2[:130])
                    if frac is not None:
                        state["frac"] = frac
                        draw_bar()
                    state["link"] = link
                    c.config(cursor="hand2" if link else "arrow")
                try:
                    follow()
                except Exception:
                    pass
                root.after(120, poll)

            poll()
            root.mainloop()
        except Exception:
            self.on = False

    def follow(self, hwnd: int) -> None:
        """Keep the strip on this browser window's top edge."""
        if self.on:
            self.q.put(("follow", hwnd))

    def say(self, head: str, sub: str = "", frac: float | None = None, link: str | None = None) -> None:
        LIVE.step(head, sub)
        if self.on:
            self.q.put((head, sub, frac, link))

    def close(self, after: float = 0) -> None:
        """Takes the strip away, after `after` seconds (the end of a run stays up a moment to be read); the program
        waits for it to go before it ends."""
        if not self.on or self.thread is None:
            return
        import threading

        def later() -> None:
            time.sleep(after)
            self.q.put(None)
            self.thread.join(5)

        threading.Thread(target=later).start() if after else later()



CITY = {"newyork": "New York", "nyc": "New York", "washingtondc": "Washington, DC", "stlouis": "St. Louis", "kansascity": "Kansas City",
        "sanantonio": "San Antonio", "saltlakecity": "Salt Lake City", "lasvegas": "Las Vegas", "losangeles": "Los Angeles", "la": "Los Angeles",
        "widecentral": "the middle of the US", "wideeast": "the whole East", "widesouth": "the whole South", "widewest": "the whole West", "widealaska": "all of Alaska", "widehawaii": "all of Hawaii",
        "sandiego": "San Diego", "sfbay": "the SF Bay Area", "sanfrancisco": "San Francisco"}
SITE_NAME = {"autotempest": "AutoTempest", "autotrader": "Autotrader", "carvana": "Carvana", "truecar": "TrueCar", "offerup": "OfferUp", "autolist": "Autolist"}


def watch_words(s: dict, kind: str, hub: str) -> tuple[str, str]:
    """What the status strip says for a page: where ("Craigslist in San Antonio") and for which search."""
    place, _, band = hub.partition(" ")
    city = CITY.get(place, place.title())
    where = (f"Facebook Marketplace around {city}" if kind == "fb" else f"Craigslist in {city}" if kind == "cl"
             else SITE_NAME.get(place, place.title()) + (", whole US" if place != "offerup" else ", near you"))
    if str(s.get("id", "")).startswith("market-"):
        return f"Price data: {where}", f"{s['name'].removeprefix('Market: ')} listings{' ' + band if band else ''}, for typical prices"
    return f"Searching {where}", s["name"]


SLOW_TRIES = 12


def retry_slow(e: Exception, already: int) -> bool:
    """
    Whether a page that failed gets a second try at the end of the run: only one that didn't load in time, and a
    dozen a run at most. A busy PC did that to 8 pages in a row on Dec 31 and they were left out until the next run.
    """
    return already < SLOW_TRIES and "Timeout" in str(e)


class Window:
    """The run's browser (its own profile). Shown ("corner" or "full") or off-screen ("hidden"); if the owner closes
    a shown one mid-run, the run carries on with it reopened off-screen (Amogh's choice)."""

    def __init__(self, p, view: str, status: Status):
        self.p, self.view, self.status = p, view, status
        self.ctx = self.page = self.cdp = None
        self._open(view)

    def _open(self, view: str) -> None:
        self.cdp, self.bounds = None, None
        place = corner()[0] if view == "corner" else None
        extra = ([f"--window-position={place['left']},{place['top']}", f"--window-size={place['width']},{place['height']}"] if place
                 else [] if view == "full" else ["--window-position=-32000,-32000"])
        size = {"no_viewport": True} if view == "corner" else {"viewport": {"width": 1280, "height": 900}}
        self.ctx = self.p.chromium.launch_persistent_context(str(PROFILE), headless=False, locale="en-US", args=NO_THROTTLE + extra, **size)
        self.page = self.ctx.pages[0] if self.ctx.pages else self.ctx.new_page()
        LIVE.watch(self.page, self.ctx)
        self.view = view
        if place:
            # A window the owner can move and size: the page keeps its desktop layout, scaled to the window (fit).
            try:
                self.cdp = self.ctx.new_cdp_session(self.page)
                self.win_id = self.cdp.send("Browser.getWindowForTarget")["windowId"]
                self.ui = self.page.evaluate("() => [outerWidth - innerWidth, outerHeight - innerHeight]")
                if place.get("maximized"):
                    self.cdp.send("Browser.setWindowBounds", {"windowId": self.win_id, "bounds": {"windowState": "maximized"}})
                self.fit(force=True)
                k = dpi_scale()
                hwnd = browser_hwnd((place["left"] * k, place["top"] * k, (place["left"] + place["width"]) * k, (place["top"] + place["height"]) * k))
                if hwnd:
                    self.status.follow(hwnd)
            except Exception as e:
                print("The browser's window couldn't be fitted:", str(e)[:80])
                self.cdp = None

    def fit(self, force: bool = False) -> None:
        """
        After the owner moves or sizes the window: the page is laid out PAGE_W CSS px wide as always and drawn at the
        scale that fills the window (Chromium's own device-size setting, nothing put in the page), and the window's
        place is kept for the next run. A minimized window is left alone.
        """
        if self.cdp is None or self.page.is_closed():
            return
        try:
            b = self.cdp.send("Browser.getWindowBounds", {"windowId": self.win_id})["bounds"]
            if b.get("windowState") == "minimized":
                return
            now = (b["left"], b["top"], b["width"], b["height"], b.get("windowState"))
            if not force and now == self.bounds:
                return
            if force or self.bounds is None or now[2:] != self.bounds[2:]:
                s = max(200, b["width"] - self.ui[0]) / PAGE_W
                if s >= 1:  # as wide as the page or wider: the page as it is, filling the window (Chromium clips a scale above 1)
                    self.cdp.send("Emulation.clearDeviceMetricsOverride")
                else:
                    tall = max(300, round(max(150, b["height"] - self.ui[1]) / s))
                    self.cdp.send("Emulation.setDeviceMetricsOverride", {"width": PAGE_W, "height": tall, "deviceScaleFactor": 0, "mobile": False, "scale": round(s, 4)})
            if self.bounds is not None and now != self.bounds:  # moved or sized by the owner: the next run opens there
                if b.get("windowState") == "normal":
                    save(PLACE, {"left": b["left"], "top": b["top"], "width": b["width"], "height": b["height"]})
                elif b.get("windowState") in ("maximized", "fullscreen"):
                    save(PLACE, {**(load(PLACE, None) or {}), "maximized": True})
            self.bounds = now
        except Exception:
            pass

    def wait(self, ms: int) -> None:
        """page.wait_for_timeout, refitting the page now and then if the owner sizes the window meanwhile."""
        end = time.monotonic() + ms / 1000
        while (left := end - time.monotonic()) > 0:
            self.page.wait_for_timeout(min(400, left * 1000))
            self.fit()

    def alive(self):
        """The page, reopened off-screen if the owner closed the window."""
        if self.page.is_closed():
            print("You closed the search browser: the run carries on in the background.")
            self.status.say("You closed the search browser", "The search carries on in the background. Results on your Auto search page.")
            self.status.close(after=8)
            self.status.on = False  # nothing more on screen: he closed it
            try:
                self.ctx.close()
            except Exception:
                pass
            time.sleep(2)  # the profile's lock is let go as the old browser exits
            self._open("hidden")
        return self.page

    def close(self) -> None:
        try:
            self.ctx.close()
        except Exception:
            pass


BOT_WALL = "blocked by the site's bot check"
# What the sites' bot checks print (seen 2026-12-11: CarMax's Akamai "Access Denied", TrueCar's "Press & Hold",
# Autotrader's "page unavailable", AutoTempest's Cloudflare "Just a moment"; Dec 17: CarGurus' "Verification Required ...
# Please wait while we verify your request").
BOT_WALL_TEXT = re.compile(r"access denied|access to this page has been denied|press & hold|press and hold|just a moment|performing security verification|verify you are (?:a )?human|are you a robot|verification required|while we verify your request|page (?:is )?unavailable|site is currently unavailable", re.I)
# A block page has nothing to press and doesn't clear while it's watched (Autotrader's "the site is currently
# unavailable" with an incident number, Dec 15; CarMax's "Access Denied"): the run says so and moves on at once
# instead of waiting 45 seconds for a Press & Hold that isn't there. A check a person can do, or that clears by
# itself ("Just a moment"), is still waited for.
BLOCK_PAGE = re.compile(r"access denied|access to this page has been denied|page (?:is )?unavailable|site is currently unavailable|incident number", re.I)
CHALLENGE = re.compile(r"press & hold|press and hold|just a moment|performing security verification|verify you are (?:a )?human|are you a robot|verification required|while we verify your request", re.I)


def wall_kind(text: str) -> str:
    """'challenge' (a check a person can do, or that clears by itself) or 'block' (a refusal page, nothing to do)."""
    return "challenge" if CHALLENGE.search(text) or not BLOCK_PAGE.search(text) else "block"


def site_of(kind: str, hub: str) -> str:
    """The site a page belongs to: Facebook, Craigslist, or the big site's name ("autotempest $10k-$14k")."""
    return "facebook" if kind == "fb" else "craigslist" if kind == "cl" else hub.split(" ")[0]


# Single-listing pages a site's robots.txt asks automated visitors not to open (read on the date given). The same list is
# in src/lib/searches/closed-pages.ts, which plans the reads; this one holds whatever a plan says.
CLOSED_PAGES = [("truecar.com", re.compile(r"^/(?:used|new)-cars-for-sale/listing/"), "2027-01-01")]


def page_closed(url: str) -> bool:
    try:
        u = urllib.parse.urlsplit(url)
    except ValueError:
        return False
    host = (u.hostname or "").lower()
    return any((host == h or host.endswith("." + h)) and p.match(u.path or "") for h, p, _ in CLOSED_PAGES)


def _bot_wall(page) -> bool:
    """The page is a bot check instead of listings (only a short page counts: a results page can say 'unavailable')."""
    try:
        head = page.evaluate("() => document.title + '\\n' + (document.body ? document.body.innerText.slice(0, 1500) : '')")
        n = page.evaluate("() => document.body ? document.body.innerText.length : 0")
        if n < 3000 and BOT_WALL_TEXT.search(head):
            return True
        # TrueCar's Press & Hold in a frame of its own over "Sorry about that. We'll be back on the road shortly."
        # (2027-01-01): none of its words are in the page's, so the page read as one with no cars.
        return n < 3000 and page.evaluate("() => { const e = document.querySelector('#px-captcha-modal, #px-captcha'); return !!e && e.getBoundingClientRect().height > 50; }") is True
    except Exception:
        return False


def bot_wall(page) -> bool:
    if _bot_wall(page):
        LIVE.wall(page.url)
        return True
    LIVE.passed(page.url)
    return False


def collect_page(page, script: str) -> list[dict]:
    """Run the Collect bookmark's own code on the open page and take what it would have sent, 400 cards at a time until
    the page has no more (AutoTempest's market pages stopped at exactly 400: this limit, not the site's end)."""
    items, _, cut = tv.extract(page, script, "page")
    if cut:
        print(f"  Only the page's first {len(items)} cars were read: it has more, or may have.")
    return items


# ---- Results pages read to their end (2027-01-01, traverse.py) ------------------------------------------------------
# "on": each search's pages are counted, saved one by one and followed to the end, inside the run's budget of extra pages.
# "watch": the old way reads (one page, scrolled), and the record says how much of each search that was. "off": the old
# way alone. VV_TRAVERSE, or "traverse" in collector.json, sets it; "off" is the way back.
TRAVERSE = "on"
PAGE_TURNS = HOME / "page-turns.json"
EXTRA_PAGES = int(os.environ.get("VV_EXTRA_PAGES", "1000"))
EXTRA_SECONDS = int(os.environ.get("VV_EXTRA_SECONDS", "3600"))
# Who takes the records instead of the run's coverage report and live auditor (tests).
PAGE_LOG = None


def traverse_mode(cfg: dict | None) -> str:
    v = str(os.environ.get("VV_TRAVERSE") or (cfg or {}).get("traverse") or TRAVERSE).strip().lower()
    return v if v in ("on", "watch") else "off"


def page_log(record: dict) -> None:
    """One record of traverse.py, for the run's coverage report and the live auditor; never stops a run."""
    try:
        (PAGE_LOG or cover_log)(record)
    except Exception as e:
        print("Couldn't keep a page record:", str(e)[:80])


def lane_of(s: dict) -> str:
    """Which of the run's lanes a page belongs to, for its record."""
    if s.get("job"):
        return "budget" if s["job"].get("lane") == "budget" else "nationwide"
    if str(s.get("id", "")).startswith("market-"):
        return "market"
    model = str(s.get("model", "")).lower()
    return model if model in ("camry", "accord") else "other"


def page_job(s: dict, kind: str, hub: str, url: str) -> tv.Job:
    """A page of the run as traverse.py's job: what it asked for, and a key that stays the same from run to run."""
    site = site_of(kind, hub)
    if s.get("job"):
        j, q = s["job"], s["job"]["q"]
        return tv.Job(j["key"], site, url, lane_of(s), s.get("id"), {"model": q.get("model") if q.get("kind") == "model" else None, **{k: q.get(k) for k in ("minYear", "maxYear", "minPrice", "maxPrice")}}, False)
    part = f"#{s['part']}" if s.get("part") else ""
    asks = {"model": s.get("model"), "minYear": s.get("minYear"), "maxYear": s.get("maxYear"), "minPrice": s.get("minPrice") or s.get("floor"), "maxPrice": s.get("maxPrice")}
    return tv.Job(f"{s['id']}|{kind}|{hub if not part else site}{part}", site, url, lane_of(s), None if str(s["id"]).startswith("market-") else s["id"], asks, kind == "web" and not str(s["id"]).startswith("market-"))


def with_parts(queue: list[tuple], turns: tv.Turns) -> list[tuple]:
    """A search its site cut short is asked for in parts too (by year, then price), beside itself: a car with no price or year, which a filter leaves out, is still in the whole one."""
    out = []
    for s, kind, hub, url in queue:
        out.append((s, kind, hub, url))
        for p in turns.parts(f"{s['id']}|{kind}|{hub}") if kind == "web" else []:
            name = tv.part_name(p)
            mine = {**s, **{k: p.get(k) for k in ("minYear", "maxYear", "minPrice", "maxPrice")}, "part": name}
            out.append((mine, kind, f"{hub} {name}", site_url(mine, hub)))
    return out


def merge_row(report: list[dict], first: dict | None, since: int) -> dict | None:
    """A search's second page in the report is the same line as its first."""
    if first is None or len(report) <= since:
        return first or (report[-1] if len(report) > since else None)
    row = report.pop()
    for k in ("read", "fit", "new"):
        first[k] += row.get(k) or 0
    have = {k["url"] for k in first["kept"]}
    first["kept"] += [k for k in row.get("kept") or [] if k["url"] not in have]
    first["error"] = first.get("error") or row.get("error")
    return first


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


def quiet_hours(hour: int) -> bool:
    """11 PM to 7 AM: notifications come in silently (Amogh's choice), seen in the morning."""
    return hour >= 23 or hour < 7


def phone_now(cfg: dict, notes: list, state: dict, base: str, now: float | None = None) -> int:
    """
    The urgent notes VinVerdict worked out for this run (lib/searches/phone): a Strong candidate, a verified Great
    deal. Each car once, at most 5 a run, with sound by day and silently at night. Returns how many went.
    """
    if not cfg.get("phone"):
        return 0
    sent = state.setdefault("alerted", [])
    quiet = quiet_hours(time.localtime(time.time() if now is None else now).tm_hour)
    n = 0
    for x in notes[:5]:
        if not isinstance(x, dict) or not isinstance(x.get("url"), str) or not x["url"].startswith("https://") or x["url"] in sent:
            continue
        lines = [str(l)[:120] for l in x.get("lines") or [] if isinstance(l, str)][:6]
        ok = phone_send(cfg, {
            "title": str(x.get("title", "VinVerdict"))[:100],
            "message": "\n".join(lines) or "Tap to open the listing.",
            "click": x["url"],
            "tags": ["car"],
            "priority": 2 if quiet else 4,
            "actions": [{"action": "view", "label": "Open listing", "url": x["url"]},
                        {"action": "view", "label": "VinVerdict check", "url": base.rstrip("/") + "/searches#last-run"}],
        })
        if ok:
            sent.append(x["url"])
            n += 1
            print(f"  Phone: {x.get('title')}" + (" (silent, night)" if quiet else ""))
    state["alerted"] = sent[-1000:]
    return n


def digest_add(state: dict, items: list) -> None:
    """This run's cars for the 12 PM digest (each car once), kept until a digest takes them."""
    pend = state.setdefault("digest", [])
    have = {p["url"] for p in pend}
    for x in items[:20]:
        if isinstance(x, dict) and isinstance(x.get("line"), str) and isinstance(x.get("url"), str) and x["url"].startswith("https://") and x["url"] not in have:
            pend.append({"line": x["line"][:160], "url": x["url"], "at": time.time()})
            have.add(x["url"])
    state["digest"] = pend[-40:]


DIGEST_HOUR = 12
DIGEST_KEEP = 24 * 3600  # a waiting car VinVerdict hasn't confirmed by then is dropped


def digest_ask(p: dict) -> dict | None:
    """A waiting car as VinVerdict checks it: its link, the price its line says, and whether the line recommends it.
    None when the line shows no price (it can't be checked)."""
    m = re.search(r"\$(\d{1,3}(?:,\d{3})+|\d{3,6})(?![\d.,]*k)", p["line"])
    if not m:
        return None
    return {"url": p["url"], "price": int(m.group(1).replace(",", "")), "kind": "check" if p["line"].startswith("To check:") else "recommend"}


def digest_check(cfg: dict, state: dict, take: list[dict]) -> tuple[dict[str, dict], str | None]:
    """
    VinVerdict's answer now for each waiting car, by link: {"state": "backed" | "dropped" | "unconfirmed", "reason",
    "line"}. The second value says why nothing could be checked (no answer, an error, a VinVerdict from before this
    check, an answer that makes no sense); then no car has an answer and nothing may be sent.
    """
    items = [x for x in (digest_ask(p) for p in take) if x]
    if not items:
        return {}, None
    try:
        got = api(cfg, {"op": "digest", "items": items, "listed": listed_out(state, n=600), "deep": kept_answers(state.get("deep") or {}, on_page=True, n=DEEP_SENT)}, timeout=60)
    except Exception as e:
        return {}, f"VinVerdict didn't answer ({str(e)[:80]})"
    if not isinstance(got, dict):
        return {}, "VinVerdict's answer wasn't understood"
    if "error" in got:
        why = str(got["error"])[:120]
        return {}, "this VinVerdict is an older version that can't check them" if why == "Unknown request." else f"VinVerdict said: {why}"
    if not isinstance(got.get("digest"), list):
        return {}, "VinVerdict's answer wasn't understood"
    asked = {x["url"] for x in items}
    out: dict[str, dict] = {}
    for x in got["digest"]:
        if not isinstance(x, dict) or not isinstance(x.get("url"), str) or x["url"] not in asked:
            continue
        what, line = x.get("state"), x.get("line")
        line = " ".join(line.split())[:200] if isinstance(line, str) else ""
        reason = " ".join(str(x.get("reason") or "no reason given").split())[:200]
        # Backed without its line, a state it doesn't know, or two answers for one car: not a confirmation.
        if what not in ("backed", "dropped") or (what == "backed" and not line) or x["url"] in out:
            what, reason = "unconfirmed", reason if what == "unconfirmed" else "VinVerdict's answer wasn't understood"
        out[x["url"]] = {"state": what, "reason": reason, "line": line}
    return out, None if out else "VinVerdict's answer wasn't understood"


def digest_send(cfg: dict, state: dict, base: str, now: float | None = None) -> str | None:
    """
    The day's digest (Amogh: one note at 12 PM), sent at the first chance from 12 PM on: the 12 PM `--flush`, else the
    end of the next run. Never handed to ntfy ahead of time: a note scheduled at 7:48 AM can't be taken back when its
    car changes by noon. Right before sending, VinVerdict checks every waiting car again (op "digest") and only the
    ones it still backs go, in its words of that moment (Dec 25: a car the rules had stopped allowing hours before went
    out as "Worth a look"). A dropped car leaves the list; one it couldn't confirm waits for the next chance, at most 24
    hours from when it was found. No answer: nothing is sent and the day isn't done. Cars found after 12 PM wait for
    tomorrow's. Returns what happened, in words.
    """
    if not cfg.get("phone"):
        return None
    now = time.time() if now is None else now
    lt = time.localtime(now)
    today = time.strftime("%Y-%m-%d", lt)
    if state.get("digest_day") == today or lt.tm_hour < DIGEST_HOUR:
        return None
    noon = time.mktime((lt.tm_year, lt.tm_mon, lt.tm_mday, DIGEST_HOUR, 0, 0, 0, 0, -1))
    found = lambda p: p["at"] if isinstance(p.get("at"), (int, float)) else 0  # noqa: E731
    pend = [p for p in state.get("digest") or [] if isinstance(p, dict) and isinstance(p.get("url"), str) and isinstance(p.get("line"), str)]
    take = [p for p in pend if found(p) < noon]
    if not take:
        state["digest_day"] = today
        return "no digest today: nothing waiting"
    answers, failed = digest_check(cfg, state, take)
    send, gone, log = [], set(), []
    for p in take:
        a = answers.get(p["url"]) or {"state": "unconfirmed", "reason": failed or "VinVerdict gave no answer for it"}
        if a["state"] == "backed":
            send.append({"line": a["line"], "url": p["url"]})
        elif a["state"] == "dropped":
            gone.add(p["url"])
            log.append(f"not sent, dropped ({a['reason']}): {p['line']}  {p['url']}")
        elif now - found(p) > DIGEST_KEEP:
            gone.add(p["url"])
            log.append(f"not sent, dropped (not confirmed within 24 hours: {a['reason']}): {p['line']}  {p['url']}")
        else:
            log.append(f"not sent, waits for the next check ({a['reason']}): {p['line']}  {p['url']}")
    state["digest"] = [p for p in pend if p["url"] not in gone]
    tail = "".join(f"\n  {x}" for x in log)
    if not send:
        if failed:
            return f"digest not sent: {failed}" + tail
        if any(p["url"] not in gone for p in take):  # not one could be confirmed: asked again at the next chance
            return "digest not sent: no waiting car could be confirmed" + tail
        state["digest_day"] = today
        return "no digest today: VinVerdict no longer backs any waiting car" + tail
    lines = [p["line"] for p in send[:8]] + ([f"and {len(send) - 8} more on your Auto search page"] if len(send) > 8 else [])
    link = base.rstrip("/") + "/searches#last-run"
    if not phone_send(cfg, {"title": f"Today's cars: {len(send)} to look at", "message": "\n".join(lines), "click": link, "tags": ["spiral_notepad"],
                            "priority": 2 if quiet_hours(lt.tm_hour) else 3, "actions": [{"action": "view", "label": "See them all", "url": link}]}):
        return "digest not sent (ntfy unreachable); its cars are checked again at the next chance" + tail
    state["digest_day"] = today
    went = {p["url"] for p in send}
    state["digest"] = [p for p in state["digest"] if p["url"] not in went]
    # Each car as the phone shows it, with its link: the run log is where an audit checks the title it was sent on.
    return f"digest of {len(send)} car{'s' if len(send) != 1 else ''} sent" + "".join(f"\n  {p['line']}  {p['url']}" for p in send) + tail


def deal_text(d: dict) -> str:
    """A run's good deal in the log: its name, price and link (two cars can share a name: Dec 21's two 2019 EX-Ls)."""
    return (f"{d['title']} " if d.get("title") else "") + f"${d['price']:,}  {d['url']}"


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
    out = ["<!doctype html><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><title>VinVerdict collector: last run</title>",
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
NOTE = re.compile(r"^\s*(Opened \d|Deep check|Offers:|WARNING|Phone alert|Not a deal|couldn't open)|skipped|blocked|logged out|log in|read nothing", re.I)


def run_notes() -> list[str]:
    return [l.strip() for l in getattr(sys.stdout, "lines", []) if NOTE.search(l)][:40]


def listing_key(url: str) -> str:
    """One key per listing (a Facebook item by its number; otherwise the address without its query or trailing slash)."""
    m = re.search(r"facebook\.com/marketplace/item/(\d+)", url or "")
    return f"facebook:{m.group(1)}" if m else (url or "").split("?")[0].split("#")[0].rstrip("/").lower()[:300]


def best_opens(cands: list[tuple[dict, str, float]], state: dict, n: int) -> list[tuple[dict, str]]:
    """The n listings to open: each once (by listing), never one opened before for its search, lowest score first
    (the asking price against the search's most you'll pay; ties keep the order they were read). A Facebook listing
    opened before its whole description was read (`fb_whole`, from Dec 16) counts as not opened yet: once more, so
    what it says behind "See more" (Dec 15: "Prior salvage title") reaches the check."""
    out, keys, before = [], set(), {}
    whole = set(state.get("fb_whole") or [])
    for s, u, score in sorted(cands, key=lambda c: c[2]):
        if page_closed(u):
            continue
        k, sid = listing_key(u), str(s["id"])
        if sid not in before:
            opened = {listing_key(x) for x in state["seen"].get(sid, [])}
            before[sid] = {x for x in opened if not x.startswith("facebook:") or x in whole}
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


def confirm_first(deals: dict, feed: dict, picks: list[tuple[dict, str]], n: int = 5) -> list[tuple[dict, str]]:
    """The run's good deals, opened first on their own page: a feed's or a search card's miles or price can be wrong
    (Dec 14 and 15: the daily dealer search's "Good deals", a 2020 Accord Hybrid at $12,495 and a 2022 Camry Hybrid at
    $17,000, had 152,248 and 131,782 miles on their dealers' own pages, far over the search's miles a year). Then the
    run's other picks. The best deals first, not the cheapest cars: by price alone the opens went to the oldest,
    highest-mile cars every run, whose pages settled nothing about the ones worth having."""
    rank = lambda d: (d.get("tier") != "great", -(d.get("under") or 0), d["price"])  # noqa: E731
    first = [(feed[d["url"]], d["url"]) for d in sorted(deals.values(), key=rank) if d["url"] in feed][:n]
    urls = {listing_key(u) for _, u in first}
    return first + [(s, u) for s, u in picks if listing_key(u) not in urls]


def leads(got: dict) -> list:
    """The new cars priced well in VinVerdict's answer: opened first, on their own page. Not deals: which ones may be
    called that comes only with the whole run's review (send_run). An older VinVerdict sends them as "deals"."""
    x = got.get("leads", got.get("deals"))
    return x if isinstance(x, list) else []


def drop_left(deals: dict, left, url: str) -> list[str]:
    """The run's good deals that the listing's own page (just opened) shows don't fit the search: removed, with why."""
    out = []
    for x in left or []:
        if not isinstance(x, dict) or not isinstance(x.get("url"), str) or listing_key(x["url"]) != listing_key(url):
            continue
        for k in [k for k, d in deals.items() if listing_key(d["url"]) == listing_key(url)]:
            out.append(f"{deals[k].get('title') or url}: {str(x.get('why') or 'not a fit')[:120]}")
            del deals[k]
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


DEEP_PER_RUN = int(os.environ.get("VV_DEEP", "8"))
DEEP_KEEP_DAYS = 7
# All of a run's deep checks together (one takes a minute or two), so a run ends well before the next.
DEEP_RUN_SECONDS = 25 * 60
# Listing pages one site is asked for in a run's deep checks: the rest of its cars keep their place for the next run.
DEEP_SITE_READS = 3
# Deep checks that failed in a row before the run stops asking: then it's VinVerdict, not the car.
DEEP_ERRORS = 2
# Answers one request carries (a run report, which is stored, carries 40).
DEEP_SENT = 200
# The deep check's request at most (VinVerdict's server refuses 4.5 MB): photos are left out first.
DEEP_BODY_MAX = 4_200_000


def run_fits(rows: list[dict]) -> list[dict]:
    return [{"url": k["url"], "label": k["label"], "where": r["where"], "search": r["search"]} for r, k in unique_fits(rows)]


def deep_day() -> str:
    """The day the free quota is counted by (UTC)."""
    return time.strftime("%Y-%m-%d", time.gmtime())


def keep_only(state: dict, name: str, keep) -> dict:
    """One of the state's dicts with only the entries `keep` accepts: the same dict, so who holds it sees every change."""
    d = state.get(name)
    if not isinstance(d, dict):
        d = state[name] = {}
    for k in [k for k, v in d.items() if not (isinstance(v, dict) and keep(v))]:
        del d[k]
    return d


def deep_kept(state: dict) -> dict:
    """The last week's deep checks, the older ones forgotten."""
    now = time.time()
    return keep_only(state, "deep", lambda v: now - v.get("at", 0) < DEEP_KEEP_DAYS * 86400)


def deep_tries(state: dict) -> dict:
    """How often each listing's check was started today without an answer."""
    day = deep_day()
    return keep_only(state, "deep_tries", lambda v: v.get("day") == day)


def ledger_out(state: dict, n: int = 600, resting: int = 150) -> list[dict]:
    """The Still listed? ledger for planning: the newest pages that couldn't be read always go (they're resting, so not
    asked for again yet), then the listings seen gone and the newest others."""
    rows = listed_out(state, n=1_000_000)
    unread = [v for v in rows if v.get("state") == "unknown"][:resting]
    return [v for v in rows if v.get("state") != "unknown"][:n - len(unread)] + unread


def work_fields(state: dict, walled=None) -> dict:
    """What VinVerdict plans from, the same for a deep check (op "deep") and the work list (op "work"): the week's checks
    and answers, how many ran today, what's known of each listing's page, and the sites refusing this run's browser."""
    checked, tries, day = deep_kept(state), deep_tries(state), deep_day()
    return {
        "done": [{"key": k, "price": v["price"]} for k, v in checked.items()],
        "today": sum(1 for v in checked.values() if v.get("day") == day),
        # Of today's, the ones that ran the paid price check: past those, VinVerdict's checks make no paid call.
        "today_paid": sum(1 for v in checked.values() if v.get("day") == day and (v.get("result") or {}).get("priced") is True),
        "listed": ledger_out(state, 2_000 if state.get("profile") else 600),
        "deep": kept_answers(checked, on_page=True, n=DEEP_SENT),
        "tried": [k for k, v in tries.items() if v.get("n", 0) >= 2],
        "resume": [k for k, v in checked.items() if isinstance(v.get("report"), dict) and (reviewed(v) or v.get("facts"))],
        "walled": sorted(walled or []),
        # Checked at any time before: the others go first, so none waits for ever behind better-priced ones.
        "before": sorted({x["key"] for x in work_items(state) if x.get("runs") and isinstance(x.get("key"), str)})[:2000],
    }


def deep_ask(cfg: dict, body: dict, timeout: int) -> dict:
    """One deep-check request. No answer (a time-out, no internet) is an error like any other, never the run's end."""
    page = body.get("page")
    if isinstance(page, dict) and page.get("photos"):
        photos = list(page["photos"])
        room = DEEP_BODY_MAX - len(json.dumps({**body, "page": {**page, "photos": []}}))
        while photos and sum(len(p) + 4 for p in photos) > room:
            photos.pop()
        body = {**body, "page": {**page, "photos": photos}}
    try:
        got = api(cfg, body, timeout=timeout)
    except Exception as e:
        return {"error": f"VinVerdict didn't answer ({str(e)[:80]})"}
    return got if isinstance(got, dict) else {"error": "VinVerdict's answer wasn't understood"}


def page_read(cfg: dict, state: dict, ask: dict, read, send=None) -> bool:
    """
    What opening the deep check's listing showed (`gather_page`'s "read"), kept like any other listing the run opens. A
    page that couldn't be read rests in the Still listed? ledger, so it isn't asked for again at once; one that says the
    car is sold is said gone. Otherwise it's sent to its search (op "add"), so its VIN, fees, miles and history count.
    True when the listing is gone.
    """
    if not isinstance(read, dict):
        return False
    ev, item = read.get("evidence"), read.get("item")
    said = []
    if isinstance(ev, dict):
        try:
            # A page that was read never rests, even when it couldn't be told from its heading that the car is still there.
            said = send_checks(cfg, state, [ev], only=("gone", "listed") if ev.get("n") else None, quiet=True)
        except Exception as e:
            print("  Still listed?: not read:", str(e)[:120])
    if any(e.get("state") == "gone" for e in said):
        return True
    if isinstance(item, dict) and send is not None and isinstance(ask.get("search"), int):
        try:
            got = send(ask["search"], item)
            if isinstance(got, dict) and got.get("error"):
                print("  Its page wasn't added to the search:", str(got["error"])[:120])
        except Exception as e:
            print("  Its page wasn't added to the search:", str(e)[:120])
    return False


def deep_checks(cfg: dict, rows: list[dict], state: dict, gather=None, send=None, walled=None, only: str | None = None, most: int | None = None) -> list[dict]:
    """
    VinVerdict's deep checks (Auto search plan, step 4): the full check with the free AI analyst, one car per request, and
    the price check while the day's even share of the free quota lasts. VinVerdict picks the car, from the whole board
    and not only this run's finds: every potential Great deal is checked, whether or not anyone is looking (Dec 26, 2026).
    This remembers what was checked (a week, unless the price drops) and how many ran today. Every answer from the last
    week rides along with each run's report, so the Auto search page keeps showing it while the car is listed.

    VinVerdict first answers {"gather": {"url", "key", "search"}}: gather(url) reads that page in the run's browser
    (gather_page) and the same request goes again with it ("page"). The page is also sent to its search (page_read), and
    what it says can rule the car out: then the answer is the next car's gather, and that car is this one's next turn. A
    VinVerdict that doesn't ask (no "gather") gets exactly the old exchange, and so does a run with no browser.

    Until Dec 26 a run made one check in three days: it stopped at the first error, and after one free check. Now it goes
    on while VinVerdict says there's another (`more`), up to `most` turns (DEEP_PER_RUN), DEEP_RUN_SECONDS and
    DEEP_SITE_READS pages a site; a car that fails is left for the next run and the others still go. What's started is on
    disk before its page is opened, so a crash can't lose it (work_begin). `only` "great": potential Great deals alone.
    """
    checked = deep_kept(state)
    most = DEEP_PER_RUN if most is None else min(most, DEEP_PER_RUN)
    if DEEP_PER_RUN < 1:
        if not only:
            print("Deep check: off (VV_DEEP is 0).")
        return kept_answers(checked)
    tries = deep_tries(state)
    if not only:
        finish_reviews(cfg, state)
    fits = run_fits(rows)
    walled = set() if walled is None else walled
    end = time.monotonic() + DEEP_RUN_SECONDS
    # Listings not to be offered again in this call: ones that failed in it, or whose site was asked for enough pages.
    passed: set[str] = set()
    reads: dict[str, int] = {}
    turns = errors = asked = 0
    noted = False
    nxt = None  # an answer that already names the next car

    def request(page: dict | None = None, key: str | None = None) -> dict:
        body = {"op": "deep", "fits": fits, **work_fields(state, walled), **({"only": only} if only else {}), **({"page": page} if page else {})}
        # Never the car whose page goes along: it's the one being asked about, on its second try too.
        # Sites with enough pages opened in this run: VinVerdict leaves their cars for the next one.
        full = sorted(s for s, n in reads.items() if n >= DEEP_SITE_READS)
        return {**body, "tried": sorted({*body["tried"], *passed} - {key}), **({"full": full} if full else {})}

    def failed(key: str | None, why: str) -> None:
        nonlocal errors
        errors += 1
        print("Deep check:", why)
        if key:
            passed.add(key)
            work_end(state, key, False, f"Its check didn't finish: {why}")
            save(STATE, state)

    # `asked` ends a call whose turns are all passed over.
    while turns < most and asked < most * 3 and errors < DEEP_ERRORS:
        if time.monotonic() > end:
            print(f"Deep checks: {DEEP_RUN_SECONDS // 60} minutes used; the rest go in the next run.")
            break
        got, nxt = (nxt, None) if nxt else (deep_ask(cfg, request(), 90), None)
        asked += 1
        # How many deep checks VinVerdict may run today, and why (the free quota's numbers), once per run.
        if not noted and isinstance(got.get("note"), str):
            noted = True
            if not only:
                print("Deep check budget:", got["note"])
        ask = gather_request(got)
        key = ask["key"] if ask else None
        if ask:
            site = listing_site(ask["url"])
            if key in passed:
                break  # offered again though it was passed over: an older VinVerdict, with nothing else to offer
            if site not in walled and reads.get(site, 0) >= DEEP_SITE_READS:
                passed.add(key)
                continue
            turns += 1
            # Counted before the check: one that never answers may still have used the day's paid lookups. On disk before
            # the page is opened: a crash from here on leaves it marked as started, and the next run takes it up again.
            tries[key] = {"day": deep_day(), "n": tries.get(key, {}).get("n", 0) + 1}
            work_begin(state, key)
            save(STATE, state)
            if site not in walled:
                reads[site] = reads.get(site, 0) + 1
            try:
                page = gather(ask["url"]) if gather else page_dict(ask["url"], "", [], [], "the run's browser wasn't open")
            except Exception as e:
                page = page_dict(ask["url"], "", [], [], f"couldn't load the page ({str(e)[:60]})")
            read = page.pop("read", None)
            work_trace("page not read" if page.get("error") else "page read", work_rows(state, key), page.get("error") or "")
            gone = page_read(cfg, state, ask, read, send)
            save(STATE, state)
            if gone:
                # Sold or taken down: its page said so, and VinVerdict has it as gone from now on. Nothing left to check.
                tries.pop(key, None)
                passed.add(key)
                work_end(state, key, False, "Its listing's page says it's gone")
                save(STATE, state)
                errors = 0
                continue
            got = deep_ask(cfg, request(page, key), 120)
            then = gather_request(got)
            if then and then["key"] == key:
                failed(key, "VinVerdict asked for the same page again")
                continue
            if then:
                # What the page said ruled this car out (its price, its history, not the car asked for): not a failure.
                tries.pop(key, None)
                passed.add(key)
                work_end(state, key, False, page_word(page))
                save(STATE, state)
                errors, nxt = 0, got
                continue
        elif got.get("result"):
            turns += 1
        result = got.get("result")
        if "error" in got:
            if got["error"] == "Unknown request.":
                break
            failed(key, str(got["error"])[:160])
            continue
        if not isinstance(result, dict):
            if ask:
                tries.pop(key, None)
                work_end(state, key, False, page_word(page))
                save(STATE, state)
            if got.get("stop") and not only:
                print("Deep check:", got["stop"])
            break
        errors = 0
        tries.pop(result["key"], None)
        checked[result["key"]] = {"at": time.time(), "day": deep_day(), "price": result["price"], "result": result}
        # The free AI was busy: its facts are kept, and the next run asks for its review alone (finish_reviews).
        if isinstance(got.get("retry"), list):
            checked[result["key"]]["facts"] = got["retry"]
        # The whole buyer's report (Deep check v2): the next run reports carry the newest few to VinVerdict's Deep checks
        # page (kept there too when its inbox is set up).
        full = (got.get("report") or {}).get("full")
        if isinstance(full, dict):
            checked[result["key"]]["report"] = full
        for k in {result["key"], key or result["key"]}:
            work_end(state, k, True, "Checked; its outcome is worked out next")
        save(STATE, state)
        print(f"Deep check: {result['name']} ${result['price']:,}: {result['decision']}")
        said = deep_report_line(result, got.get("report"))
        if said:
            print(said)
        # Whether there's another to check now; an older VinVerdict only says how many paid checks are left.
        if not (got["more"] if isinstance(got.get("more"), bool) else got.get("left", 0) >= 1):
            break
    if errors >= DEEP_ERRORS:
        print(f"Deep checks: stopped after {errors} in a row didn't finish; they're tried again in the next run.")
    return kept_answers(checked)


# The work list (Dec 26, 2026: "zero silently skipped candidates"). VinVerdict works out every promising offer from what
# it has stored and says what each one waits for or how it ended (src/lib/searches/work.ts); this PC keeps the list
# (state["work"]) with when each check was started and finished, sends it back, and has what's really on disk checked at
# the end of the run. An older VinVerdict doesn't know op "work": then nothing here does anything.
WORK_LEASE = 15 * 60  # as LEASE_MS in src/lib/searches/work.ts
WORK_TRACE_MAX = 2_000_000
WORK_WAIT = 61


def iso_now(ahead: float = 0) -> str:
    """The time now (or `ahead` seconds from now) as VinVerdict writes it: "2026-12-26T17:45:00.123Z"."""
    from datetime import datetime, timezone
    return datetime.fromtimestamp(time.time() + ahead, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def work_items(state: dict, key: str | None = None) -> list[dict]:
    """The work list, or one listing's current items (one per search that holds it; never a superseded one)."""
    rows = [x for x in state.get("work") or [] if isinstance(x, dict) and isinstance(x.get("id"), str)]
    return rows if key is None else [x for x in rows if x.get("key") == key and x.get("state") != "superseded"]


def work_rows(state: dict, key: str) -> list[dict]:
    """A listing's items for the trace, or just its key when the list doesn't have it yet (never with an older VinVerdict)."""
    return work_items(state, key) or ([{"key": key}] if isinstance(state.get("work"), list) else [])


def work_trace(event: str, items: list[dict], why: str = "") -> None:
    """One line per item in WORK_TRACE: what happened to it and when. Only the listing's own key and VinVerdict's words;
    never a collector key or anything about an owner. Past WORK_TRACE_MAX the older half goes. Never stops a run."""
    if not items:
        return
    try:
        at = iso_now()
        lines = "".join(json.dumps({"at": at, "event": event, "id": x.get("id"), "key": x.get("key"), "state": x.get("state"), "why": str(why or x.get("why") or "")[:240]}, ensure_ascii=False) + "\n" for x in items)
        HOME.mkdir(parents=True, exist_ok=True)
        if WORK_TRACE.exists() and WORK_TRACE.stat().st_size + len(lines) > WORK_TRACE_MAX:
            old = WORK_TRACE.read_text(encoding="utf-8", errors="replace")[-WORK_TRACE_MAX // 2:]
            WORK_TRACE.write_text(old[old.find("\n") + 1:], encoding="utf-8", newline="\n")
        with WORK_TRACE.open("a", encoding="utf-8", newline="\n") as f:
            f.write(lines)
    except (OSError, TypeError, ValueError):
        pass


def work_begin(state: dict, key: str) -> None:
    """Marks a listing's offer as being checked, for WORK_LEASE: past it, VinVerdict takes this PC to have stopped, and
    the offer is back in line."""
    items = work_items(state, key)
    for x in items:
        now = iso_now()
        x.setdefault("started", now)
        x.update(state="running", runs=(x["runs"] if isinstance(x.get("runs"), int) else 0) + 1, lease=iso_now(WORK_LEASE), why="Its deep check is running", next="Its answer, in this run", changed=now)
        x.pop("outcome", None)
        x.pop("finished", None)
    work_trace("started", work_rows(state, key))


def work_end(state: dict, key: str, finished: bool, why: str) -> None:
    """The check is over: answered (`finished`) or not. Back in line until the next sync says how it ended (work_sync),
    so a crash in between only has it looked at again."""
    items = work_items(state, key)
    for x in items:
        now = iso_now()
        x.update(state="queued", why=why[:240], next="VinVerdict works out its outcome at the end of this run", changed=now)
        x.pop("lease", None)
        if finished:
            x["finished"] = now
            x.setdefault("ended", now)  # its first answer: what its wait is measured by
    work_trace("finished" if finished else "ended without an answer", work_rows(state, key), why)


def work_keep(state: dict, items) -> None:
    """VinVerdict's list in place of the one here, each item once, with what changed in the trace."""
    was = {x["id"]: (x.get("state"), x.get("why")) for x in work_items(state)}
    items = [x for x in items if isinstance(x, dict) and isinstance(x.get("id"), str)]
    # The live one of two with the same id, whichever came last.
    new = {x["id"]: x for x in sorted(items, key=lambda x: x.get("state") != "superseded")}
    state["work"] = list(new.values())
    for what in ("queued", "running", "blocked", "done", "superseded"):
        work_trace(what, [x for x in new.values() if x.get("state") == what and was.get(x["id"]) != (x.get("state"), x.get("why"))])


def work_ask(cfg: dict, state: dict, walled=None, **more) -> dict | None:
    """One op "work" request. None from a VinVerdict that doesn't know it; {"error"} when it couldn't answer."""
    try:
        body = {"op": "work", "work": work_items(state), **work_fields(state, walled), **more}
        got = api(cfg, body, timeout=90)
        if isinstance(got, dict) and got.get("error") == "Too many requests.":
            time.sleep(WORK_WAIT)  # its limit is per minute: the run's last word waits for it
            got = api(cfg, body, timeout=90)
    except Exception as e:
        return {"error": f"VinVerdict didn't answer ({str(e)[:80]})"}
    if not isinstance(got, dict):
        return {"error": "VinVerdict's answer wasn't understood"}
    return None if got.get("error") == "Unknown request." else got


def work_sync(cfg: dict, state: dict, walled=None, starting: bool = False) -> dict | None:
    """The work list brought up to date with what VinVerdict has stored, and saved. `starting`: a run just began, so
    nothing marked as running still is. An answer that can't be used changes nothing. Never raises: None then, and {}
    from an older VinVerdict."""
    got = work_ask(cfg, state, walled, **({"starting": True} if starting else {}))
    if got is None:
        return {}
    if got.get("error") or not isinstance(got.get("work"), list):
        print("Offers: the work list wasn't updated:", str(got.get("error") or "VinVerdict's answer wasn't understood")[:160])
        return None
    work_keep(state, got["work"])
    if isinstance(got.get("counts"), dict):
        state["work_counts"] = got["counts"]
    try:
        save(STATE, state)
    except OSError as e:
        print("Offers: the work list wasn't saved:", str(e)[:120])
    if got.get("missing"):
        print(f"WARNING: {len(got['missing'])} promising offer(s) VinVerdict can't account for: {', '.join(str(x) for x in got['missing'][:5])}")
    return got


def work_line(counts: dict) -> str:
    """The run's counts in one plain line."""
    parts = [c for c in (counts.get("new"), counts.get("recovered")) if isinstance(c, dict)]
    n = lambda k: sum(c[k] for c in parts if isinstance(c.get(k), (int, float)))  # noqa: E731
    waits: dict[str, float] = {}
    for c in parts:
        for why, k in (c.get("blocked") or {}).items():
            waits[why] = waits.get(why, 0) + k
    top = sorted(waits.items(), key=lambda x: -x[1])
    said = ", ".join(f"{why} {k:g}" for why, k in top[:8]) + (", ..." if len(top) > 8 else "")
    return (f"Offers: {n('offers'):g} promising ({n('great'):g} potential Great): {n('queued') + n('running'):g} in line, {n('finished'):g} deep-checked, "
            f"{sum(waits.values()):g} blocked{f' ({said})' if said else ''}, {n('qualified'):g} qualified, {n('review'):g} to review, {n('excluded'):g} ruled out, "
            f"{counts.get('unaccounted', 0):g} unaccounted, {counts.get('overdue', 0):g} overdue.")


def work_verify(cfg: dict, walled=None) -> dict | None:
    """The run's last word on its offers: the list as it really is on disk, checked by VinVerdict against every promising
    offer it has stored. It changes nothing; an offer without an entry is said loudly. Never raises."""
    got = work_ask(cfg, load(STATE, {}), walled, verify=True)
    if got is None:
        return None
    if got.get("error") or not isinstance(got.get("counts"), dict):
        print("Offers: NOT verified this run:", str(got.get("error") or "VinVerdict's answer wasn't understood")[:160])
        return None
    try:
        print(work_line(got["counts"]))
        lost = [str(x) for x in got.get("unaccounted") or []]
        n = max(len(lost), int(got["counts"].get("unaccounted") or 0))
        if n:
            print(f"WARNING: {n} PROMISING OFFER(S) UNACCOUNTED FOR: {', '.join(lost[:5])}")
        part = got.get("partial") if isinstance(got.get("partial"), int) else 0
        if part:
            print(f"Offers: NOT fully verified: {part} of your searches hold more saved listings than VinVerdict could read, so an offer among the rest can't be ruled out. Nothing is recommended from them until they can be read.")
        work_trace("verified", [{"id": None, "key": None, "state": "fault" if n else "partial" if part else "ok"}], work_line(got["counts"]))
    except (TypeError, ValueError, AttributeError) as e:
        print("Offers: NOT verified this run:", str(e)[:120])
        return None
    return got


def night_check(cfg: dict, state: dict, walled: set[str], base: str, since: str) -> None:
    """Once a day VinVerdict goes over its own earlier answers (nightly_audit.py). What it found, and a pause, reach the
    board at once with a report of their own. Never raises."""
    p = state.get("profile") if isinstance(state.get("profile"), dict) else {}
    seen = {"states": {s: pj.iso(t) for s, t in (p.get("states") or {}).items()} or None,
            "sources": [{"id": s, "lastSuccess": pj.iso(x.get("lastSuccess"))} for s, x in (p.get("sources") or {}).items() if isinstance(x, dict)]}

    def ask(body: dict) -> dict:
        try:
            return api(cfg, {**body, **seen, "work": work_items(state), "listed": listed_out(state, n=600), "deep": kept_answers(state.get("deep") or {}, on_page=True, n=DEEP_SENT)}, timeout=75)
        except Exception as e:
            return {"error": f"VinVerdict didn't answer ({str(e)[:80]})"}

    if not NIGHT.run(ask, time.time()):
        return
    page = {"search": "Night check", "searchId": None, "where": "Earlier answers, checked again", "url": None, "read": 0, "fit": 0, "new": 0, "kept": []}
    try:
        send_run(cfg, [page], {}, base, since, kept_answers(state.get("deep") or {}), state, kind="work")
    except Exception as e:  # the next run's report carries it too
        print("Night check: its report wasn't sent:", str(e)[:120])


def work_first(cfg: dict, state: dict, walled: set[str], gather, send) -> None:
    """At a run's start, before its search pages: the offers an earlier run left half done go back in line, and up to two
    potential Great deals still waiting are checked now, so the best cars never wait for a whole run (or its crash)."""
    try:
        got = work_sync(cfg, state, walled, starting=True)
        if got and isinstance(got.get("great"), int) and got["great"] > 0:
            print(f"Offers: {got['great']} potential Great deal(s) already in line: up to 2 are checked before the search.")
            deep_checks(cfg, [], state, gather=gather, send=send, walled=walled, only="great", most=2)
    except Exception as e:  # never stops the run
        print("Offers: the check before the search was skipped:", str(e)[:120])


def reviewed(v: dict) -> bool:
    """Whether a kept deep check has the free AI's review (VinVerdict checked its claims)."""
    return (v.get("result") or {}).get("by") == "ai"


REVIEWS_ASKED = 12  # requests a run at most, the ones that can't be reviewed any more included


def finish_reviews(cfg: dict, state: dict, n: int = 3) -> int:
    """
    The AI review of deep checks made while the free AI was busy (a car is recommended only with one, Dec 26): VinVerdict
    is sent the facts kept from the check and asks the AI again. Nothing is looked up again, so no price check is spent.
    At most `n` a run, newest first; the first one still not answered ends it until the next run. One that can never be
    reviewed (too old, against the car) gives up its facts and its place: until Dec 27 it held up all those behind it.
    Returns how many came.
    """
    rows = [v for v in (state.get("deep") or {}).values() if isinstance(v.get("facts"), list) and isinstance(v.get("report"), dict) and not reviewed(v)]
    came = 0
    for v in sorted(rows, key=lambda v: -v.get("at", 0))[:REVIEWS_ASKED]:
        if came >= n:
            break
        try:
            got = api(cfg, {"op": "deep_ai", "result": v["result"], "report": v["report"], "facts": v["facts"]}, timeout=75)
        except Exception as e:  # the check itself stands; its review waits
            print("AI review: not this time:", str(e)[:120])
            break
        if not isinstance(got, dict) or got.get("error") == "Unknown request.":
            break
        if got.get("drop") is True or "wasn't understood" in str(got.get("error") or ""):
            v.pop("facts", None)
            save(STATE, state)
            print(f"AI review: not possible any more for {(v.get('result') or {}).get('name', 'a car')}; the next one is asked.")
            continue
        if not isinstance(got.get("result"), dict) or not isinstance(got.get("report"), dict):
            print("AI review: still pending" + (f" ({got['error']})" if got.get("error") else " (the free AI didn't answer)"))
            break
        v["result"], v["report"] = got["result"], got["report"]
        v.pop("facts", None)
        v.pop("on_page", None)
        came += 1
        save(STATE, state)
        print(f"AI review done, no new price check: {v['result'].get('name', 'a car')}: {v['result'].get('decision')}")
    return came


def kept_reports(state: dict, n: int = 3, most: int = 8) -> list[dict]:
    """The buyer's reports a run report carries to the Deep checks page (Deep check v2; VinVerdict keeps them while they
    fit): the newest `n`, and any others from the last week its inbox hasn't taken, since a car is recommended only while
    its report can be read. Those the inbox lacks go first, newest first, at most `most`."""
    rows = sorted((v for v in (state.get("deep") or {}).values() if isinstance(v.get("report"), dict)), key=lambda v: -v.get("at", 0))
    lacks = [v for v in rows if not inboxed(v)]
    return [v["report"] for v in (lacks + [v for v in rows[:n] if inboxed(v)])[:most]]


def inboxed(v: dict) -> bool:
    """Whether VinVerdict's inbox took a kept deep check's report."""
    return ((v.get("result") or {}).get("report") or {}).get("saved") is True


def mark_on_page(state: dict, reports) -> None:
    """After a run report: which kept deep checks' reports it carried ({"key", "at", "by"} each), so the requests made
    before the next one can say so."""
    if not isinstance(reports, list):
        return
    there = {(r.get("key"), r.get("at"), r.get("by")) for r in reports if isinstance(r, dict)}
    for v in (state.get("deep") or {}).values():
        r = v.get("result") or {}
        v["on_page"] = (r.get("key"), r.get("at"), r.get("by")) in there


def complete(v: dict) -> bool:
    """Whether every part of a kept deep check ran, the AI review included: one a recommendation can rest on."""
    done = (v.get("result") or {}).get("done")
    return isinstance(done, dict) and bool(done) and all(x is True for x in done.values()) and reviewed(v)


def bad_news(v: dict) -> bool:
    """Whether a kept deep check found something against the car: a Skip, a reported accident, a branded title."""
    r = v.get("result") or {}
    fit = r.get("fit") if isinstance(r.get("fit"), dict) else {}
    said = lambda k: (fit.get(k) or {}).get("status") if isinstance(fit.get(k), dict) else None  # noqa: E731
    return r.get("decision") == "skip" or (r.get("report") or {}).get("call") == "skip" or said("accident") == "reported" or said("title") == "branded"


def kept_answers(checked: dict, on_page: bool = False, n: int = 40) -> list[dict]:
    """The last week's deep-check answers: the complete ones first, then the newest, at most `n` (40 is what a run report
    carries; a request, DEEP_SENT). A car leaves Best so far when its answer isn't sent, so a complete one never gives its
    place to a check cut short; and bad news found about the same VIN goes right before it, so a clean answer is never
    sent without it. The first 10 whole; the others without their long lists, so the report stays small (an
    older VinVerdict reads the first 10). `on_page`: also mark the ones whose report the last run report carried; a
    run report itself is marked by VinVerdict, from the reports it really has."""
    rows = sorted((v for v in checked.values() if isinstance(v.get("result"), dict)), key=lambda v: (not complete(v), -v.get("at", 0)))
    vin = lambda v: str(v["result"].get("vin") or "").upper()  # noqa: E731
    against: dict[str, list[dict]] = {}
    for v in rows:
        if vin(v) and bad_news(v):
            against.setdefault(vin(v), []).append(v)
    ordered = [x for v in rows for x in ((against.get(vin(v), []) if complete(v) else []) + [v])]
    rows = list({id(v): v for v in ordered}.values())
    if on_page:
        rows = [{**v, "result": {**v["result"], "report": {**v["result"]["report"], "saved": True}}} if v.get("on_page") and isinstance(v["result"].get("report"), dict) else v for v in rows]
    short = ("confirmed", "assumptions", "todo", "changeMind")
    return [v["result"] if i < 10 else {**v["result"], **{k: [] for k in short}, "reasons": (v["result"].get("reasons") or [])[:1]} for i, v in enumerate(rows[:n])]


# The deep check's page read (Deep check v2, Dec 24): the listing's words, its Carfax/AutoCheck links and its photos,
# for VinVerdict's buyer's report. About a minute at most; nothing is clicked but Facebook's "See more" (as the run's
# opens do), and a bot check or log-in wall is reported, never got around.
DEEP_GATHER_SECONDS = 60
DEEP_TEXT_MAX = 20000
DEEP_LINKS = 10
DEEP_PHOTOS = 8
DEEP_PHOTO_BYTES = 1_500_000
# All photos together: the request to VinVerdict must stay under Vercel's 4.5 MB body limit (base64 adds a third, and
# the run's listings ride along in the same request), so 2 MB of photos (about 2.7 MB sent).
DEEP_PHOTOS_TOTAL = 2_000_000
DEEP_PHOTO_TYPES = ("image/jpeg", "image/png", "image/webp")
DEEP_PHOTO_MIN_W = 400
DEEP_THUMB_BYTES = 10_000  # a late-loading picture smaller than this is a thumbnail
REPORT_HOSTS = ("carfax.com", "autocheck.com")
# The page's text, the links on it, its images (shown size, srcset, the address a late-loading one will show) and where the
# browser ended up. `other`: a picture of another car (inside a link to another page, or below "Similar vehicles").
READ_DEEP = """() => {
  const b = document.body ? document.body.innerText : '';
  const links = Array.from(document.querySelectorAll('a[href]')).map(a => a.href).filter(h => /carfax\\.com|autocheck\\.com/i.test(h)).slice(0, 50);
  const late = i => ['data-src', 'data-lazy', 'data-lazy-src', 'data-original'].map(a => i.getAttribute(a)).find(v => v && !v.startsWith('data:')) || '';
  const away = i => { const a = i.closest('a[href]'); if (!a || !/^http/.test(a.href)) return false; const u = new URL(a.href); return !(u.origin + u.pathname).startsWith(location.origin + location.pathname) && !/\\.(jpe?g|png|webp|avif)$|\\b(photos?|gallery|images?)\\b/i.test(u.pathname); };
  const more = Array.from(document.querySelectorAll('h1,h2,h3,h4,h5')).find(h => /^\\s*(similar|related|recommended|you (may|might) also|more (cars|vehicles|from|like)|other (cars|vehicles)|recently viewed)\\b/i.test(h.innerText || ''));
  const below = i => !!more && !!(more.compareDocumentPosition(i) & Node.DOCUMENT_POSITION_FOLLOWING);
  const imgs = Array.from(document.images).slice(0, 400).map(i => ({ src: i.currentSrc || i.src || '', w: i.naturalWidth || 0, srcset: i.getAttribute('srcset') || '', data: late(i), other: away(i) || below(i) }));
  return { text: b.slice(0, 100000), links, imgs, final: location.href };
}"""


def page_word(page: dict) -> str:
    """How a check that ended on its page is noted: a page that refused was never "read" (Dec 31: two bot checks)."""
    why = page.get("error")
    return f"Its page couldn't be read ({why})" if why else "Its page was read, and what it says is counted"


def gather_request(got) -> dict | None:
    """The listing VinVerdict wants read before its deep check ({"url", "key", "search"}), or None: an answer with a result, an
    error, or one from a VinVerdict that doesn't know the handshake (no "gather"), all handled as before."""
    if not isinstance(got, dict) or "error" in got or got.get("result"):
        return None
    g = got.get("gather")
    if not isinstance(g, dict) or not web_url(g.get("url")):
        return None
    return {"url": g["url"], "key": g["key"] if isinstance(g.get("key"), str) else listing_key(g["url"]), **({"search": g["search"]} if isinstance(g.get("search"), int) else {})}


def web_url(url, https_only: bool = False) -> bool:
    """An http(s) address with a host and no login in it (never file:, javascript: or data:)."""
    if not isinstance(url, str):
        return False
    try:
        u = urllib.parse.urlsplit(url.strip())
    except ValueError:
        return False
    return u.scheme in (("https",) if https_only else ("https", "http")) and bool(u.hostname) and not u.username and not u.password


def cap_text(text, n: int = DEEP_TEXT_MAX) -> str:
    """The page's words, line by line, without blank lines or runs of spaces, at most n characters. The lines stay: they're
    how VinVerdict tells this car from the "Similar vehicles" under it (joined, another car's "1 accident" was this one's)."""
    return "\n".join(x for x in (" ".join(line.split()) for line in str(text or "").splitlines()) if x)[:n]


def report_links(hrefs, n: int = DEEP_LINKS) -> list[str]:
    """The page's links to a Carfax or AutoCheck report (a dealer's free history report), https only, each once."""
    out = []
    for h in hrefs or []:
        if not web_url(h, https_only=True):
            continue
        host = (urllib.parse.urlsplit(h.strip()).hostname or "").lower()
        if any(host == d or host.endswith("." + d) for d in REPORT_HOSTS) and h.strip() not in out:
            out.append(h.strip())
        if len(out) >= n:
            break
    return out


def srcset_largest(srcset: str) -> tuple[str, int]:
    """The biggest picture a srcset offers and its width ("a.jpg 640w, b.jpg 1600w" -> ("b.jpg", 1600)); ("", 0) when
    it names no widths (an "x" list: its last is the biggest)."""
    best, w = "", 0
    last = ""
    for part in str(srcset or "").split(","):
        bits = part.strip().split()
        if not bits:
            continue
        last = bits[0]
        m = re.fullmatch(r"(\d+)w", bits[1]) if len(bits) > 1 else None
        if m and int(m.group(1)) > w:
            best, w = bits[0], int(m.group(1))
    return (best, w) if best else (last, 0)


# A picture that isn't of the car, by its file's own address: the dealer's logo, a badge, a stand-in.
NOT_A_PHOTO = re.compile(r"(?:^|[/_.-])(?:(?:dealer)?logo|placeholder|no[-_]?(?:image|photo)|(?:photo|image)s?[-_]?coming[-_]?soon|coming[-_]?soon|badge|sprite|icon)s?(?=[/_.-]|$)", re.I)


def pick_photos(imgs, base: str, min_w: int = DEEP_PHOTO_MIN_W, unsure: set | None = None) -> list[str]:
    """
    The listing's gallery photos, in page order, each address once: images at least min_w px wide (as loaded, or as their
    srcset says), the biggest version each offers. One that loads late shows a stand-in until someone scrolls to it: its
    own address is taken and the stand-in never (Dec 27: of a dealer's 36 photos the check got one, with the dealer's
    logo and a drawing of a sports car). How big those are isn't known yet: they're put in `unsure`. Other cars'
    pictures, logos and stand-ins are left out.
    """
    out, seen = [], set()
    rows = [i for i in imgs or [] if isinstance(i, dict) and not i.get("other")]
    standin = {i["src"] for i in rows if i.get("data") and i.get("src") and urllib.parse.urljoin(base, str(i["data"])) != i["src"]}
    for i in rows:
        late = i.get("data") if isinstance(i.get("data"), str) and (not i.get("src") or i["src"] in standin) else ""
        if late:
            u = urllib.parse.urljoin(base, late.strip()).split("#")[0]
            if web_url(u) and u not in seen and not NOT_A_PHOTO.search(urllib.parse.urlsplit(u).path):
                seen.add(u)
                out.append(u)
                if unsure is not None:
                    unsure.add(u)
            continue
        if i.get("src") in standin:
            continue
        big, sw = srcset_largest(i.get("srcset") or "")
        try:
            w = max(int(i.get("w") or 0), sw)
        except (TypeError, ValueError):
            w = sw
        u = big or i.get("src") or i.get("data") or ""
        if w < min_w or not isinstance(u, str) or not u:
            continue
        u = urllib.parse.urljoin(base, u.strip()).split("#")[0]
        if not web_url(u) or u in seen or NOT_A_PHOTO.search(urllib.parse.urlsplit(u).path):
            continue
        seen.add(u)
        out.append(u)
    return out


def spread(urls: list[str], n: int = DEEP_PHOTOS) -> list[str]:
    """Which photos to try, best first: n spread evenly over the gallery (its first are all outside shots; the seats, the
    dashboard and the engine come later), then as many again for the ones that fail."""
    if len(urls) <= n:
        return list(urls)
    at = [round(k * (len(urls) - 1) / (n - 1)) for k in range(n)]
    return [urls[k] for k in at] + [u for k, u in enumerate(urls) if k not in at][:n]


def photo_ok(ctype, body, used: int = 0) -> bool:
    """A photo worth sending: a JPEG, PNG or WebP, not empty, at most 1.5 MB, and room left in the request for it."""
    kind = str(ctype or "").split(";")[0].strip().lower()
    return kind in DEEP_PHOTO_TYPES and 0 < len(body or b"") <= DEEP_PHOTO_BYTES and used + len(body) <= DEEP_PHOTOS_TOTAL


def fetch_photos(ctx, urls: list[str], end: float, unsure=frozenset(), took: list | None = None) -> list[str]:
    """Downloads the photos with the browser's own session (context.request: its cookies, as the page loaded them),
    base64 without a data: prefix. One try each; a failure is skipped, and so is a thumbnail among `unsure`; stops at
    DEEP_PHOTOS or the gather's end. `took` gets the addresses of the ones returned."""
    out, used = [], 0
    for u in urls:
        left = end - time.monotonic()
        if len(out) >= DEEP_PHOTOS or left < 2:
            break
        try:
            r = ctx.request.get(u, timeout=min(10000, left * 1000))
            if not r.ok:
                continue
            ctype, body = r.headers.get("content-type", ""), r.body()
        except Exception:
            continue
        if photo_ok(ctype, body, used) and not (u in unsure and len(body) < DEEP_THUMB_BYTES):
            used += len(body)
            if took is not None:
                took.append(u)
            out.append(base64.b64encode(body).decode("ascii"))
    return out


def photos_on_page(imgs, picked: list) -> int:
    """How many photos the page may have. 0 only when nothing on it could be one: a picture that hasn't loaded (no size
    yet) counts, so "this listing has no photos" is never said of a page whose photos just didn't load."""
    maybe = sum(1 for i in imgs or [] if isinstance(i, dict) and (not i.get("w") or i["w"] >= 200))
    return max(len(picked), maybe)


def page_dict(url: str, text, links, photos, error: str | None = None) -> dict:
    """What's sent back as "page": the words (capped), the report links, the photos; or, when the page couldn't be read,
    nothing of it and why."""
    if error:
        return {"url": url, "text": "", "links": [], "photos": [], "error": str(error)[:120]}
    return {"url": url, "text": cap_text(text), "links": report_links(links), "photos": [p for p in photos or [] if isinstance(p, str)][:DEEP_PHOTOS]}


def map_point(page, url: str) -> list | None:
    """A Craigslist post's map point (its text has no state, so no distance otherwise)."""
    if "craigslist.org" not in url:
        return None
    g = page.evaluate("() => { const m = document.querySelector('#map[data-latitude]'); return m ? [Number(m.dataset.latitude), Number(m.dataset.longitude)] : null }")
    return g if isinstance(g, list) and len(g) == 2 else None


def gather_page(win, status, url: str, walled: set[str], budget: float = DEEP_GATHER_SECONDS) -> dict:
    """
    Reads the deep check's listing in the run's browser (its profile and session). A site whose bot check refused the
    browser earlier in the run isn't tried; a bot check, Facebook's log-in wall, an error page or an empty page sends why
    instead of the page. Nothing is solved or got around. "read" is for this PC (page_read), never sent with the page:
    "evidence", what opening it showed (for Still listed?), and "item", the page for its search, only when the browser
    ended up on this same listing.
    """
    def why_not(why: str, ev: dict | None = None) -> dict:
        return {**page_dict(url, "", [], [], why), "read": {"evidence": {"url": url, "expect": {}, **(ev or {"error": why})}}}

    if not web_url(url):
        return page_dict(str(url)[:300], "", [], [], "not a web address")
    if page_closed(url):
        return page_dict(url, "", [], [], "its site asks automated visitors not to open it")
    site = listing_site(url)
    if site in walled:
        return page_dict(url, "", [], [], "the site's bot check refused the browser earlier this run")
    status.say("Reading the deep check car's page", "Its whole listing and photos, for VinVerdict's buyer's report", 0.97)
    pause()
    end = time.monotonic() + budget
    try:
        page = win.alive()
        resp = page.goto(url, wait_until="domcontentloaded", timeout=30000)
        win.fit(force=True)
        win.wait(4000)
        final = page.url
        if bot_wall(page):
            walled.add(site)
            return why_not("a bot check")
        if resp is not None and resp.status >= 400:
            if resp.status in (403, 429):  # refusing this browser, whatever its page says: not asked again this run
                walled.add(site)
            return why_not(f"the page answered {resp.status}", {"status": resp.status, "final": final})
        if on_site(final, "facebook.com") and ("/login" in final or "checkpoint" in final):
            return why_not("a log-in wall")
        if on_site(final, "facebook.com"):
            expand_fb(page, win.wait)
        history = read_history(page, win.wait, url)
        if on_site(url, "truecar.com"):
            print(f"  History section {'read' if history else 'not shown'}: {url}")
        read_at = time.time()
        got = page.evaluate(READ_DEEP)
        ev = page.evaluate(READ_LISTING)
        point = map_point(page, url)
    except Exception as e:
        return why_not(f"couldn't load the page ({str(e)[:60]})")
    if not isinstance(got, dict) or not cap_text(got.get("text")):
        return why_not("an empty page")
    read = {"evidence": {"url": url, "status": resp.status if resp is not None else None, "expect": {}, **(ev if isinstance(ev, dict) else {})}}
    if listing_key(got.get("final") or final) == listing_key(url):
        read["item"] = {"u": url, "t": with_history(history, got["text"]), "p": 1, "read_at": read_at, **({"g": point} if point else {})}
    unsure, took = set(), []
    picked = pick_photos(got.get("imgs"), got.get("final") or url, unsure=unsure)
    shots = fetch_photos(win.ctx, spread(picked), end, unsure, took)
    # In the gallery's order, with each one's place in it ("photo 26"), so he can find it on the page.
    pairs = sorted((picked.index(u) + 1, shot) for u, shot in zip(took, shots))
    return {**page_dict(url, got.get("text"), got.get("links"), [s for _, s in pairs]), "photo_at": [k for k, _ in pairs], "photos_found": photos_on_page(got.get("imgs"), picked), "read": read}


def deep_report_line(result: dict, report) -> str | None:
    """The log's line for a deep check's buyer's report: the car and its call in words (no link: it's on the Deep
    checks page). None when the answer has no report."""
    if not isinstance(report, dict) or not isinstance(report.get("callText"), str) or not report["callText"].strip():
        return None
    call = " ".join(report["callText"].split())[:200]
    name = str(result.get("name") or "").strip() if isinstance(result, dict) else ""
    said = call if not name or call.startswith(name) else f"{name}: {call}"
    return f"Deep report: {said} (on VinVerdict's Deep checks page)"


# Still listed? (Amogh 2026-12-17: Best so far showed cars taken down or sold.) Each run re-opens a few of the current
# Best so far cars' listings (VinVerdict picks them: never checked first, then confirmed longest ago), inside the run's
# listing budget and never on a site that refused the browser this run, and sends what each page showed. VinVerdict
# reads it (lib/searches/listed): gone only on positive evidence (a 404, the site's own removed or sold words on the
# listing's page); a bot check, a log-in wall, a timeout or an empty page is "couldn't check" and keeps the car. The
# answers are kept here (state["listed"], one entry per listing) and ride along with every request and run report.
RECHECKS_PER_RUN = int(os.environ.get("VV_RECHECK", "12"))
LISTED_KEEP_DAYS = {"gone": 120, "listed": 45, "unknown": 45}
# What a listing page shows, for VinVerdict to read: its title, first heading, main block (the listing itself on the
# big sites and Facebook; the whole page elsewhere), the page's length and where the browser ended up.
READ_LISTING = """() => {
  const m = document.querySelector('main, [role="main"]');
  const h = document.querySelector('h1');
  const b = document.body ? document.body.innerText : '';
  return { title: document.title || '', h1: h ? h.innerText.slice(0, 300) : '', main: (m ? m.innerText : b).slice(0, 5000), n: b.length, final: location.href };
}"""


def iso_seconds(s) -> float | None:
    """An ISO time ("2026-12-17T17:45:00.000Z") in seconds, or None."""
    try:
        from datetime import datetime
        return datetime.fromisoformat(str(s).replace("Z", "+00:00")).timestamp()
    except (TypeError, ValueError):
        return None


def on_site(url: str, site: str) -> bool:
    """Whether a link is on this site or a subdomain of it, not one that only mentions its name."""
    try:
        host = (urllib.parse.urlsplit(url or "").hostname or "").lower()
    except ValueError:
        return False
    return host == site or host.endswith("." + site)


def listing_site(url: str) -> str:
    """The site a listing is on, by the names the run's bot-check memory uses ("facebook", "craigslist", "autotrader")."""
    host = (urllib.parse.urlsplit(url or "").hostname or "").lower()
    if on_site(url, "craigslist.org"):
        return "craigslist"
    parts = host.removeprefix("www.").split(".")
    return parts[-2] if len(parts) >= 2 else host


def listed_prune(state: dict, now: float | None = None) -> None:
    """Forget old checks: a listing seen gone after 120 days, any other after 45."""
    now = time.time() if now is None else now
    keep = {}
    for k, v in (state.get("listed") or {}).items():
        t = iso_seconds(v.get("at")) if isinstance(v, dict) else None
        if t is not None and now - t < LISTED_KEEP_DAYS.get(v.get("state"), 45) * 86400:
            keep[k] = v
    state["listed"] = keep


def listed_out(state: dict, gone_only: bool = False, n: int = 150) -> list[dict]:
    """The ledger as sent: gone listings first, then the newest checks, about n."""
    rows = [v for v in (state.get("listed") or {}).values() if isinstance(v, dict) and isinstance(v.get("url"), str)]
    if gone_only:
        rows = [v for v in rows if v.get("state") == "gone"]
    rows.sort(key=lambda v: -(iso_seconds(v.get("at")) or 0))
    gone = [v for v in rows if v.get("state") == "gone"][:n]
    # The gone ones never push out every page still up: what those showed (a price, when) keeps a car on the board.
    return gone + [v for v in rows if v.get("state") != "gone"][:max(n - len(gone), 50)]


def recheck_plan(cfg: dict, state: dict, walled: set[str], n: int) -> list[dict]:
    """The listings to re-open this run (VinVerdict's list), none on a site that refused the browser this run."""
    if n < 1:
        return []
    try:
        got = api(cfg, {"op": "listed_plan", "max": min(12, n + 6), "listed": listed_out(state, n=600)}, timeout=60)
    except OSError as e:
        print("Still listed?: VinVerdict didn't answer:", str(e)[:80])
        return []
    if "error" in got:
        if got["error"] != "Unknown request.":
            print("Still listed?:", got["error"])
        return []
    items = [x for x in got.get("items") or [] if isinstance(x, dict) and isinstance(x.get("url"), str)]
    ok = lambda u: listing_site(u) not in walled and not page_closed(u)  # noqa: E731
    rows = [x for x in items if ok(x["url"])][:n]
    # The night check's own sample, inside the same number of pages: up to 3 a run, after the first ones on the list.
    more = NIGHT.wanted({listing_key(x["url"]) for x in rows}, ok, listing_key, min(nightly_audit.OPENS_A_RUN, n // 2))
    return rows[:n - len(more)] + more


def recheck_listings(win, status, items: list[dict], walled: set[str], send=None) -> list[dict]:
    """Opens each listing and takes what its page shows (or why it couldn't: never evidence it's gone). A site whose bot
    check refuses one waits for the next run; nothing is ever clicked, and Facebook stays logged out."""
    out = []
    for k, x in enumerate(items, 1):
        u = x["url"]
        site = listing_site(u)
        if site in walled:
            continue
        status.say(f"Is it still listed? {k} of {len(items)}", "Re-opening a Best so far car's listing to see it's still there", 0.95)
        pause()
        ev = {"url": u, "expect": x.get("expect") if isinstance(x.get("expect"), dict) else {}}
        try:
            page = win.alive()
            resp = page.goto(u, wait_until="domcontentloaded", timeout=45000)
            win.fit(force=True)
            win.wait(4000)
            ev["status"] = resp.status if resp is not None else None
            if bot_wall(page):
                ev["error"] = "a bot check"
                walled.add(site)
            else:
                ev.update(page.evaluate(READ_LISTING))
                # A car that lacks only its history (lib/searches/listed-plan `historyReads`): the page is sent like any
                # listing the run opens, so what it shows (or doesn't) is judged by the same reader.
                if x.get("read") == "history" and isinstance(x.get("search"), int) and send is not None:
                    history = read_history(page, win.wait, u)
                    print(f"  History section {'read' if history else 'not shown'}: {u}")
                    send(x["search"], {"u": u, "t": with_history(history, page.evaluate("() => document.body.innerText")), "p": 1, "read_at": time.time()})
                # A car that lacks its VIN (`read` "page"): its page is sent the same way. Not when the browser ended up
                # on another address (a sold listing that leads to a page of other cars).
                elif x.get("read") == "page" and isinstance(x.get("search"), int) and send is not None and listing_key(ev.get("final") or "") == listing_key(u):
                    send(x["search"], {"u": u, "t": page.evaluate("() => document.body.innerText"), "p": 1, "read_at": time.time()})
                    print(f"  Page read for its VIN: {u}")
        except Exception as e:
            ev["error"] = f"couldn't load the page ({str(e)[:60]})"
        out.append(ev)
    return out


def send_checks(cfg: dict, state: dict, checks: list[dict], only: tuple | None = None, quiet: bool = False) -> list[dict]:
    """What each re-opened page showed, read by VinVerdict, kept in the ledger. VinVerdict unreachable: nothing changes.
    `only`: the answers to keep ("gone", "listed"); `quiet`: no line of totals. Returns the entries kept."""
    if not checks:
        return []
    NIGHT.keep_pages(checks, listing_key, time.time())
    try:
        got = api(cfg, {"op": "listed", "checks": checks, "listed": listed_out(state, n=600)}, timeout=60)
    except OSError as e:
        print("Still listed?: not read (VinVerdict didn't answer):", str(e)[:80])
        return []
    if "error" in got:
        print("Still listed?: not read:", got["error"])
        return []
    kept = []
    ledger = state.setdefault("listed", {})
    said = {"listed": 0, "gone": 0, "unknown": 0}
    for e in got.get("entries") or []:
        if not isinstance(e, dict) or not isinstance(e.get("key"), str) or not isinstance(e.get("url"), str) or (only and e.get("state") not in only):
            continue
        was = ledger.get(e["key"], {})
        ledger[e["key"]] = e
        kept.append(e)
        said[e.get("state", "unknown")] = said.get(e.get("state", "unknown"), 0) + 1
        if e.get("state") == "gone" and was.get("state") != "gone":
            print(f"  Taken down: {e['url']} ({e.get('signal')})")
        elif e.get("state") == "unknown":
            print(f"  Couldn't check: {e['url']} ({e.get('why')}); the car stays")
    if not quiet:
        print(f"Still listed?: {len(checks)} checked: {said['listed']} still listed, {said['gone']} gone, {said['unknown']} couldn't check.")
    return kept


RUN_FITS_READ = 400  # as many of a run's listings as VinVerdict reviews (lib/searches/collector-run cleanFits)


def wide_reach(x: dict) -> tuple[str, int]:
    """How Craigslist's 1,000-mile pages did against its areas' own, for one search, and how many cars they missed: 0 unless
    all six were read and it's more than the odd post that came or went in between."""
    wide, area = x["wide"], x["area"]
    if not x["pages"]:
        return "", 0
    missed = len(area - wide)
    said = f"Craigslist's {len(x['pages'])} wide pages had {len(wide)} cars, {len(wide - area)} of them on none of the area pages read; the area pages had {missed} the wide ones didn't."
    return said, missed if len(x["pages"]) == len(pj.WIDE) and not x.get("cut") and missed >= 3 and missed * 10 > len(area) else 0


ROWS_SENT = 300  # what VinVerdict keeps of a run's pages (collector-run.ts PAGES_KEPT)


def rows_to_send(rows: list[dict], most: int = ROWS_SENT) -> list[dict]:
    """A run's pages for its report, in their order. Of more than fit, the plain Craigslist areas that read well go first: what
    was refused or failed, and every other site, always gets there."""
    if len(rows) <= most:
        return rows
    dull = lambda r: not r.get("error") and (urllib.parse.urlsplit(str(r.get("url"))).hostname or "").endswith(".craigslist.org")  # noqa: E731
    keep = set(sorted(range(len(rows)), key=lambda i: (not rows[i].get("error"), dull(rows[i]), i))[:most])
    return [r for i, r in enumerate(rows) if i in keep]


def send_run(cfg: dict, rows: list[dict], deals: dict, base: str, since: str, deep: list[dict] | None = None, state: dict | None = None, kind: str | None = None, coverage: dict | None = None, token: int | None = None) -> set[str] | None:
    """
    The run's report to VinVerdict, shown on the Auto search page ("Last collector run": every listing checked and
    sorted). VinVerdict answers with the run's phone notes, worked out from the whole run's review: a Strong candidate
    or a verified Great deal goes to the phone now, the rest waits for the 12 PM digest (Amogh, 2026-12-12). A failure
    here never stops the run's own results. Returns the listings (by listing_key) the whole run's review left out, the
    deep check said to skip or the board wouldn't recommend, so the run's "good deal" notices leave them out too; None
    when VinVerdict didn't review the run (then nothing may be called a good deal). A good deal that wasn't among the
    listings it reviewed is held back too. `kind` "work": a run between the searches (run_work). The work list goes with
    it, and comes back with which picks the phone was told of, so none is said twice.
    """
    report = {
        "pages": [{"search": r["search"], "searchId": r["searchId"], "where": r["where"], "url": r["url"], "read": r["read"], "fit": r["fit"], "new": r["new"], **({"error": str(r["error"])[:120]} if r.get("error") else {})} for r in rows_to_send(rows)],
        "fits": run_fits(rows),
        "deals": len(deals),
        "deep": deep or [],
        "listed": listed_out(state or {}, n=250 if coverage else 150),
        "reports": kept_reports(state or {}),
        **({"kind": kind} if kind else {}),
        **({"coverage": coverage} if coverage else {}),
        **({"workCounts": state["work_counts"]} if state and isinstance(state.get("work_counts"), dict) else {}),
        # What could really be bought each day so far (VinVerdict's lib/patient/history): it only passes through here.
        **({"choices": state["choices"][-120:]} if state and isinstance(state.get("choices"), list) else {}),
        **NIGHT.for_report(),
    }
    # What each search covered, in counts (coverage.py): a search's own report only.
    covered_lanes = COVER.so_far() if COVER and not kind else None
    if covered_lanes:
        report["lanes"] = covered_lanes
    if not report["pages"]:
        return None if deals else set()
    work = work_items(state or {})
    ask = {"op": "run", "report": report, "since": since, **({"work": work} if work else {})}
    got = api(cfg, {**ask, **({"token": token} if token else {})})
    if got.get("stale"):
        # The slot is another machine's now: its coverage is that machine's to say. His own searches' results still count.
        print("Nationwide search: another machine finished this slot, so only your own searches are reported.")
        got = api(cfg, {**ask, "report": {k: v for k, v in report.items() if k != "coverage"}})
    if "error" in got:
        print("Run report not saved on VinVerdict:", got["error"])
        return None
    mark_on_page(state or {}, got.get("reports"))
    if state is not None and isinstance(got.get("choices"), list) and got["choices"]:
        state["choices"] = got["choices"][-120:]
        save(STATE, state)
    if work and isinstance(got.get("work"), list) and got["work"]:
        work_keep(state, got["work"])
        save(STATE, state)
    if not isinstance(got.get("notDeals"), list):  # an older VinVerdict: nothing says which deals its review left out
        out = None
    else:
        read = {listing_key(f["url"]) for f in report["fits"][:RUN_FITS_READ]}
        out = {listing_key(u) for u in got["notDeals"] if isinstance(u, str)} | {k for k in (listing_key(d["url"]) for d in deals.values()) if k not in read}
    # The only cars this PC may call good deals: the ones the board names after the whole run's review (Dec 26). An older
    # VinVerdict doesn't say: then what's left after "notDeals".
    if isinstance(got.get("deals"), list):
        named = {d["url"]: d for d in got["deals"] if isinstance(d, dict) and isinstance(d.get("url"), str) and isinstance(d.get("price"), int) and d.get("tier") in ("great", "good")}
        waiting = len([d for d in deals.values() if d["url"] not in named])
        if waiting:
            print(f"  {waiting} new listing{'s' if waiting != 1 else ''} priced well, not announced: a check is missing or a problem was found (they're on your Auto search page)")
        deals.clear()
        deals.update(named)
    phone = got.get("phone")
    pushed = got.get("pushed")
    if isinstance(pushed, dict):
        # The installed VinVerdict app on his phone has them (Web Push, step 1 of "VinVerdict everywhere"): kept in its
        # inbox, sent now or at 7 AM / 12 PM by VinVerdict itself. No ntfy note, or he'd get each car twice.
        print(f"  Phone app: {pushed.get('added', 0)} new in Alerts, {pushed.get('sent', 0)} notification(s) sent now"
              f" to {pushed.get('devices', 0)} device(s)")
        return out
    if isinstance(phone, dict) and state is not None:
        phone_now(cfg, phone.get("urgent") or [], state, base)
        digest_add(state, phone.get("digest") or [])
        return out
    # A VinVerdict from before the phone notes (2026-12-12) sent one summary note, made without today's rules: not sent.
    if got.get("summary") and cfg.get("phone"):
        print("  Phone: nothing sent: this VinVerdict is an older version whose summary isn't checked by today's rules")
    return out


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
    print("Phone notifications from VinVerdict (free, no account):")
    print("  1. Install the free ntfy app on your phone (App Store or Google Play: 'ntfy').")
    print("  2. Open it, tap +, and subscribe to this topic (type it exactly; keep it private):")
    print(f"       {cfg['phone']}")
    print("  3. Leave 'Use another server' off (ntfy.sh). A test alert is on its way now.")
    ok = phone_send(cfg, {"title": "VinVerdict notifications are on", "message": "Right away: a Strong candidate from the deep check, or a Great deal with its VIN, clean title and no accident verified (silent 11 PM to 7 AM).\nAt 12 PM: one digest of the other cars worth a look.", "tags": ["car"]})
    print("Test alert sent." if ok else "Couldn't reach ntfy just now; alerts will still be tried on each run.")
    return 0


# ---- The nationwide search (tools/profile_jobs.py) ----------------------------------------------------------------
NATION_PAGES = int(os.environ.get("VV_PROFILE_PAGES", str(ALL)))
NATION_LISTINGS = int(os.environ.get("VV_PROFILE_LISTINGS", "400"))
NATION_SITE = {**SITE_NAME, "craigslist": "Craigslist", "facebook": "Facebook"}


def page_tried(state: dict, key: str, saved: bool) -> None:
    """A search page was read. `done` moves only once VinVerdict confirmed it kept the page's cards; a try that wasn't kept is counted apart."""
    tried = state.get("tried")
    if not isinstance(tried, dict):
        tried = state["tried"] = {}
    now = time.time()
    if saved:
        state["done"][key] = now
        tried.pop(key, None)
    else:
        tried[key] = {"at": now, "n": (tried.get(key) or {}).get("n", 0) + 1}


# A page that showed cars this many times in a row, none of which fit his search, waits this much longer for its next turn.
NONE_FIT, NONE_FIT_WAIT = 6, 18 * 3600


def page_fit(state: dict, key: str, read: int, fit: int) -> None:
    """Counts a page's reads in a row that had cards and no car for him. One that fits puts it back in the usual line. A page without cards says nothing about that."""
    none = state.get("none_fit")
    if not isinstance(none, dict):
        none = state["none_fit"] = {}
    if fit:
        none.pop(key, None)
    elif read:
        none[key] = none.get(key, 0) + 1 if isinstance(none.get(key, 0), int) else 1


def page_due(state: dict, key: str) -> float:
    """`page_turn`, and later for a page that never has a car for him (Carvana's takes no filters: 1,008 cars in 42 reads, none fit). It's still read about once a day."""
    none = state.get("none_fit")
    n = none.get(key) if isinstance(none, dict) else 0
    return page_turn(state, key) + (NONE_FIT_WAIT if isinstance(n, int) and n >= NONE_FIT else 0)


def page_turn(state: dict, key: str) -> float:
    """What a page's place in line goes by: when it was last kept. One that wasn't kept is first again in the next run; from the second time in a row it takes its turn like the others."""
    x = (state.get("tried") or {}).get(key) if isinstance(state.get("tried"), dict) else None
    return max(state["done"].get(key, 0), x["at"] if isinstance(x, dict) and x.get("n", 0) >= 2 else 0)


def no_car(s: dict) -> bool:
    """The nationwide search's marker, which names no car: never searched like the others, whatever VinVerdict sent with it."""
    return str(s.get("make", "")).strip().lower() == "any" and str(s.get("model", "")).strip().lower() == "nationwide sedan"


def nation_start(cfg: dict, state: dict, marker: dict | None):
    """The slot's claim and the run's turns; (None, slot) when it's off or another machine has the slot."""
    if not marker:
        return None, pj.Slot(lambda body: {}, {})
    slot = pj.Slot(lambda body: api(cfg, body, timeout=30), state)
    if not slot.claim():
        print(f"Nationwide search: not this run. {slot.note}")
        return None, slot
    if slot.token is None:
        print(f"Nationwide search: {slot.note}")
    nation = pj.Turns(state, marker["profile"], time.time(), NATION_PAGES, slot.id, pool=marker["profile"].get("overs") is True)
    nation.pool = pj.Pool(load(POOL, None)) if nation.pool_room else None
    print(f"Nationwide search for the {slot.id} slot: {len(nation.todo)} pages of {len(nation.all)} searches, the ones that waited longest first.")
    low = nation.lane(time.time())
    if low:
        print(f"  Budget lane (up to ${low['max']:,}): " + (f"{low['jobs']['planned']} of those pages." if low["jobs"]["planned"] else f"none this run: every source of it asked to be left alone, the first one until {low['nextRetry'] or 'a later run'}."))
    save(STATE, state)
    return nation, slot


def nation_spare(nation, marker: dict | None, walled: set[str]) -> list[tuple]:
    """One more budget page for the run when none of its planned ones could be read and another source may answer."""
    job = nation.spare(time.time(), walled) if nation else None
    return nation_pages(nation, marker, [job]) if job else []


def nation_pages(nation, marker: dict | None, jobs: list | None = None) -> list[tuple]:
    zip_ = (marker or {}).get("zip") or "66952"
    out = []
    for job in (jobs if jobs is not None else nation.todo if nation else []):
        job = nation.query(job)
        out.append(({"id": marker["id"], "name": marker.get("name") or "Nationwide search", "make": "", "model": "", "job": job}, job["kind"], job["hub"], pj.url_of(job, zip_)))
    return out


def nation_take(cfg: dict, state: dict, marker: dict, nation, slot, job: dict, items: list[dict], report: list[dict], photos=None, end: str | None = None) -> None:
    """One page's cars to VinVerdict, the cheapest first, with how many new ones it may keep. `end`: how the reading of its list ended (Turns.read)."""
    now = time.time()
    seen = {listing_key(x) for x in state["seen"].get(str(marker["id"]), [])}
    cards = sorted((c for c in items if isinstance(c, dict) and isinstance(c.get("u"), str)), key=lambda c: pj.price_of(c.get("t") or ""))
    room, got, kept = nation.room_now(job), {"added": 0, "over": 0, "unread": 0, "out": {}, "opens": [], "maybe": []}, []
    for i in range(0, len(cards), 80):
        part = [{**c, "read_at": now, **({"o": 1} if listing_key(c["u"]) in seen else {})} for c in cards[i:i + 80]]
        r = api(cfg, {"op": "add", "search": marker["id"], "items": part, "room": max(0, room - got["added"]), **({"lane": job["lane"]} if job.get("lane") else {}), **slot.stamp()})
        if r.get("stale"):
            slot.lost()
        if r.get("error"):
            nation.failed(job, now, f"VinVerdict didn't save it ({str(r['error'])[:60]})")
            return
        got["added"] += r.get("added") or 0
        got["over"] += r.get("over") or 0
        got["unread"] += r.get("unread") or 0
        got["opens"] += r.get("opens") or []
        got["maybe"] += [u for u in r.get("maybe") or [] if isinstance(u, str)]
        for k, v in (r.get("out") or {}).items():
            got["out"][k] = got["out"].get(k, 0) + v
        kept += [u for u in r.get("kept") or [] if isinstance(u, str)]
        if nation.pool:
            mine = {c["u"]: c for c in part}
            mine.update({listing_key(u): c for u, c in mine.items()})
            for o in r.get("overs") or []:
                if isinstance(o, dict) and isinstance(o.get("u"), str) and (c := mine.get(o["u"]) or mine.get(listing_key(o["u"]))):
                    nation.pool.add(listing_key(o["u"]), c, o, now)
    if nation.pool:
        nation.pool.gone(listing_key(u) for u in kept)
    text = {listing_key(c["u"]): c.get("t") or "" for c in cards}
    got["opens"] = [{**o, **({"part": 1} if isinstance(o.get("u"), str) and pj.part_price(text.get(listing_key(o["u"]), ""), o.get("price")) else {})} for o in got["opens"] if isinstance(o, dict)]
    nation.read(job, now, len(items), got, end)
    nation.unpriced(cards, now)
    nation.unsaid(job, got["maybe"], now)
    nation.found(job, len(items), len(kept) + got["over"])
    if photos is not None:
        mine = {listing_key(u) for u in kept}
        photos.add([c for c in cards if listing_key(c["u"]) in mine])
    # One line a site in the run's report: its pages are counted in the report's coverage.
    row = next((r for r in report if r.get("nation") == job["site"]), None)
    if row is None:
        row = {"nation": job["site"], "search": marker.get("name") or "Nationwide search", "searchId": marker["id"], "where": NATION_SITE.get(job["site"], job["site"]), "url": None, "read": 0, "fit": 0, "new": 0, "error": None, "kept": []}
        report.append(row)
    label = {listing_key(c["u"]): card_label(c.get("t") or "") for c in cards}
    share = {o["u"]: o["price"] / nation.asks.get(o.get("k") or "", 0) for o in got["opens"] if isinstance(o, dict) and isinstance(o.get("u"), str) and isinstance(o.get("price"), (int, float)) and nation.asks.get(o.get("k") or "")}
    row["read"] += len(items)
    row["fit"] += len(kept)
    row["new"] += got["added"]
    row["kept"] += [{"url": u, "label": label.get(listing_key(u)) or u, "share": share.get(u, 0.9)} for u in kept]
    print(f"Nationwide search: {NATION_SITE.get(job['site'], job['site'])} {job['hub']} {job['q']['id']}: {len(items)} read, {len(kept)} fit, {got['added']} new" + (f", {got['over']} over this run's room" if got["over"] else ""))


def nation_best(cfg: dict, state: dict, marker: dict | None, nation, slot, photos=None) -> int:
    """After the run's pages: the room that's left goes to the best of every car read that found none, this run's and the last days'."""
    if not nation or not nation.pool:
        return 0
    now, room, added = time.time(), nation.pool_room + nation.room, 0
    line = nation.pool.best(nation.asks, now)
    waiting, kept = len(line), []
    while line and room > 0:
        keys, line = line[:min(80, room)], line[min(80, room):]
        part = [{**nation.pool.cars[k]["c"], "read_at": nation.pool.cars[k]["at"]} for k in keys]
        r = api(cfg, {"op": "add", "search": marker["id"], "items": part, "room": len(part), **slot.stamp()})
        if r.get("stale"):
            slot.lost()
        if r.get("error"):
            print(f"Nationwide search: the best of the cars without room weren't saved ({str(r['error'])[:60]}); they wait for the next run")
            break
        n = r.get("added") or 0
        # What VinVerdict took, had already or ruled out is answered: none of it waits any longer.
        nation.pool.gone(keys)
        added, room = added + n, room - n
        nation.offer({"kind": "web"}, [o for o in r.get("opens") or [] if isinstance(o, dict)], now)
        kept += [c for c in part if c["u"] in set(r.get("kept") or [])]
    if photos is not None:
        photos.add(kept)
    nation.pool_room, nation.room = 0, max(0, room)
    nation.cars["saved"] += added
    nation.cars["noRoom"] = max(0, nation.cars["noRoom"] - added)
    save(POOL, nation.pool.kept())
    print(f"Nationwide search: of {waiting} cars that fit and had no room, the {added} best for their price and miles were saved; {len(nation.pool.cars)} wait.")
    return added


def nation_opens(nation, marker: dict | None, state: dict, walled: set[str], taken: set[str]) -> list[tuple[dict, str]]:
    """Its listings to open, on top of the other searches' own: the best priced and, always, some of the oldest in line."""
    if not nation:
        return []
    opened = {listing_key(x) for x in state["seen"].get(str(marker["id"]), [])} | taken
    return [(marker, u) for u in nation.to_open(time.time(), NATION_LISTINGS, opened, listing_key, skip=lambda u: listing_site(u) in walled, site_of=listing_site)]


def nation_end(nation, state: dict, report: list[dict], closed=()) -> dict | None:
    """Closes its part of the run, says it, and gives the report's coverage."""
    if not nation:
        return None
    now = time.time()
    covered = nation.coverage(now, closed)
    LIVE.models(nation.run.get("models") or {})
    print(nation.finish(now))
    rows = [r for r in report if r.get("nation")]
    # The run's report holds only so many cars: the best priced of these, after his other searches'. The rest are saved
    # all the same, and get their deep check from the board's own line.
    others = len({listing_key(k["url"]) for r in report if not r.get("nation") for k in r.get("kept") or []})
    # Each car once: the wide pages overlap, and one on four of them took four of the report's places.
    every = list({listing_key(k["url"]): k for k in sorted((k for r in rows for k in r["kept"]), key=lambda k: k["share"], reverse=True)}.values())[::-1]
    keep = {id(k) for k in every[:max(0, RUN_FITS_READ - others)]}
    if len(every) > len(keep):
        print(f"  {len(every) - len(keep)} of its {len(every)} cars aren't listed in this run's report (they're saved, and in line like the others).")
    why = {s["id"]: s for s in covered["sources"]}
    for r in rows:
        r["kept"] = [{"url": k["url"], "label": k["label"]} for k in r["kept"] if id(k) in keep]
        s = why.get(r["nation"]) or {}
        r["where"] = f"{r['where']} ({s.get('read', 0)} of {s.get('tried', 0)} pages)"
        r["error"] = s.get("why")
    for s in covered["sources"]:
        if s["tried"] and not any(r["nation"] == s["id"] for r in rows):
            report.append({"nation": s["id"], "search": "Nationwide search", "searchId": None, "where": f"{NATION_SITE.get(s['id'], s['id'])} (0 of {s['tried']} pages)", "url": None, "read": 0, "fit": 0, "new": 0, "error": s.get("why"), "kept": []})
    save(STATE, state)
    return covered


def run(view: str = "hidden") -> int:
    cfg = load(CONFIG, None)
    if not cfg or not cfg.get("key"):
        print("No collector key yet: make one on VinVerdict's Auto search page, then run --setup <key>.")
        return 2
    got = reach(cfg)
    if "error" in got:
        print("VinVerdict said:", got["error"])
        return 1
    searches = got.get("searches", [])
    # The nationwide search names no car: its own queries take turns (nation_start), and it's never searched like the others.
    marker = next((s for s in searches if isinstance(s.get("profile"), dict)), None)
    searches = [s for s in searches if s is not marker and not no_car(s)]
    if not searches and not marker:
        print(got.get("note", "No active searches."))
        return 0
    try:
        script = api(cfg, {"op": "script"}).get("script")
    except OSError:
        script = None
    if not script:
        print("Couldn't get the collector's reader from VinVerdict.")
        return 1

    since = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    deals: dict[str, dict] = {}
    drops: dict[str, dict] = {}
    # The run's well-priced new cars (link -> its search): opened on their own page before they're announced (confirm_first).
    feed: dict[str, dict] = {}

    def keep(found, dropped=None, search: dict | None = None) -> None:
        # One entry per car: a reposted Craigslist car has a new address each time but the same VIN (Dec 11: one
        # Las Vegas dealer's Camry Hybrid was listed three times among the run's new deals).
        for d in found or []:
            k = f"vin:{d['vin'].upper()}" if isinstance(d.get("vin"), str) and d["vin"] else d["url"]
            # The same listing again (its page was opened since): the newer answer, even at a higher price.
            if k not in deals or d["price"] < deals[k]["price"] or d["url"] == deals[k]["url"]:
                deals[k] = d
            if search is not None and isinstance(d.get("url"), str):
                feed.setdefault(d["url"], search)
        # Price drops on cars you're working on (the tracker): the biggest drop seen for each car this run.
        for d in dropped or []:
            if d["url"] not in drops or d["drop"] > drops[d["url"]]["drop"]:
                drops[d["url"]] = d

    # The daily dealer and private-seller search (MarketCheck) for any search that's due: on VinVerdict's server,
    # inside the free quota, so Auto search stays fresh even when no one opens it.
    # Its finds go in the run's report like a page's, so the run card shows them and the deep check can pick them.
    dealer_pages: list[dict] = []
    # The listings seen gone (Still listed?), so a car taken down is never one of the run's deals or alerts.
    early_gone = listed_out(load(STATE, {}), gone_only=True, n=500)
    for s in searches:
        try:
            r = api(cfg, {"op": "dealers", "search": s["id"], "since": since, "listed": early_gone})
        except OSError as e:  # one slow answer never stops the run's own pages
            r = {"error": f"VinVerdict didn't answer ({str(e)[:60]})"}
        for x in r.get("searches", []):
            print(f"{x['name']}: dealers and private sellers: {x['note'] if x['ran'] else 'skipped (' + x['note'] + ')'}")
            keep(leads(x), x.get("drops"), next((q for q in searches if q.get("id") == x.get("search")), s))
            if x.get("ran"):
                kept = [k for k in x.get("kept") or [] if isinstance(k, dict) and isinstance(k.get("url"), str)]
                dealer_pages.append({"search": x["name"], "searchId": x["search"], "where": "Dealers MarketCheck", "url": None,
                                     "read": x.get("checked", 0), "fit": len(kept), "new": 0, "kept": [{"url": k["url"], "label": str(k.get("label") or k["url"])[:140]} for k in kept]})
        if "error" in r:
            print(f"{s['name']}: dealer search: {r['error']}")
    # Read the searches again: a search's first dealer run gives it its believable-price floor, which its Facebook and
    # Craigslist pages start at (the live run of 2026-12-11 read new searches before their first dealer run: no floor).
    try:
        again = api(cfg, {"op": "searches"}) if searches else {}
    except OSError:
        again = {}
    if again.get("searches"):
        searches = [s for s in again["searches"] if not no_car(s)]

    state = load(STATE, {"done": {}, "seen": {}})
    listed_prune(state)
    photos = PhotoMemory(cfg, state)
    # The browser's pages (the big sites and Facebook), stalest first, PAGES_PER_RUN of them. Craigslist's pages are
    # all read every run, without the browser (cl_static), so none of the browser's pages go to them.
    queue = (
        [(s, "web", site, site_url(s, site)) for s in searches for site in SITES]
        + [(s, "fb", hub, fb_url(s, hub)) for s in searches for hub in FB_HUBS]
    )
    mode = traverse_mode(cfg)
    turns = tv.Turns(PAGE_TURNS, save)
    if mode == "on":
        queue = with_parts(queue, turns)
    queue.sort(key=lambda x: page_due(state, f"{x[0]['id']}|{x[1]}|{x[2]}"))
    # All of them every run; the one read longest ago first, so if Craigslist stops answering midway it isn't always the same ones left.
    cl_pages = sorted(((s, "cl", site, cl_url(s, site)) for s in searches for site in [*(pj.WIDE if CL_SITES else ()), *CL_SITES, *CL_MORE]), key=lambda x: (x[2] not in pj.WIDE, page_turn(state, f"{x[0]['id']}|{x[1]}|{x[2]}")))
    his = cl_pages + queue[:PAGES_PER_RUN]
    # The market sampler's pages that waited longest (stale first), after the searches' own pages.
    market = market_queue(next((s.get("zip") for s in searches if s.get("zip")), None) or "08540")
    market.sort(key=lambda x: page_turn(state, f"{x[0]['id']}|{x[1]}|{x[2]}"))
    market = [m for m in market if site_of(m[1], m[2]) != "truecar"][:MARKET_PAGES]
    # The nationwide search's own pages, on top of the ones above: his other searches keep every page they had.
    nation, slot = nation_start(cfg, state, marker)
    national = nation_pages(nation, marker)
    todo = run_order(his, national, market, truecar_most(state))
    group = {id(x): "nationwide" for x in national} | {id(x): "market" for x in market}
    LIVE.knows([*searches, *([marker] if marker else [])])
    LIVE.planned([(group.get(id(x), "yours"), x[3]) for x in todo])

    budget = tv.Budget(EXTRA_PAGES, EXTRA_SECONDS, EXTRA_PAGES)
    budget.keep_for(turns.oldest_first([page_job(s, kind, hub, url).key for s, kind, hub, url in todo if tv.source_of(site_of(kind, hub)).a_turn > 1]))

    from playwright.sync_api import sync_playwright

    run_from = time.monotonic()
    added_total = 0
    market_total = 0
    opened = 0
    to_open: list[tuple[dict, str, float]] = []
    # What this run searched and found, for the report (REPORT): every search page with its link and counts, and the
    # listings that fit, with their links.
    report: list[dict] = list(dealer_pages)
    base = cfg.get("base", "https://vinverdict.vercel.app")
    # The strip above the corner browser saying what the run is doing (a shown run only).
    status = Status(corner()[1] if view == "corner" else None)
    fit_total = 0
    shown = view in ("corner", "full")
    where_of = lambda kind, hub: f"{'Facebook' if kind == 'fb' else 'Craigslist' if kind == 'cl' else 'Web'} {hub}"  # noqa: E731
    with sync_playwright() as p:
        # A real browser window (most listing sites refuse a hidden one): off-screen, or shown in the corner (--ask).
        win = Window(p, view, status)
        walled: set[str] = set()
        still_walled: list[str] = []
        slow = 0  # pages that didn't load in time and get a second try (retry_slow)
        cl_plain, cl_told = True, []
        cl_reach: dict[str, dict] = {}  # by search: what Craigslist's wide pages had, and its areas' own (wide_reach)
        # Pages a site's bot check refused, tried once more at the end of the run (retry_wall).
        again: list[tuple[dict, str, str, str]] = []
        # Facebook logged out (fb_logged_in): said once, and on each Facebook page of the report.
        fb_out = False

        told: set[str] = set()  # sites that said how long to leave them alone: not tried again at the end of the run

        reader = tv.Reader(lambda: win.page, lambda ms: win.wait(ms), script, log=page_log, wall=bot_wall, rest=pause, turns=turns, budget=budget, retry_after=pj.retry_after,
                           ident={"run": since, "slot": pj.slot_of(time.time()), "version": (COVER.base.get("version") if COVER else None) or "unknown"})

        def not_read(s: dict, kind: str, hub: str, url: str, stop: str, until: float | None = None) -> None:
            """A page nobody could read, in the record."""
            if mode != "off":
                reader.not_run(page_job(s, kind, hub, url), stop, until)

        def first_page(s: dict, kind: str, hub: str, url: str) -> str:
            """The address to open for a search: its first page, or the next one on a site read one page a turn."""
            at = reader.start_url(page_job(s, kind, hub, url)) if mode == "on" else url
            if at != url:
                LIVE.left(url, "its next page is read this turn")
            return at

        def plain_read(s: dict, hub: str, url: str, items: list[dict], named: list[dict], ok: bool) -> str:
            """Craigslist's plain page in the record. Returns how its list ended."""
            boxes = getattr(items, "boxes", len(items))
            priced = [c for c in named if pj.MONEY.search(c["t"])]
            skipped = {k: n for k, n in (("unrelated", len(items) - len(named)), ("no-price", len(named) - len(priced))) if n}
            twice = getattr(items, "twice", 0)
            rows = tv.plain_record(page_job(s, "cl", hub, url), boxes, priced, skipped, reader.ident, time.time(), "ok" if ok else "failed", max(0, boxes - len(items) - twice), twice)
            for r in rows if mode != "off" else []:
                page_log(r)
            return rows[-1]["state"]

        def read_on(s: dict, kind: str, hub: str, url: str, at: str, resp, keep_page) -> dict:
            """The open page's search read to its end or as far as it goes: each page handed to `keep_page` before the next."""
            reader.save = keep_page
            reader.settle, reader.still = (900, 3) if kind == "fb" else (650, 2)
            reader.behind_login = kind == "fb" and fb_out
            end = reader.read(page_job(s, kind, hub, url), at, resp.status if resp is not None else None, (resp.headers or {}).get("retry-after") if resp is not None else None)
            t = end["total"]
            size = f"{t['n']}{'+' if t['kind'] == 'capped' else ''}" if t["n"] is not None else "an unknown number"
            print(f"  {where_of(kind, hub)}: {end['distinct']} different cars of {size}, {end['pages']} page(s): {end['state']} ({end['stop']})")
            return end

        def turned_away(end: dict) -> bool:
            """The site stopped answering: what was read is kept, and its other pages wait."""
            return end["stop"] in tv.REFUSED and not (end["stop"] == "login" and end["distinct"] > 0)

        def deep_read(u: str) -> dict:
            nation_ok()  # a long line of deep checks mustn't let the slot's claim run out
            return gather_page(win, status, u, walled)

        def deep_send(sid: int, item: dict) -> dict:
            """A listing's page the run opened again, for its search."""
            return api(cfg, {"op": "add", "search": sid, "items": [item], "since": since, "listed": listed_out(state, gone_only=True, n=500), **slot.stamp(bool(marker) and sid == marker["id"])})

        def nation_ok() -> bool:
            """Whether this PC still has the nationwide search's slot (renewed as it goes)."""
            nonlocal nation
            if nation and not slot.tick(nation.mark(time.time())):
                print("Nationwide search: another machine took this slot over, so the rest of its pages are left.")
                nation = None
            return nation is not None

        def nation_page(s: dict, kind: str, hub: str, url: str) -> None:
            """One page of the nationwide search, read once: a refusal closes its site for the run and is waited out, never got around."""
            job, site = s["job"], site_of(kind, hub)
            if not nation_ok():
                return
            if site in walled or nation.resting(site, time.time()):
                not_read(s, kind, hub, url, "cooling-down", (state["profile"]["sources"].get(site) or {}).get("nextRetry"))
                LIVE.left(url, "its site is left alone for now")
                return  # left: first in line next time
            end = None
            try:
                if kind == "cl":
                    items, there = cl_whole(url)
                    boxes = getattr(items, "boxes", None)  # None: nobody counted
                    end = None if boxes is None else "partial" if boxes >= tv.SOURCES["craigslist"].cap else "end-unknown-total"
                    if not there:
                        nation.failed(job, time.time(), "not a results page")
                        return
                    time.sleep(random.uniform(1.5, 3.5))
                else:
                    page = win.alive()
                    at = first_page(s, kind, hub, url)
                    if "#" in url and page.url.split("#")[0] == url.split("#")[0]:
                        page.goto("about:blank")
                    resp = page.goto(at, wait_until="domcontentloaded", timeout=45000)
                    win.fit(force=True)
                    win.wait(9000 if kind == "web" else 5000)
                    code = resp.status if resp is not None else None
                    login = kind == "fb" and ("/login" in page.url or "checkpoint" in page.url)
                    if login or code in (401, 403, 429) or (bot_wall(page) and not wait_wall(page, win, status, site, shown)):
                        until = pj.retry_after((resp.headers or {}).get("retry-after") if resp is not None else None, time.time())
                        walled.add(site)
                        if until:
                            told.add(site)
                        nation.refused(job, time.time(), "asked to log in" if login else f"HTTP {code}" if code in (401, 403, 429) else "a bot check", until)
                        print(f"Nationwide search: {NATION_SITE.get(site, site)} refused; left alone until {pj.iso(state['profile']['sources'][site]['nextRetry'])}")
                        not_read(s, kind, hub, url, "login" if login or code == 401 else f"http-{code}" if code in (403, 429) else "blocked", state["profile"]["sources"][site]["nextRetry"])
                        return
                    if code is not None and code >= 400:
                        nation.failed(job, time.time(), f"HTTP {code}")
                        return
                    if mode == "on":
                        pages = 0

                        def keep_page(batch: list[dict]) -> bool:
                            """One page to VinVerdict. The search is one turn however many pages it has, so only the first counts as one."""
                            nonlocal pages
                            pages += 1
                            k, src = job["key"], nation.run["sources"].get(site) or {}
                            was = nation.m["cursor"].get(k), src.get("tried"), src.get("read")
                            nation_take(cfg, state, marker, nation, slot, job, batch, report, photos)
                            if nation.run["end"].get(k) == "failed":
                                return False
                            if pages > 1:
                                if was[0] is not None:
                                    nation.m["cursor"][k] = was[0]
                                nation.run["sources"][site].update(tried=was[1], read=was[2])
                            save(STATE, state)
                            return True

                        done = read_on(s, kind, hub, url, at, resp, keep_page)
                        if turned_away(done):
                            walled.add(site)
                            until = reader.until()
                            if until:
                                told.add(site)
                            if pages:
                                nation.run["ends"][job["key"]] = "partial"
                                nation.rest(site, time.time(), until)
                            else:
                                nation.refused(job, time.time(), done["stop"], until)
                            return
                        if pages:
                            nation.run["ends"][job["key"]] = done["state"] if done["state"] in ("complete", "end-unknown-total") else "partial"
                        elif done["state"] == "complete":  # the page itself says there are none
                            nation_take(cfg, state, marker, nation, slot, job, [], report, photos, end="complete")
                        if pages or done["state"] == "complete":
                            return
                        # Nothing read and no reason given: the old way has a look at the same open page.
                    load_all(page, win, kind)
                    if mode == "watch":
                        done = reader.watch(page_job(s, kind, hub, url))
                        end = done["state"] if done["state"] in ("complete", "end-unknown-total") else "partial"
                    items = collect_page(page, script)
                    if not items:
                        # An empty page may be a page that didn't load: never "no cars there".
                        nation.failed(job, time.time(), "showed no cars")
                        return
                nation_take(cfg, state, marker, nation, slot, job, items, report, photos, end=end)
                if kind == "cl":
                    plain_read(s, hub, url, items, items, nation.run["end"].get(job["key"]) != "failed")
                    if getattr(items, "refused", None):  # what came before the refusal is saved
                        raise items.refused
            except ClLimited as e:
                walled.add(site)
                nation.refused(job, time.time(), str(e), pj.retry_after(e.after, time.time()))
                not_read(s, kind, hub, url, {"HTTP 403": "http-403", "HTTP 429": "http-429"}.get(str(e), "blocked"), state["profile"]["sources"][site]["nextRetry"])
                print(f"Nationwide search: Craigslist refused ({e}); left alone until {pj.iso(state['profile']['sources'][site]['nextRetry'])}")
            except Exception as e:
                nation.failed(job, time.time(), f"{type(e).__name__}: {str(e)[:60]}")
            finally:
                save(STATE, state)

        # Craigslist asked to be left alone for a while: no search of his asks it again before that.
        if nation and nation.resting("craigslist", time.time()):
            walled.add("craigslist")
        # First what an earlier run left: a crash, or a turn that didn't come.
        work_first(cfg, state, walled, deep_read, deep_send)

        def take(s: dict, kind: str, hub: str, url: str, items: list[dict], more: bool = False) -> list[str]:
            """Sends one page's cards to VinVerdict (80 a call) and notes what fit, for the report and the opens.
            Returns the links of the cards that fit. `more`: a later page of a search already read this run."""
            nonlocal added_total, fit_total, market_total
            photos.add(items)
            items = [{**i, "read_at": time.time()} if isinstance(i, dict) else i for i in items]
            site = site_of(kind, hub)
            if str(s["id"]).startswith("market-"):
                kept_n = added_n = 0
                err = None
                for i in range(0, len(items), 80):
                    r = api(cfg, {"op": "market", "items": items[i:i + 80]})
                    kept_n += r.get("kept", 0) if isinstance(r.get("kept"), int) else 0
                    added_n += r.get("added", 0) if isinstance(r.get("added"), int) else 0
                    err = err or r.get("error")
                where = f"Market sampler: {where_of(kind, hub)} ({kept_n} kept, {added_n} new)"
                report.append({"search": s["name"], "searchId": None, "where": where, "url": url, "read": len(items), "fit": 0, "new": 0, "error": err, "kept": []})
                market_total += added_n
                page_tried(state, f"{s['id']}|{kind}|{hub}", not err)
                save(STATE, state)
                print(f"{s['name']}: {where}: {len(items)} read" + (f" ({err})" if err else ""))
                return []
            added = matched = 0
            kept: list[str] = []
            opens: list[dict] = []
            err = None
            for i in range(0, len(items), 80):
                r = api(cfg, {"op": "add", "search": s["id"], "items": items[i:i + 80], "since": since, "listed": listed_out(state, gone_only=True, n=500)})
                keep(leads(r), r.get("drops"), s)
                added += r.get("added", 0) if isinstance(r.get("added"), int) else 0
                matched += r.get("matched", 0) if isinstance(r.get("matched"), int) else 0
                kept += [u for u in (r.get("kept") or []) if isinstance(u, str)]
                ranked = [o for o in r.get("opens") or [] if isinstance(o, dict) and isinstance(o.get("u"), str)]
                opens += ranked or [{"u": u, "score": 1} for u in r.get("open", []) if isinstance(u, str)]
                err = err or r.get("error")
            page_tried(state, f"{s['id']}|{kind}|{hub}", not err)
            if not err and (matched or not more):
                page_fit(state, f"{s['id']}|{kind}|{hub}", len(items), matched)
            if kind == "fb" and fb_out:
                err = err or FB_LOGGED_OUT_PAGE
            added_total += added
            fit_total += matched
            label = {i.get("u"): card_label(i.get("t") or "") for i in items if isinstance(i, dict)}
            report.append({"search": s["name"], "searchId": s["id"], "where": where_of(kind, hub), "url": url,
                           "read": len(items), "fit": matched, "new": added, "error": err,
                           "kept": [{"url": u, "label": label.get(u) or label.get(u.rstrip("/")) or u} for u in kept]})
            print(f"{s['name']}: {where_of(kind, hub)}: {len(items)} read, {matched} fit, {added} new" + (f" ({err})" if err else ""))
            # Cards to open later (their miles, VIN and words aren't on a Facebook, Craigslist or OfferUp card; the
            # big sites' cards have all but the VIN, which `recheck_listings` reads for the well-priced): the ones that fit, ranked by the server, gathered from every page first.
            # An OfferUp card hides a rebuilt title and a dealer seller (Dec 11: a $8,999 2016 Camry Hybrid fit
            # from its card; its page says "Rebuilt title", sold by a verified dealer).
            if kind in ("fb", "cl") or site == "offerup":
                for o in opens:
                    to_open.append((s, o["u"], o.get("score") if isinstance(o.get("score"), (int, float)) else 1))
            save(STATE, state)
            return kept

        def walled_page(s: dict, kind: str, hub: str, url: str, final: bool) -> None:
            site = site_of(kind, hub)
            if final:
                report.append({"search": s["name"], "searchId": None if str(s["id"]).startswith("market-") else s["id"], "where": where_of(kind, hub), "url": url,
                               "read": 0, "fit": 0, "new": 0, "error": f"{BOT_WALL}{'' if site in NO_SECOND_TRY else ', also when tried again at the end of the run'}. {UNBLOCK_HINT}", "kept": []})
                state.setdefault("walls", {})[site] = time.time()
                still_walled.append(url)
            print(f"{s['name']}: {where_of(kind, hub)}: {BOT_WALL}" + ("; left for a later run" if site in NO_SECOND_TRY else "; still blocked when tried again" if final else "; trying it again at the end of the run"))

        def browse(s: dict, kind: str, hub: str, url: str, final: bool) -> None:
            nonlocal fb_out
            site = site_of(kind, hub)
            page = win.alive()
            if "#" in url and page.url.split("#")[0] == url.split("#")[0]:
                page.goto("about:blank")  # the same page with another fragment would only scroll, not search again
            at = first_page(s, kind, hub, url)
            resp = page.goto(at, wait_until="domcontentloaded", timeout=45000)
            win.fit(force=True)
            win.wait(9000 if kind == "web" else 5000)
            if kind == "fb" and ("/login" in page.url or "checkpoint" in page.url):
                print("Facebook asked to log in (it does at times when read logged out): Facebook is left for the next run.")
                state.setdefault("walls", {})["facebook"] = time.time()
                # Facebook's other pages wait for the next run. (Reassigning the list being looped over didn't stop
                # them: every Facebook page still loaded to the log-in wall, about 25 seconds each.)
                walled.add("facebook")
                not_read(s, kind, hub, url, "login")
                return
            if bot_wall(page) and not wait_wall(page, win, status, site, shown):
                # The site's other pages this run wait for the end too (each would be refused now).
                walled.add(site)
                last = final or site in NO_SECOND_TRY
                if not last:
                    again.append((s, kind, hub, url))
                walled_page(s, kind, hub, url, last)
                not_read(s, kind, hub, url, "blocked")
                return
            state.get("walls", {}).pop(site, None)
            if kind == "fb":
                try:
                    out = not fb_logged_in(page.context.cookies("https://www.facebook.com"))
                except Exception:
                    out = False
                if out:
                    # The phone agent says so ("Facebook blocked the last search run") and Unblock sites opens it.
                    state.setdefault("walls", {})["facebook"] = time.time()
                    if not fb_out:
                        print(FB_LOGGED_OUT)
                fb_out = fb_out or out
            if mode == "on":
                row = None

                def keep_page(batch: list[dict]) -> bool:
                    """One page to VinVerdict; every page of a search is one line of the report."""
                    nonlocal row
                    n = len(report)
                    take(s, kind, hub, url, batch, row is not None)
                    err = report[-1].get("error") if len(report) > n else None
                    row = merge_row(report, row, n)
                    return err in (None, "", FB_LOGGED_OUT_PAGE)

                end = read_on(s, kind, hub, url, at, resp, keep_page)
                if turned_away(end):
                    walled.add(site)
                    if reader.until():
                        told.add(site)  # it said how long to leave it alone: the nationwide search's pages too
                        if nation:
                            nation.rest(site, time.time(), reader.until())
                    if row is None:
                        last = final or site in NO_SECOND_TRY
                        if not last:
                            again.append((s, kind, hub, url))
                        walled_page(s, kind, hub, url, last)
                    return
                if row is not None:
                    return
                if end["state"] == "complete":  # the page itself says there are none
                    take(s, kind, hub, url, [])
                    return
                # Nothing read and no reason given: the old way has a look at the same open page.
            load_all(page, win, kind)
            if mode == "watch":
                reader.watch(page_job(s, kind, hub, url))
            items = collect_page(page, script)
            # A big site's page that read nothing failed to load rather than being empty (Dec 13, 9:18 PM: Autotrader's
            # nationwide 2013-2020 Camry Hybrid page read 0; the next runs read 24 to 30 there): tried once more at the
            # end of the run, as a page a bot check refused is.
            if kind == "web" and not items and not final:
                again.append((s, kind, hub, url))
                print(f"{s['name']}: {where_of(kind, hub)}: read nothing; trying it again at the end of the run")
                return
            take(s, kind, hub, url, items)

        for n, (s, kind, hub, url) in enumerate(todo, 1):
            site = site_of(kind, hub)
            if time.monotonic() - run_from > PAGES_MOST:
                LIVE.left(url, "the run's time is up")
                continue  # first in line next time
            if s.get("job"):
                if nation and site not in walled:
                    head, sub = watch_words(s, kind, hub)
                    status.say(head, f"{sub}   page {n} of {len(todo)}   {fit_total} fit so far", 0.8 * (n - 1) / max(1, len(todo)))
                    nation_page(s, kind, hub, url)
                    if kind != "cl":
                        pause()
                todo += nation_spare(nation, marker, walled)  # read by this same loop
                continue
            if site in walled:
                LIVE.left(url, "its site is left alone for now")
                if site == "craigslist" and marker:
                    continue  # it asked to be left alone: its pages wait for a later run, as the stalest
                if site in NO_SECOND_TRY:
                    walled_page(s, kind, hub, url, True)
                elif site != "facebook":
                    again.append((s, kind, hub, url))
                continue
            head, sub = watch_words(s, kind, hub)
            status.say(head, f"{sub}   page {n} of {len(todo)}   {fit_total} fit so far", 0.8 * (n - 1) / max(1, len(todo)))
            try:
                if kind == "cl" and cl_plain:
                    try:
                        if cl_told:
                            raise cl_told[0]
                        items, there = cl_whole(url)
                        if getattr(items, "refused", None):  # its next page isn't asked for
                            cl_told.append(items.refused)
                        if hub in pj.WIDE and not there:
                            LIVE.issue("filters-changed", "craigslist", f"{hub}: it no longer says it reaches {pj.WIDE_MILES} miles")
                    except ClLimited as e:
                        cl_plain = False
                        if nation:
                            # With the nationwide search on, a refusal is waited out, not taken to the browser.
                            walled.add("craigslist")
                            nation.rest("craigslist", time.time(), pj.retry_after(e.after, time.time()))
                            print(f"Craigslist refused the page reads ({e}): the rest of its pages wait for a later run.")
                            continue
                        print(f"Craigslist refused the plain page reads ({e}): the rest of its pages go through the browser.")
                        browse(s, kind, hub, url, False)
                        pause()
                        continue
                    # Craigslist's search also returns other cars (an Audi A4 and a Prius Prime for "Camry hybrid"):
                    # only cards whose title names the model go to VinVerdict.
                    word = str(s.get("model", "")).lower()
                    named = [c for c in items if word and word in c["t"].split("\n")[0].lower()]
                    if len(named) < len(items):
                        print(f"  {where_of(kind, hub)}: {len(items)} on the page, {len(named)} name the {s.get('model')}")
                    kept = take(s, kind, hub, url, named)
                    cl_reach.setdefault(s["name"], {"wide": set(), "area": set(), "pages": set()})["wide" if hub in pj.WIDE and there else "area"].update(listing_key(c["u"]) for c in named)
                    if hub in pj.WIDE and there:
                        cl_reach[s["name"]]["pages"].add(hub)
                        # A full page shows its newest only: an older car it lacks is no surprise.
                        cl_reach[s["name"]]["cut"] = cl_reach[s["name"]].get("cut") or (getattr(items, "boxes", None) or len(items)) >= tv.SOURCES["craigslist"].cap
                    plain_read(s, hub, url, items, named, not report[-1].get("error") if report else True)
                    if shown:
                        show_read(win, head, sub, f"page {n} of {len(todo)}", url, items, named, kept)
                    time.sleep(random.uniform(1.5, 3.5))
                    continue
                browse(s, kind, hub, url, False)
            except Exception as e:
                if retry_slow(e, slow):
                    slow += 1
                    again.append((s, kind, hub, url))
                    print(f"{s['name']}: {where_of(kind, hub)}: didn't load in time; trying it again at the end of the run")
                else:
                    print(f"{s['name']}: {hub}: skipped ({str(e)[:80]})")
            pause()
        truecar_went(state, "truecar" in walled, sum(1 for r in report if "truecar" in str(r.get("where", "")) and r.get("read")))
        # The pages a bot check refused, once more: the site's home page first (as a person arrives), then its pages.
        tried: set[str] = set()
        for name, x in cl_reach.items():
            said, missed = wide_reach(x)
            if said:
                print(f"{name}: {said}")
            if missed:
                LIVE.issue("wide-missed", "craigslist", f"{missed} of {len(x['area'])} cars the area pages had")
        for s, kind, hub, url in again:
            if time.monotonic() - run_from > PAGES_MOST:
                LIVE.left(url, "the run's time is up")
                continue
            if site_of(kind, hub) in told:
                print(f"{s['name']}: {where_of(kind, hub)}: left for a later run, as the site asked")
                continue
            site = site_of(kind, hub)
            status.say(f"Trying {SITE_NAME.get(site, site)} again", "It refused the browser or read nothing earlier in the run", 0.8)
            try:
                if site not in tried:
                    tried.add(site)
                    walled.discard(site)
                    page = win.alive()
                    page.goto(SITE_HOME.get(site, url), wait_until="domcontentloaded", timeout=45000)
                    win.wait(6000)
                    pause()
                if site in walled:
                    walled_page(s, kind, hub, url, True)
                    continue
                browse(s, kind, hub, url, True)
            except Exception as e:
                print(f"{s['name']}: {hub}: skipped ({str(e)[:80]})")
            pause()
        # Still refused: a run he's watching opens those pages in his everyday browser, whose check lets a person in;
        # Lens there adds the cars that fit to Auto search, so the site's cars aren't lost (Amogh 2026-12-15: "try to
        # get a workaround without losing"). Nothing is done to get past the check itself.
        # They open in the Chrome profile Lens is loaded in (lens_chrome), never just the default browser.
        if shown and still_walled:
            lens = lens_chrome()
            if lens:
                subprocess.Popen([lens[0], f"--profile-directory={lens[1]}", *still_walled[:4]])
                print(f"Opened {min(len(still_walled), 4)} refused page(s) in your Chrome, where Lens is: the cars that fit go into Auto search.")
            else:
                print(f"{len(still_walled)} refused page(s) not opened: Lens isn't loaded in Chrome on this PC (extension/README.md, Install),"
                      " so opening them would add nothing to Auto search.")
        try:
            nation_best(cfg, state, marker, nation if nation and nation_ok() else None, slot, photos)
        except Exception as e:  # never stops the run
            print("Nationwide search: the cars without room weren't looked at again:", str(e)[:80])
        save(STATE, state)
        # Open the run's most promising new listings, cheapest against the most you'll pay first, from every page
        # together (the run of Dec 11 read 1,124 listings and opened only the first pages' cards, in page order).
        # Still listed?: a few of Best so far's cars re-opened, inside the run's listing budget (never a site that
        # refused the browser this run).
        # Asked for after the opens below, so VinVerdict plans them knowing what those pages showed.
        spare = min(RECHECKS_PER_RUN, LISTINGS_PER_RUN // 3)
        picks = confirm_first(deals, feed, best_opens(to_open, state, max(0, LISTINGS_PER_RUN - spare)))
        old_picks = len(picks)
        picks += nation_opens(nation, marker, state, walled, {listing_key(u) for _, u in picks})
        names = {k["url"]: k["label"] for r in report for k in r.get("kept") or [] if isinstance(k, dict)}
        shut: set[str] = set()  # sites whose listing page refused the browser: no other of theirs is opened this run
        for k, (s, u) in enumerate(picks, 1):
            if listing_site(u) in shut:
                continue  # it keeps its place for a later run
            if listing_site(u) in told or page_closed(u) or time.monotonic() - run_from > RUN_MOST:
                continue  # its site said when to come back or closes this page, or the run's time is up: a later run opens what it may
            status.say(f"Reading listing {k} of {len(picks)}", f"{names.get(u) or 'A listing that fit'}: its miles, VIN, title and words", 0.8 + 0.15 * (k - 1) / max(1, len(picks)))
            pause()
            try:
                if s is marker and (listing_site(u) in walled or not nation_ok()):
                    continue  # its site refused since, or another machine has the slot: it keeps its place in line
                page = win.alive()
                resp = page.goto(u, wait_until="domcontentloaded", timeout=45000)
                # What the site answered counts before what the page says: eBay's 403 page has no bot-check words, so on
                # 2027-01-02 twelve of them were asked for in a row and sent to VinVerdict as the cars' own pages.
                code = getattr(resp, "status", None)
                code = code if isinstance(code, int) else None
                no = code in (401, 403, 429)
                if not no and code and code >= 500:
                    raise RuntimeError(f"HTTP {code}")
                win.fit(force=True)
                win.wait(4000)
                if not no and on_site(u, "facebook.com"):
                    expand_fb(page, win.wait)
                if no or bot_wall(page):
                    # A bot check instead of the listing (Dec 17: CarGurus' "Verification Required" to a cold browser):
                    # nothing of the car was read, so nothing is sent, and the log says a deal on it wasn't confirmed.
                    print(f"  couldn't read a listing ({f'HTTP {code}' if no else 'bot check'}): {names.get(u) or u}" + (" (a good deal, not confirmed on its page)" if any(listing_key(d["url"]) == listing_key(u) for d in deals.values()) else ""))
                    shut.add(listing_site(u))
                    walled.add(listing_site(u))
                    if nation and s is marker:
                        nation.put_back(u, time.time(), listing_site(u))
                    continue
                if nation and s is marker:
                    nation.page_read(listing_site(u))
                history = read_history(page, win.wait, u)
                if on_site(u, "truecar.com"):
                    print(f"  History section {'read' if history else 'not shown'}: {u}")
                text = with_history(history, page.evaluate("() => document.body.innerText"))
                item = {"u": u, "t": text, "p": 1, "read_at": time.time()}
                g = map_point(page, u)
                if g:
                    item["g"] = g
                got = api(cfg, {"op": "add", "search": s["id"], "items": [item], "since": since, "listed": listed_out(state, gone_only=True, n=500), **slot.stamp(s is marker)})
                if got.get("error"):
                    print("  couldn't save a listing:", str(got["error"])[:80])
                    continue  # not opened as far as VinVerdict knows: a later run may open it again
                keep(leads(got), got.get("drops"))
                for why in drop_left(deals, got.get("left"), u):
                    print(f"  Not a deal after reading its page: {why}")
            except Exception as e:
                print("  couldn't open a listing:", str(e)[:80])
                if nation and s is marker and nation.again(u, time.time()):
                    continue
                if s is not marker:
                    # A page that didn't load isn't a car that was read: two more runs try it before it counts as opened.
                    tries = state.setdefault("open_tries", {})
                    tries[listing_key(u)] = tries.get(listing_key(u), 0) + 1
                    state["open_tries"] = dict(list(tries.items())[-500:])
                    if tries[listing_key(u)] < 3:
                        continue
            if nation and s is marker:
                nation.was_opened(u)
            seen = state["seen"].setdefault(str(s["id"]), [])
            seen.append(u)
            state["seen"][str(s["id"])] = seen[-3000:]
            if on_site(u, "facebook.com"):
                # Read with its whole description (expand_fb): never opened again for that (best_opens).
                state["fb_whole"] = (state.get("fb_whole") or [])[-4999:] + [listing_key(u)]
            opened += 1
            save(STATE, state)
        print(f"Opened {opened} of the {len(picks)} listing{'s' if len(picks) != 1 else ''} picked to open.")
        # Not a page this run just opened (the end-to-end run of Dec 24 opened the same two pages twice).
        just = {listing_key(u) for _, u in picks}
        # With what the opens above left of the run's listing budget (Dec 26: they used 5 of 20).
        rechecks = [x for x in recheck_plan(cfg, state, walled, max(spare, min(12, LISTINGS_PER_RUN - old_picks))) if listing_key(x["url"]) not in just]
        checks = recheck_listings(win, status, rechecks, walled, send=deep_send)
        photos.close()
        save(STATE, state)
        try:
            send_checks(cfg, state, checks)
        except Exception as e:  # never stops the run's own report
            print("Still listed?: not read:", str(e)[:120])
        save(STATE, state)
        status.say("Checking the best cars found", "VinVerdict's deep check of each promising offer in line", 0.96)
        # This run's finds get their place in line before the checks start, so how long each waited is known.
        work_sync(cfg, state, walled)
        # Before the browser closes: VinVerdict may ask for the car's whole page, read in this browser (gather_page).
        try:
            deep = deep_checks(cfg, report, state, gather=deep_read, send=deep_send, walled=walled)
        except Exception as e:  # a slow or unreachable VinVerdict never stops the run's own report
            print("Deep check skipped:", str(e)[:120])
            deep = kept_answers(state.get("deep", {}))
        win.close()
    save(STATE, state)
    # What the checks changed, before the report: which offers are qualified, blocked (on what) or still in line.
    work_sync(cfg, state, walled)
    # The run's "good deal" notices (worked out page by page) lose any car the whole run's review left out or the
    # deep check said to skip; then the phone alerts and the PC report go out.
    covered = nation_end(nation, state, report, walled)
    if COVER and covered:
        COVER.nationwide(covered, lambda: nation.waits(time.time(), all_regions=True))
    try:
        out = send_run(cfg, report, deals, base, since, deep, state, coverage=covered, token=slot.token if covered else None)
        if out is not None and covered:
            # This closes the slot, so no one runs its list again: nothing left on it, something read. It isn't a claim of
            # full coverage: that is `reach`, in the mark and the report.
            slot.finish(not covered["jobs"]["left"] and covered["jobs"]["read"] > 0, nation.mark(time.time()))
    except Exception as e:  # a network blip at the end: the PC report, the digest and the strip still finish
        print("Run report not sent to VinVerdict:", str(e)[:120])
        out = None
    # Once more after the report (it can change what a pick rests on), then what's really on disk is checked.
    work_sync(cfg, state, walled)
    save(STATE, state)
    work_verify(cfg, walled)
    if marker:
        night_check(cfg, state, walled, base, since)
    if out is None and deals:
        print(f"  {len(deals)} possible good deal(s) not announced: VinVerdict couldn't review them. They're on your Auto search page once it answers.")
        deals.clear()
    held = [k for k, d in deals.items() if listing_key(d["url"]) in (out or set())]
    for k in held[:10]:
        print(f"  Not announced as a deal after the whole run's review: {deal_text(deals[k])}")
    if len(held) > 10:
        print(f"  and {len(held) - 10} more not announced (a check is missing, or a problem was found)")
    for k in held:
        del deals[k]
    said = digest_send(cfg, state, base)
    if said:
        print(f"Phone: {said}" + ("" if "\n" in said else "."))  # no full stop after a car's link
    trained = train_weekly(state)
    if trained:
        print(trained)
    save(STATE, state)
    write_report(report, deals, base)
    print(f"Report of everything this run searched and found: on your Auto search page ({base.rstrip('/')}/searches#last-run), and on this PC with --report")
    print(f"Done: {added_total} new listings, {len(deals)} new good or great deals, {market_total} new cars in the market table.")
    status.say(f"Done: {added_total} new listing{'s' if added_total != 1 else ''}, {len(deals)} good deal{'s' if len(deals) != 1 else ''}",
               "Click to see every car checked on your Auto search page", 1.0, link=base.rstrip("/") + "/searches#last-run")
    status.close(after=90)
    for d in deals.values():
        print(f"  {'Great' if d['tier'] == 'great' else 'Good'} deal: {deal_text(d)}")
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
    state = load(STATE, {"done": {}, "seen": {}})
    state.get("walls", {}).pop("facebook", None)
    save(STATE, state)
    print("Saved. The collector will use this login.")
    return 0


# ---- A listing shared from the iPhone (plan step 2c) -------------------------------------------------------------
# The PC agent runs --read <link> --out <file> for a link that needs the browser (Facebook needs the login): the page
# is opened off-screen in the collector's own browser, its text sent to VinVerdict (op "shared"), and the answer's one
# line written to <file> for the agent. Never while a search run has the browser (exit 75: the agent tries later).
# SHARE_HOSTS is src/lib/share/link.ts SHARE_HOSTS (a test keeps them the same).
SHARE_HOSTS = ["facebook.com", "craigslist.org", "offerup.com", "autotrader.com", "cars.com", "cargurus.com", "carmax.com", "carvana.com", "truecar.com"]
BUSY = 75


def share_host_ok(url: str) -> bool:
    try:
        u = urllib.parse.urlsplit(url)
    except ValueError:
        return False
    if u.scheme != "https" or u.username or u.password or u.port:
        return False
    host = (u.hostname or "").lower()
    return any(host == h or host.endswith("." + h) for h in SHARE_HOSTS)


def shared_url(final: str) -> str:
    """The listing's own address after any redirect (a Facebook share link opens the item)."""
    m = re.search(r"facebook\.com/marketplace/item/(\d+)", final)
    if m:
        return f"https://www.facebook.com/marketplace/item/{m.group(1)}/"
    return final.split("?")[0].split("#")[0]


def read_shared(url: str, out: Path) -> int:
    def answer(ok: bool, say: str) -> None:
        out.write_text(json.dumps({"ok": ok, "say": say[:300]}), encoding="utf-8")

    if not share_host_ok(url):
        answer(False, "Not a listing site VinVerdict reads.")
        return 2
    cfg = load(CONFIG, None)
    if not cfg or not cfg.get("key"):
        answer(False, "The PC's collector isn't set up (no collector key).")
        return 2
    if not take_lock():
        answer(False, "A search run is using the PC's browser.")
        return BUSY
    try:
        READING.write_text(str(os.getpid()), encoding="utf-8")
    except OSError:
        pass
    try:
        from playwright.sync_api import sync_playwright

        with sync_playwright() as p:
            win = Window(p, "hidden", Status(None))
            page = win.alive()
            page.goto(url, wait_until="domcontentloaded", timeout=45000)
            win.wait(5000)
            final = page.url
            if on_site(final, "facebook.com") and ("/login" in final or "checkpoint" in final):
                win.close()
                answer(False, "Facebook asked to log in before showing this listing (the PC reads Facebook logged out): copy the listing's text into VinVerdict instead.")
                return 1
            if bot_wall(page) and not wait_wall(page, win, Status(None), urllib.parse.urlsplit(final).hostname or "", False):
                win.close()
                answer(False, f"The site's bot check refused the PC's browser. {UNBLOCK_HINT} Or share a screenshot instead.")
                return 1
            if not share_host_ok(final):
                win.close()
                answer(False, "That link opened a page that isn't a listing site VinVerdict reads.")
                return 1
            # A Facebook description is cut at "See more": open it, so the check reads all of the seller's words.
            if on_site(final, "facebook.com"):
                expand_fb(page, win.wait)
            text = page.evaluate("() => document.body.innerText")[:8000]
            g = None
            if on_site(final, "craigslist.org"):
                g = page.evaluate("() => { const m = document.querySelector('#map[data-latitude]'); return m ? [Number(m.dataset.latitude), Number(m.dataset.longitude)] : null }")
            win.close()
        payload = {"op": "shared", "url": shared_url(final), "t": text}
        if isinstance(g, list) and len(g) == 2:
            payload["g"] = g
        got = api(cfg, payload, timeout=85)
        if "error" in got and "say" not in got:
            answer(False, f"VinVerdict said: {got['error']}")
            return 1
        answer(bool(got.get("ok")), got.get("say") or "Checked.")
        return 0
    except Exception as e:
        answer(False, f"The PC couldn't read the listing ({str(e)[:100]}).")
        return 1
    finally:
        try:
            READING.unlink()
        except OSError:
            pass
        drop_lock()


READING = HOME / "reading"


WORKING = HOME / "working"


def lock_after_read(wait: int = 300, work_wait: int = 2100) -> bool:
    """take_lock, waiting while the lock is a shared listing's read (up to `wait` seconds: it takes a minute or so) or the
    deep checks between runs (--work, up to `work_wait`): a scheduled run that starts meanwhile then runs instead of
    stopping, which would leave the next search six hours away."""
    began = time.time()

    def held_by(mark: Path) -> bool:
        try:
            pid = int(mark.read_text(encoding="utf-8").strip() or 0)
        except (OSError, ValueError):
            return False
        return bool(pid) and running(pid)

    while True:
        if take_lock():
            return True
        waited = time.time() - began
        if not (held_by(READING) and waited <= wait or held_by(WORKING) and waited <= work_wait):
            return False
        time.sleep(5)


def unblock() -> int:
    """
    Opens the sites whose bot check refused a run (the last week's; all the big sites when none did) in the
    collector's own browser, one tab each, so the owner can pass each check by hand once. The browser profile keeps
    what the sites set, as it keeps the Facebook login. Nothing is clicked or solved by the program.
    """
    if not take_lock():
        print("A collector run is going: try again when it's done.")
        return 1
    try:
        state = load(STATE, {})
        week = time.time() - 7 * 86400
        sites = [s for s, at in (state.get("walls") or {}).items() if isinstance(at, (int, float)) and at > week and s in SITE_HOME]
        sites = sites or [s for s in SITES if s in SITE_HOME]
        from playwright.sync_api import sync_playwright

        with sync_playwright() as p:
            ctx = p.chromium.launch_persistent_context(str(PROFILE), headless=False, no_viewport=True, locale="en-US", args=["--start-maximized"])
            first = ctx.pages[0] if ctx.pages else ctx.new_page()
            for i, s in enumerate(sites):
                page = first if i == 0 else ctx.new_page()
                try:
                    page.goto(SITE_HOME[s], wait_until="domcontentloaded", timeout=45000)
                except Exception:
                    pass
            names = ", ".join(SITE_NAME.get(s, s) for s in sites)
            print(f"Opened {names}. In each tab, do the site's check if it shows one (Press & Hold, a tick box), until its"
                  " normal page shows" + ("; in Facebook's, log in" if "facebook" in sites else "") + "; then close the window.")
            try:
                first.wait_for_event("close", timeout=0)
            except Exception:
                pass
            ctx.close()
        state = load(STATE, {"done": {}, "seen": {}})
        state["walls"] = {}
        save(STATE, state)
        print("Saved. The next run tries those sites again.")
        return 0
    finally:
        drop_lock()


FLUSH_TASK = "VinVerdict notifications"


def flush_body() -> dict:
    """What --flush asks with: the last week's deep-check answers ride along, as a car is recommended only with one."""
    state = load(STATE, {})
    deep = state.get("deep") if isinstance(state, dict) else None
    return {"op": "flush", "deep": kept_answers(deep if isinstance(deep, dict) else {}, on_page=True, n=DEEP_SENT), "listed": ledger_out(state) if isinstance(state, dict) else []}


def flush() -> int:
    """
    The 7 AM and 12 PM deliveries to the installed VinVerdict app: the notes held overnight and the day's digest.
    VinVerdict keeps them and works out what's due; this only asks it to send them (op "flush"). The PC may have just
    woken, so it waits up to a minute for the internet. From 12 PM on, also the PC's own ntfy digest (flush_digest).
    """
    cfg = load(CONFIG, None)
    if not cfg or not cfg.get("key"):
        print("Set up the collector first (--setup with your collector key).")
        return 2
    end = time.time() + 60
    while True:
        try:
            got = api(cfg, flush_body(), timeout=40)
            break
        except OSError:
            if time.time() > end:
                print("No internet: the notes wait for the next run or delivery.")
                return 1
            time.sleep(10)
    run_stopped()
    tell_stopped(cfg)
    if "error" in got:
        print("VinVerdict said:", got["error"])
    else:
        print(f"Sent {got.get('sent', 0)} notification(s) ({got.get('notes', 0)} car(s)) to {got.get('devices', 0)} device(s).")
    said = flush_digest(cfg)
    if said:
        print(f"Phone: {said}")
    return 1 if "error" in got else 0


DIGEST_LOG = HOME / "runs" / "digest.log"


def flush_digest(cfg: dict, now: float | None = None, wait: int = 60) -> str | None:
    """
    The ntfy digest from the 12 PM task, so it's checked and sent at 12 PM itself. It changes the collector's state
    file, which a run rewrites whole as it goes, so it holds the run's lock (marked as a short read: a run starting
    meanwhile waits for it, lock_after_read). A run already going sends the digest itself when it ends. What happened
    is kept in runs\\digest.log, as this task has no window or run log.
    """
    if not cfg.get("phone") or time.localtime(time.time() if now is None else now).tm_hour < DIGEST_HOUR:
        return None
    end = time.time() + wait
    while not take_lock():
        if time.time() >= end:
            return "a search run is going: it sends the digest when it ends"
        time.sleep(5)
    try:
        try:
            READING.write_text(str(os.getpid()), encoding="utf-8")
        except OSError:
            pass
        state = load(STATE, None)
        if not isinstance(state, dict) or not state.get("digest"):
            return None  # nothing waiting (or nothing readable): the state file is left as it is
        said = digest_send(cfg, state, cfg.get("base", "https://vinverdict.vercel.app"), now)
        if said:
            save(STATE, state)
            try:
                DIGEST_LOG.parent.mkdir(parents=True, exist_ok=True)
                with DIGEST_LOG.open("a", encoding="utf-8") as f:
                    f.write(f"{time.strftime('%Y-%m-%d %H:%M')} {said}\n")
            except OSError:
                pass
        return said
    finally:
        try:
            READING.unlink()
        except OSError:
            pass
        drop_lock()


def schedule_flush() -> str:
    """The daily 7 AM and 12 PM deliveries (StartWhenAvailable: a PC asleep at noon sends when it wakes)."""
    arg = f'"{Path(__file__).resolve()}" --flush'
    ps = (f"$a = New-ScheduledTaskAction -Execute '{windowless_python()}' -Argument '{arg}'; "
          "$t = @((New-ScheduledTaskTrigger -Daily -At 7am), (New-ScheduledTaskTrigger -Daily -At 12pm)); "
          "$s = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 5); "
          f"Register-ScheduledTask -TaskName '{FLUSH_TASK}' -Action $a -Trigger $t -Settings $s -Force | Out-Null")
    f = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True, text=True)
    return "Phone app deliveries at 7 AM and 12 PM are scheduled too." if f.returncode == 0 else "Couldn't schedule the 7 AM / 12 PM deliveries: " + f.stderr.strip()[:160]


def schedule_fix(start: str) -> str:
    """What makes the task run on battery, catch up once after a sleep, and hold its hours in UTC. It prints the start time Windows kept."""
    return (f"$ErrorActionPreference = 'Stop'; $t = Get-ScheduledTask -TaskName '{TASK}'; $s = $t.Settings; $s.StartWhenAvailable = $true; "
            f"$s.DisallowStartIfOnBatteries = $false; $s.StopIfGoingOnBatteries = $false; $g = $t.Triggers; $g[0].StartBoundary = '{start}'; "
            f"Set-ScheduledTask -TaskName '{TASK}' -Settings $s -Trigger $g | Out-Null; (Get-ScheduledTask -TaskName '{TASK}').Triggers[0].StartBoundary")


def start_kept(said: str, start: str) -> bool:
    """Whether Windows kept the start time as that moment, with its place from UTC. It rewrites "12:00:00Z" as
    "07:00:00-05:00", which holds the hour in UTC through a clock change all the same (its own list of run times over
    March 2028 says so); a time with nothing after it is the PC's own clock, and moves."""
    from datetime import datetime
    try:
        kept, asked = (datetime.fromisoformat(x.strip().replace("Z", "+00:00")) for x in (said, start))
        return kept.tzinfo is not None and kept == asked
    except ValueError:
        return False


def schedule(on: bool) -> int:
    if os.name != "nt":
        print("Scheduling is for Windows; on another system use cron to run this script every 6 hours.")
        return 1
    if not on:
        r = subprocess.run(["schtasks", "/Delete", "/TN", TASK, "/F"], capture_output=True, text=True)
        subprocess.run(["schtasks", "/Delete", "/TN", FLUSH_TASK, "/F"], capture_output=True, text=True)
        print("Removed." if r.returncode == 0 else r.stderr.strip())
        return r.returncode
    if not has_playwright() and not own_python():
        print(NO_PLAYWRIGHT)
        return 1
    # The nationwide search's slots are 0, 6, 12 and 18 UTC. A start time ending in Z keeps the task there when the clocks
    # change (Windows' "synchronize across time zones"); the first run is the next slot.
    start = pj.start_boundary(time.time())
    # --ask: each scheduled run starts with the pop-up (start now, snooze, skip) and shows its browser in the corner.
    cmd = f'"{windowless_python()}" "{Path(__file__).resolve()}" --ask'
    r = subprocess.run(["schtasks", "/Create", "/SC", "HOURLY", "/MO", "6", "/TN", TASK, "/TR", cmd, "/F"], capture_output=True, text=True)
    if r.returncode != 0:
        print(r.stderr.strip())
        return r.returncode
    # A run missed while the PC slept runs once when it wakes, and a laptop on battery runs too (Amogh 2026-12-12: the
    # PC slept from 12:52 AM to 9:13 PM and all four of the day's runs were skipped). It never wakes the PC.
    fix = schedule_fix(start)
    f = subprocess.run(["powershell", "-NoProfile", "-Command", fix], capture_output=True, text=True)
    said = (f.stdout or "").strip()
    if f.returncode == 0:
        print(f"First run: {start} (UTC)." if start_kept(said, start) else f"The start time couldn't be set in UTC (Windows says {said or 'nothing'}): the runs will move by an hour when the clocks change.")
    print("Scheduled every 6 hours while this PC is on; a run missed while it slept runs when it wakes, on battery too."
          if f.returncode == 0 else "Scheduled every 6 hours while this PC is on and plugged in (couldn't set catch-up runs: " + f.stderr.strip()[:120] + ")")
    print(schedule_flush())
    return 0


AUDIT = HOME / "audit.json"
AUDIT_EVERY = 20 * 3600


def audit_setup(on: str) -> int:
    """--audit on / off: whether a regular run is followed, once a day, by the offline audit. Off until he turns it on."""
    cfg = load(CONFIG, None)
    if not cfg:
        print("Set up the collector first (--setup with your collector key).")
        return 2
    save(CONFIG, {**cfg, "audit_daily": on == "on"})
    print("The offline audit follows one run a day." if on == "on" else "The daily audit is off.")
    return 0


def audit(now: float | None = None) -> int:
    """
    The recommendation audit of the code on this PC (npm run audit:picks): made-up and recorded cars only. It reads no
    site, asks no paid service, sends nothing and changes no saved car. Its result stays here, in audit.json.
    """
    repo = Path(__file__).resolve().parent.parent
    if not (repo / "vitest.audit.config.mts").exists() or not (repo / "node_modules").exists():
        print("Audit: the VinVerdict code isn't beside this script (or npm install hasn't been run), so there's nothing to audit.")
        return 2
    try:
        r = subprocess.run([shutil.which("node") or "node", str(repo / "node_modules/vitest/vitest.mjs"), "run", "--config", "vitest.audit.config.mts", "--maxWorkers=2"],
                           cwd=repo, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=600, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
    except (OSError, subprocess.TimeoutExpired) as e:
        print(f"Audit: it didn't finish ({type(e).__name__}). Nothing is known from it.")
        return 2
    passed = re.search(r"Tests\b.*?(\d+) passed", r.stdout)
    failed = sorted(set(re.findall(r"^ FAIL .*> (.+)$", r.stdout, re.M)))[:20]
    ok = r.returncode == 0 and passed is not None
    save(AUDIT, {"at": time.time() if now is None else now, "ok": ok, "passed": int(passed[1]) if passed else 0, "failed": failed})
    print(f"Audit: {passed[1]} checks passed." if ok else f"Audit: FAILED. {'; '.join(failed) or 'It did not run to the end.'}")
    return 0 if ok else 1


def audit_due(cfg: dict | None, last: dict | None, now: float) -> bool:
    """Only when he turned it on, and once a day."""
    return bool(cfg) and cfg.get("audit_daily") is True and now - float((last or {}).get("at") or 0) >= AUDIT_EVERY


def run_work() -> int:
    """
    The deep checks in line, between the searches (--work): no search pages, always hidden, never a pop-up. The PC agent
    starts it when a listing it just found is promising, so a car can be checked within minutes, not at the next search.
    """
    cfg = load(CONFIG, None)
    if not cfg or not cfg.get("key"):
        print("No collector key yet: make one on VinVerdict's Auto search page, then run --setup <key>.")
        return 2
    since = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
    state = load(STATE, {"done": {}, "seen": {}})
    listed_prune(state)
    walled: set[str] = set()
    got = work_sync(cfg, state, walled, starting=True)
    if got is None:
        return 1
    if not got:
        print("Offers: this VinVerdict is an older version without a work list: the next search run does the deep checks.")
        return 0
    if not got.get("queued") and not any(x.get("state") == "queued" for x in work_items(state)):
        print("Offers: nothing is in line.")
        work_verify(cfg, walled)
        return 0
    from playwright.sync_api import sync_playwright

    def send(sid: int, item: dict) -> dict:
        return api(cfg, {"op": "add", "search": sid, "items": [item], "since": since, "listed": listed_out(state, gone_only=True, n=500)})

    status = Status(None)
    deep = kept_answers(state.get("deep") or {})
    with sync_playwright() as p:
        win = Window(p, "hidden", status)
        try:
            checks = recheck_listings(win, status, recheck_plan(cfg, state, walled, RECHECKS_PER_RUN), walled, send=send)
            send_checks(cfg, state, checks)
            save(STATE, state)
        except Exception as e:
            print("Still listed?: not read:", str(e)[:120])
        work_sync(cfg, state, walled)
        try:
            deep = deep_checks(cfg, [], state, gather=lambda u: gather_page(win, status, u, walled), send=send, walled=walled)
        except Exception as e:
            print("Deep check skipped:", str(e)[:120])
            deep = kept_answers(state.get("deep") or {})
        win.close()
    save(STATE, state)
    work_sync(cfg, state, walled)
    page = {"search": "Between runs", "searchId": None, "where": "Deep checks only", "url": None, "read": 0, "fit": 0, "new": 0, "kept": []}
    deals: dict[str, dict] = {}
    try:
        send_run(cfg, [page], deals, cfg.get("base", "https://vinverdict.vercel.app"), since, deep, state, kind="work")
    except Exception as e:
        print("Run report not sent to VinVerdict:", str(e)[:120])
    work_sync(cfg, state, walled)
    save(STATE, state)
    work_verify(cfg, walled)
    status.close(after=0)
    print("Done: the deep checks in line, between the searches.")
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
    ap.add_argument("--read", metavar="URL", help="read one listing shared from the iPhone in the collector's browser and send it to VinVerdict (the PC agent runs this)")
    ap.add_argument("--out", metavar="FILE", help="with --read: where to write the answer for the agent")
    ap.add_argument("--unblock", action="store_true", help="open the sites whose bot check refused a run in the collector's browser, to pass their check by hand once")
    ap.add_argument("--show", action="store_true", help="show the browser while it runs")
    ap.add_argument("--ask", action="store_true", help="ask first with a pop-up (start now, snooze, skip), then show the browser in the screen's corner: what the scheduled runs do")
    ap.add_argument("--watch", action="store_true", help="run now in the screen's corner, without the pop-up (the agent's tray menu: Run a search now)")
    ap.add_argument("--work", action="store_true", help="only the deep checks in line, hidden, with no search pages (the PC agent starts it when a just-found listing is promising)")
    ap.add_argument("--schedule", action="store_true", help="run every 6 hours (Windows Task Scheduler)")
    ap.add_argument("--unschedule", action="store_true", help="stop the scheduled runs")
    ap.add_argument("--phone", nargs="?", const="on", choices=["on", "off"], help="phone notifications through the free ntfy app: Strong candidates, verified Great deals and Good deals under 100k miles with a clean title on record right away, a 12 PM digest of the rest (off: stop them)")
    ap.add_argument("--flush", action="store_true", help="send the due notifications now: the installed VinVerdict app's, and from 12 PM the ntfy digest (what the 7 AM and 12 PM task does)")
    ap.add_argument("--report", action="store_true", help="open the last run's report (every page searched and listing found) in your browser")
    ap.add_argument("--audit", nargs="?", const="now", choices=["now", "on", "off"], help="check offline that this code recommends only cars that pass everything; on/off: after one run a day (off unless turned on)")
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
    if a.unblock:
        return unblock()
    if a.read:
        return read_shared(a.read, Path(a.out) if a.out else HOME / "read-answer.json")
    if a.phone:
        return phone_setup(a.phone)
    if a.flush:
        return flush()
    if a.audit:
        return audit() if a.audit == "now" else audit_setup(a.audit)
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
    if not has_playwright():
        # A task still on another Python: the same run, on the one that can do it.
        if own_python():
            return subprocess.call([windowless_python(), str(Path(__file__).resolve()), *sys.argv[1:]])
        print(NO_PLAYWRIGHT)
        if not a.work:
            run_began()
            run_ended("the Python it runs on can't open pages")
            tell_stopped(load(CONFIG, None))
        return 1
    if not lock_after_read():
        print("Another collector run is going (a snoozed and a catch-up run can meet): this one stops.")
        return 0
    try:
        if a.work:
            WORKING.write_text(str(os.getpid()), encoding="utf-8")  # a search that starts meanwhile waits (lock_after_read)
            sys.stdout = sys.stderr = RunLog(sys.stdout, WORK_LOG)
            try:
                return run_work()
            finally:
                WORKING.unlink(missing_ok=True)
        if a.ask:
            asked = remote_ask()
            if asked and asked[0] == "skip":
                note_asked("skipped from your phone")
                print("Skipped from your phone: the next regular run comes at its usual time.")
                return 0
            if asked:
                said = snooze(asked[1])
                note_asked(f"snoozed from your phone, {asked[1]} min: {said}")
                print(said)
                return 0
            cfg = load(CONFIG, None) or {}
            try:  # the pop-up names the searches; offline (the PC just woke up), it asks without them
                names = [s.get("name", "") for s in api(cfg, {"op": "searches"}, timeout=15).get("searches", [])] if cfg.get("key") else []
            except Exception:
                names = []
            choice, minutes = ask_first([re.sub(r"\s*\(My rules\)$", "", n) for n in names])
            if choice == "skip":
                note_asked("skipped by you")
                print("Skipped: the next regular run comes at its usual time.")
                return 0
            if choice == "snooze":
                said = snooze(minutes or 60)
                note_asked(f"snoozed {minutes} min: {said}")
                notify(said)
                print(said)
                return 0
            note_asked("started" if choice == "start" else "started by itself (no answer)")
        started = time.time()
        sys.stdout = sys.stderr = RunLog(sys.stdout, LOG)
        run_began()
        cover_begin(started)
        live_start(started)
        try:
            try:
                code = run("corner" if a.ask or a.watch else "full" if a.show else "hidden")
                why = "it couldn't get your searches from VinVerdict (often no internet)" if code == 1 else None
                live_end(why)
                cover_end(why or ("no collector key on this PC" if code else None))
                run_ended(why)
            except KeyboardInterrupt:  # stopped by hand: the owner knows
                live_end("stopped by hand")
                cover_end("stopped by hand")
                run_ended()
                raise
            except Exception as e:
                traceback.print_exc()  # in the run's log before it's archived
                live_end(f"it crashed ({type(e).__name__})")
                cover_end(f"it crashed ({type(e).__name__})")
                run_ended(f"it crashed ({type(e).__name__})")
                code = 1
            tell_stopped(load(CONFIG, None))
            if audit_due(load(CONFIG, None), load(AUDIT, None), time.time()):
                audit()
            return code
        finally:
            archive_run(started)
    finally:
        drop_lock()


if __name__ == "__main__":
    raise SystemExit(main())
