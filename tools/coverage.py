"""
What a search run really covered, written down as it goes and checked at its end (2027-01-01).

auto_collect.py starts a RunCoverage with each search and hands `log` to whatever reads the pages. Each record is one line in
runs\\coverage-<slot>-<run>.jsonl the moment it happens, so a run that's killed still leaves what it did: the next run finishes
its report and says so. At the end build() works everything out from those lines alone and three files are written in runs\\:
  coverage-<slot>-<run>.json   everything, versioned (REV)
  coverage-<slot>-<run>.md     the same in one page
  agent-findings.md            the newest run's defects, by cause, for whoever fixes the code

The rules it keeps:
- A count nobody took is None and reads "unknown". It's never 0.
- Pages read, different offers found, offers compared and deep checks are four figures, each with its own "of how many".
- Totals of different searches are never added up: searches overlap, and a site's total changes while it's read.
- Whatever goes into a step must come out of it under exactly one name. A difference is a defect, never rounded away.
- Only codes, counts and 12-hex ids are kept: no link, name, phone or words from a page. What a page said can't get in here.

Nothing here opens a site or sends anything. An error in it never stops a search.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import time
import urllib.parse
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

REV = 1
SLOT_S = 6 * 3600
KEEP_REPORTS = 60  # two weeks at 4 runs a day
# A run that starts this long after its slot did was late (the PC was asleep, or it was snoozed).
LATE_S = 3600
LANES = ("camry", "accord", "budget", "nationwide", "market", "dealer")
LANE_NAME = {"camry": "Camry", "accord": "Accord", "budget": "Nationwide, low prices", "nationwide": "Nationwide, every price", "market": "Market prices", "dealer": "Dealer search", "other": "Other searches"}
# The order a run works in: his own searches, the nationwide search straight after them, then prices and dealers.
ORDER = ("camry", "accord", "other", "budget", "nationwide", "market", "dealer")
METHODS = ("first", "next", "number", "more", "scroll", "feed")
PAGE_STATUS = ("ok", "empty", "partial", "blocked", "failed")
JOB_STATES = ("complete", "end-unknown-total", "partial", "blocked", "failed", "not-run")
TO_THE_END = ("complete", "end-unknown-total")
STOPS = ("end", "end-no-total", "blocked", "login", "http-403", "http-429", "timeout", "filter-mismatch", "same-page", "redirected-first", "stuck-cursor", "cap", "budget",
         "save-failed", "incomplete-render", "cursor-expired", "unverified", "cooling-down")
STOP_TEXT = {"end": "read to the end", "end-no-total": "read to the end, the site gives no total", "blocked": "a bot check", "login": "asked to log in", "http-403": "refused (403)", "http-429": "asked to slow down (429)",
             "timeout": "didn't load in time", "filter-mismatch": "the site changed the filters", "same-page": "the next page was the same page", "redirected-first": "sent back to page 1", "stuck-cursor": "its place in the list stopped moving",
             "cap": "the site stops its list there", "budget": "this run's page limit", "save-failed": "read but not saved", "incomplete-render": "the page didn't finish loading", "cursor-expired": "its saved place had expired",
             "unverified": "this site's paging isn't verified", "cooling-down": "left alone until the time it gave"}
TOTALS = ("exact", "estimated", "capped", "unknown")
SKIPS = ("no-price", "image-only", "malformed", "ad", "unrelated", "placeholder")
STAGES = ("submitted", "accepted", "known", "new", "duplicate", "excluded", "failed", "waiting", "compared", "comparison-unavailable", "opened", "deep-queued", "deep-done", "deep-blocked", "shown", "alerted")
SITES = {"truecar.com": "truecar", "craigslist.org": "craigslist", "facebook.com": "facebook", "autolist.com": "autolist", "autotrader.com": "autotrader", "autotempest.com": "autotempest", "carvana.com": "carvana",
         "offerup.com": "offerup", "carmax.com": "carmax", "cars.com": "cars.com", "cargurus.com": "cargurus", "ebay.com": "ebay", "privateauto.com": "privateauto"}
SITE_NAME = {"truecar": "TrueCar", "craigslist": "Craigslist", "facebook": "Facebook", "autolist": "Autolist", "autotrader": "Autotrader", "autotempest": "AutoTempest", "carvana": "Carvana", "offerup": "OfferUp", "carmax": "CarMax",
             "cars.com": "Cars.com", "cargurus": "CarGurus", "ebay": "eBay", "marketcheck": "MarketCheck", "autodev": "Auto.dev"}

CODE = re.compile(r"[a-z0-9][a-z0-9.:+_-]{0,39}")
HEX = re.compile(r"[0-9a-f]{12}")
JOB = re.compile(r"[\w .:|/@$+#-]{1,80}")  # "craigslist|boston|names-1#2015": a search split by year
RUN = re.compile(r"\d{4}-\d\d-\d\d_\d{4,6}")
SLOT = re.compile(r"\d{4}-\d\d-\d\dT(?:00|06|12|18)Z")


# ---- Small things ---------------------------------------------------------------------------------------------------
def iso(t: float) -> str:
    return f"{datetime.fromtimestamp(t, timezone.utc):%Y-%m-%dT%H:%M:%SZ}"


def secs(v) -> float | None:
    """A time as written (ISO), in seconds; None when it isn't one."""
    if not isinstance(v, str) or len(v) > 40:
        return None
    try:
        t = datetime.fromisoformat(v.replace("Z", "+00:00"))
    except ValueError:
        return None
    return (t if t.tzinfo else t.replace(tzinfo=timezone.utc)).timestamp()


def slot_start(t: float) -> float:
    return t // SLOT_S * SLOT_S


def slot_name(t: float) -> str:
    """The 6-hour slot a moment is in ("2027-01-02T00Z"). UTC, so New York's clock changes never move one."""
    return f"{datetime.fromtimestamp(slot_start(t), timezone.utc):%Y-%m-%dT%H}Z"


def offer_id(key: str) -> str:
    return hashlib.sha256(key.encode("utf-8")).hexdigest()[:12]


def site_of(url: str) -> str:
    """Which listing site a link is on; "other" for the rest (a small dealer's address could name a person)."""
    try:
        host = (urllib.parse.urlsplit(url).hostname or "").lower()
    except ValueError:
        return "other"
    return next((s for d, s in SITES.items() if host == d or host.endswith("." + d)), "other")


def lane_of_search(s: dict) -> str:
    """The lane of one of his saved searches, by the car it names."""
    if isinstance(s.get("profile"), dict) or (str(s.get("make", "")).lower(), str(s.get("model", "")).lower()) == ("any", "nationwide sedan"):
        return "nationwide"
    return {"camry": "camry", "accord": "accord"}.get((str(s.get("model", "")).lower().split() or [""])[0], "other")


def write_whole(path: Path, text: str) -> None:
    """Whole or not at all: a report half written would read as a run that did less."""
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text, encoding="utf-8", newline="\n")
    os.replace(tmp, path)


def read_json(path: Path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return None


# ---- A record as it's let in ----------------------------------------------------------------------------------------
def _n(v) -> int | None:
    return v if isinstance(v, int) and not isinstance(v, bool) and 0 <= v <= 10_000_000 else None


def clean(r) -> tuple[dict | None, list[str]]:
    """A page, job or offers record with only what it may hold, and the names of the fields that weren't right (those are
    left out, so an odd value can't pass as a real one). None when it can't be used at all."""
    if not isinstance(r, dict) or r.get("kind") not in ("page", "job", "offers"):
        return None, ["kind"]
    bad: list[str] = []

    def one(name: str, ok, missing=None, needed: bool = False):
        v = r.get(name)
        if v is None:
            if needed:
                bad.append(name)
            return missing
        if ok(v):
            return v
        bad.append(name)
        return missing

    like = lambda p: lambda v: isinstance(v, str) and bool(p.fullmatch(v))  # noqa: E731
    num = lambda v: _n(v) is not None  # noqa: E731
    when = lambda v: secs(v) is not None  # noqa: E731
    counts = lambda v: {k: n for k, n in v.items() if isinstance(k, str) and CODE.fullmatch(k) and _n(n)} if isinstance(v, dict) else {}  # noqa: E731
    lane = one("lane", lambda v: v in LANES or v == "other", "other", True)
    out = {"kind": r["kind"], "lane": lane}
    if r["kind"] == "offers":
        stage, n = one("stage", lambda v: v in STAGES, None, True), one("n", num, None, True)
        return (None if stage is None or n is None else {**out, "stage": stage, "n": n, "reasons": counts(r.get("reasons"))}), bad
    t = r.get("total") if isinstance(r.get("total"), dict) else {}
    total = {"n": _n(t.get("n")), "kind": t.get("kind") if t.get("kind") in TOTALS else "unknown"}
    if total["n"] is None:
        total["kind"] = "unknown"
    out |= {"search": one("search", lambda v: num(v) or like(JOB)(v)), "job": one("job", like(JOB), "?", True), "source": one("source", like(CODE), "other", True), "origin": one("origin", like(CODE)),
            "query": one("query", like(HEX)), "stop": one("stop", lambda v: v in STOPS), "distinct": one("distinct", num, None, True), "cards": one("cards", num), "total": total}
    for k, ok in (("worker", lambda v: v in ("pc", "cloud")), ("version", like(CODE))):
        if (v := one(k, ok)) is not None:
            out[k] = v
    if r["kind"] == "job":
        out |= {"state": one("state", lambda v: v in JOB_STATES, None, True), "pages": one("pages", num, None, True), "pagesExpected": one("pagesExpected", num),
                **{k: one(k, when) for k in ("attemptedAt", "savedAt", "nextRetry")}}
        return (None if out["state"] is None else out), bad
    rng = r.get("range")
    ids = r.get("ids") if isinstance(r.get("ids"), list) else []
    good = [x for x in ids if isinstance(x, str) and HEX.fullmatch(x)]
    if len(good) != len(ids):
        bad.append("ids")
    out |= {"page": one("page", num, None, True), "method": one("method", lambda v: v in METHODS), "cursor": one("cursor", like(HEX)), "at": one("at", when), "status": one("status", lambda v: v in PAGE_STATUS, None, True),
            "range": list(rng) if isinstance(rng, (list, tuple)) and len(rng) == 2 and all(num(x) for x in rng) else None,
            "filters": one("filters", lambda v: isinstance(v, str) and bool(re.fullmatch(r"ok|unknown|mismatch:[a-z-]{1,20}", v)), "unknown"),
            "extracted": one("extracted", num, None, True), "dupes": one("dupes", num, None, True), "parseFailed": one("parseFailed", num, None, True),
            "skipped": {k: n for k, n in counts(r.get("skipped")).items() if k in SKIPS}, "ids": good, "saved": one("saved", lambda v: v in ("ok", "failed"))}
    if isinstance(r.get("skipped"), dict) and sum(1 for n in r["skipped"].values() if n) != len(out["skipped"]):
        bad.append("skipped")
    return (None if out["status"] is None else out), bad


# ---- What can go wrong, in words for whoever fixes it -----------------------------------------------------------------
# cause: (how bad, what it is, likely module, fix, regression test). "outside": nothing in the code is known to be wrong.
CAUSES = {
    "called-complete": ("critical", "A search was called read to the end, and its own numbers say it wasn't", "tools/traverse.py (how a search ends)", "Call it complete only on the site's own last page and, when its total is exact, when that many were found.", "A list of 67 whose page 2 is refused after 30 must end as partial, 37 unseen."),
    "page-sum": ("high", "Cards on a page that became neither an offer, a skip with a reason, nor a failed read", "src/lib/deal/collect.ts and tools/traverse.py", "Count the cards apart from the reader, and give every card it drops a reason.", "A page of 30 cards with 2 without a price and 1 broken: 27 + 2 + 1 = 30."),
    "page-distinct": ("high", "Offers read from a page that are neither different nor repeats", "tools/traverse.py (ids of a page)", "Work out repeats from the offers' ids, within one search.", "The same sponsored card on two pages counts once, and once as a repeat."),
    "job-sum": ("high", "A search's own total doesn't match its pages", "tools/traverse.py (the record at a search's end)", "Add the search's figures up from the page records it logged.", "Three pages of 30, 30 and 7: the search says 3 pages, 67 cards, 67 offers."),
    "search-not-ended": ("high", "Pages were read for a search that never said how it ended", "tools/traverse.py, or the run stopped", "Log a search's end in a finally, whatever stopped it.", "An error on page 2 still leaves one end record: partial, 1 page."),
    "save-failed": ("high", "Pages that were read and not saved", "tools/auto_collect.py (take, nation_take) and src/app/api/collector/route.ts (op add)", "Keep the page's place, and read or send it again next run. Never count it as done.", "VinVerdict answers 503: the offers are failed, not ruled out, and the search isn't marked as read."),
    "no-disposition": ("high", "Offers sent to VinVerdict whose answer doesn't say what became of them", "src/app/api/collector/route.ts (`ends` of op add) and src/lib/searches/ends.ts", "Every item sent gets one code back, in the same order.", "81 items with a repeat, a broken link and a card without a price: 81 codes."),
    "compare-sum": ("high", "Offers that fit and have no comparison, no reason and no place in line", "src/app/api/collector/route.ts (`fitEnds` of op run) and src/lib/searches/ends.ts", "Say compared, or why not, for every listing of the run's report.", "400 fits in, 400 codes out."),
    "new-over-saved": ("medium", "VinVerdict called more offers new than its database added", "src/app/api/collector/route.ts (saveCards, saveProfile)", "Work out new and known from the same rows the save uses.", "A listing another search saved first isn't new twice."),
    "unreadable-offers": ("medium", "Offers VinVerdict couldn't read as a car (no price, no year, or not a listing)", "src/lib/deal/collect.ts", "Look at a page of that site by hand: it may have changed.", "A fixture of the site's card today reads as a car."),
    "parse-failed": ("medium", "Cards on a page the reader failed on", "src/lib/deal/collect.ts", "Look at a page of that site by hand: it may have changed.", "A fixture of the site's card today reads as a car."),
    "none-fit": ("medium", "A site whose offers are read every time and never fit", "src/lib/searches/match.ts, or that site's address in tools/auto_collect.py (site_url)", "See the reasons: a filter the site ignores, or a word its cards don't show (\"hybrid\").", "One real card of that site that should fit, does."),
    "filter-mismatch": ("high", "A site showed other filters than the ones asked for", "tools/auto_collect.py (site_url, fb_url, cl_url) and tools/profile_jobs.py (url_of)", "Check that site's address by hand and fix its parameters.", "The page's visible filters, read from a fixture, match the search."),
    "pager-stuck": ("medium", "The next page was the same page, page 1 again, or the place in the list stopped moving", "tools/traverse.py (that site's paging)", "Check that site's next control by hand; don't count the repeat as a page.", "A next control that returns page 1 ends the search as partial."),
    "slow-page": ("medium", "Pages that didn't load, or not all the way", "tools/auto_collect.py (load_all) and tools/traverse.py", "Try it again later in the run; if it's every run, the site may have changed.", "A page that times out once and loads the second time counts once."),
    "list-cap": ("medium", "A site stops its list before the end", "tools/profile_jobs.py (_split) and tools/traverse.py", "Split the search by year, price or area. Cars without a year or price need a search of their own.", "600 offers behind a cap of 400 are found by two halves, the edge years once."),
    "unverified-site": ("medium", "A site whose paging nobody has verified", "tools/traverse.py (its list of sites)", "Check its first, middle and last page by hand, then add it.", "A fixture of each control that site uses."),
    "refused": ("outside", "Sites that refused the PC (a bot check, a log-in page, 403 or 429)", "none: the refusal is respected", "Nothing to get around. It's asked again at the time shown; other sources may have the same cars.", "A refusal is never an empty list, and never marks a car as sold."),
    "nationwide-not-given": ("high", "The nationwide search is on, and VinVerdict didn't give it to this collector", "tools/auto_collect.py (reach: profile 1), or an old copy on the PC", "Update the collector on the PC and check what the scheduled task runs.", "A collector that doesn't say profile 1 gets a run that says the nationwide search is missing."),
    "no-budget-turn": ("high", "The nationwide search is on and its low-price searches got no turn", "tools/profile_jobs.py (Turns.pick)", "Keep at least one low-price search in every run; when all its sites are resting, log it as not run, cooling down, with the next try.", "28 runs with sites going down: each has a low-price search, or says when the next is."),
    "missed-slots": ("high", "Search times that came and went with no search", "the PC was off or asleep, or the scheduled task didn't start", "Check the PC's sleep settings and the task's last result. Nothing can be read back for that time.", "A run 14 hours after the last one names the slots between them."),
    "run-stopped": ("high", "A search that never finished", "tools/auto_collect.py (see that run's log in runs)", "Read the end of its log.", "A killed run's lines become a report that says it was cut short."),
    "bad-records": ("medium", "Records this report couldn't use", "whoever logged them (tools/traverse.py or tools/auto_collect.py)", "Send the fields of the shared format, in its units.", "Each kind of record with one wrong field: the field is dropped and named."),
    "no-page-records": ("medium", "This run kept no record of its pages, so what it read can't be checked", "tools/auto_collect.py (pages aren't read through tools/traverse.py)", "Log one record a page and one a search.", "A run with pages has as many page records."),
}
SEVERITY = {"critical": 0, "high": 1, "medium": 2, "low": 3, "outside": 4}
STOP_CAUSE = {"blocked": "refused", "login": "refused", "http-403": "refused", "http-429": "refused", "filter-mismatch": "filter-mismatch", "same-page": "pager-stuck", "redirected-first": "pager-stuck", "stuck-cursor": "pager-stuck",
              "timeout": "slow-page", "incomplete-render": "slow-page", "cap": "list-cap", "unverified": "unverified-site"}


class Defects:
    def __init__(self):
        self.by: dict[str, dict] = {}

    def add(self, cause: str, n: int, expected: str, actual: str, example: str = "") -> None:
        d = self.by.setdefault(cause, {"cause": cause, "severity": CAUSES[cause][0], "what": CAUSES[cause][1], "n": 0, "places": 0, "expected": expected, "actual": actual, "examples": [],
                                       "module": CAUSES[cause][2], "fix": CAUSES[cause][3], "test": CAUSES[cause][4]})
        d["n"] += n
        d["places"] += 1
        if example and len(d["examples"]) < 5:
            d["examples"].append(example)

    def rows(self) -> list[dict]:
        return sorted(self.by.values(), key=lambda d: (SEVERITY[d["severity"]], -d["n"], d["cause"]))


# ---- The report, from the lines alone ---------------------------------------------------------------------------------
ACCEPTED = ("new", "known", "saved")


def settle(was: str | None, now: str) -> str:
    """An offer's one disposition after it was sent again in the same run: a save that failed never undoes one that
    worked, and the copy on the next page doesn't make a new offer a known one."""
    if was is None or was.startswith("failed"):
        return now
    if now.startswith("failed") or now in ("same", "unsaid") or (was in ACCEPTED and now in ACCEPTED):
        return was
    return now


def offers_of(lane: str, recs: list[dict], defects: Defects) -> dict | None:
    """What became of the offers one lane sent to VinVerdict, each counted once. None when nothing says."""
    final: dict[str, str] = {}
    source: dict[str, str] = {}
    sent = retried = 0
    opened, earlier = set(), set()
    for r in recs:
        for oid, site, code in r["items"]:
            if r.get("opened"):
                (opened if oid in final else earlier).add(oid)
                # Its own page can rule out what its card let in. A page opened for an older offer isn't one of this run's finds.
                if oid in final and not code.startswith("failed"):
                    final[oid] = settle(final[oid], code)
                continue
            sent += 1
            if final.get(oid, "").startswith("failed"):
                retried += 1
            final[oid] = settle(final.get(oid), code)
            source.setdefault(oid, site)
        fresh = sum(1 for x in r["items"] if x[2] == "new")
        if not r.get("opened") and r.get("added") is not None and fresh > r["added"]:
            defects.add("new-over-saved", fresh - r["added"], "as many new offers as the database added", f"{fresh} called new, {r['added']} added", LANE_NAME[lane])
    if not sent and not opened and not earlier:
        return None
    n, why = Counter(), {"excluded": Counter(), "failed": Counter(), "waiting": Counter()}
    for oid, code in final.items():
        kind, _, reason = code.partition(":")
        kind = {"out": "excluded", "near": "excluded", "same": "unsaid"}.get(kind, kind)
        n[kind] += 1
        if kind in why:
            why[kind][("just-outside-" if code.startswith("near") else "") + (reason or "no-reason")] += 1
    accepted = n["new"] + n["known"] + n["saved"]
    lost = len(final) - accepted - n["excluded"] - n["failed"] - n["waiting"]
    if lost:
        defects.add("no-disposition", lost, f"{len(final)} offers, each with one outcome", f"{lost} without one", LANE_NAME[lane])
    if why["failed"]["unreadable"]:
        defects.add("unreadable-offers", why["failed"]["unreadable"], "every offer read as a car", f"{why['failed']['unreadable']} of {len(final)} couldn't be", LANE_NAME[lane])
    if why["failed"]["not-saved"]:
        defects.add("save-failed", why["failed"]["not-saved"], "every page's offers saved", f"{why['failed']['not-saved']} offers weren't", LANE_NAME[lane])
    # Each site's offers: read often and never fitting says something's wrong with the search, not with the cars.
    for site in sorted(set(source.values()) - {"other"}) if accepted else []:
        mine = [final[o] for o in final if source.get(o) == site]
        if len(mine) >= 20 and not any(c in ACCEPTED for c in mine):
            top = Counter(c.partition(":")[2] for c in mine if c.startswith(("out:", "near:"))).most_common(2)
            defects.add("none-fit", len(mine), "some of a site's offers fit, as on the others", f"{len(mine)} read, 0 fit" + (f" ({', '.join(f'{k} {c}' for k, c in top)})" if top else ""), f"{LANE_NAME[lane]}, {SITE_NAME.get(site, site)}")
    return {
        "occurrences": sent, "submitted": len(final), "duplicate": sent - len(final), "retried": retried, "accepted": accepted,
        # Which of the accepted are new isn't known when VinVerdict couldn't read its list to the end (or is an older version).
        "new": None if n["saved"] else n["new"], "known": None if n["saved"] else n["known"],
        "excluded": n["excluded"], "failed": n["failed"], "waiting": n["waiting"], "unexplained": lost,
        "reasons": {k: dict(c.most_common()) for k, c in why.items() if c}, "opened": {"ofThisRun": len(opened), "ofEarlierRuns": len(earlier)},
        "_ids": {o for o, c in final.items() if c in ACCEPTED},
    }


def comparison_of(ids: set[str], ends: dict[str, str] | None, lane: str, defects: Defects) -> dict | None:
    """Price comparisons of the offers a lane accepted in this run. None when VinVerdict didn't say."""
    if ends is None:
        return None
    n, why = Counter(), Counter()
    for oid in ids:
        code = ends.get(oid)
        kind, _, reason = (code or "waiting:left-out-of-report").partition(":")
        n[kind] += 1
        if kind == "unavailable":
            why[reason or "no-reason"] += 1
    lost = len(ids) - n["compared"] - n["unavailable"] - n["failed"] - n["waiting"]
    if lost:
        defects.add("compare-sum", lost, f"{len(ids)} offers that fit: compared, waiting, not possible or failed", f"{lost} none of these", LANE_NAME[lane])
    return {"of": len(ids), "compared": n["compared"], "unavailable": n["unavailable"], "failed": n["failed"], "waiting": n["waiting"], "unexplained": lost, "reasons": dict(why.most_common())}


def comparable_total(job: dict, pages: list[dict]) -> tuple[int | None, str]:
    """A search's total when it can be compared with what was found, else why it can't be. Only from pages that showed."""
    pages = [p for p in pages if p["status"] in ("ok", "empty", "partial")]
    # Lists side by side each have a total of their own: the search's is their sum.
    totals = [job["total"]] if len({p.get("origin") for p in pages}) > 1 else [p["total"] for p in pages] or [job["total"]]
    kinds = {t["kind"] for t in totals}
    shown = [t["n"] for t in totals if t["n"] is not None]
    if not shown:
        return None, "the site shows no total"
    if "capped" in kinds or "estimated" in kinds:
        return None, "the site's total is rounded or stops at a limit"
    if any(p["filters"].startswith("mismatch") for p in pages):
        return None, "the site changed the filters"
    if len(set(shown)) > 1:
        return None, f"the total changed while it was read ({shown[0]:,} to {shown[-1]:,})"
    if not pages or any(p["filters"] != "ok" for p in pages):
        return None, "the filters weren't confirmed on every page"
    return shown[0], ""


def where(j: dict, page: int | None = None) -> str:
    """Which search, without a link or a car in it."""
    return f"{LANE_NAME[j['lane']]}, {SITE_NAME.get(j['source'], j['source'])}, search {j.get('query') or j['job']}" + (f", page {page}" if page else "")


def job_rows(pages: list[dict], jobs: list[dict], defects: Defects) -> list[dict]:
    """Each search of the run with its pages reconciled. A search is one (lane, source, job)."""
    key = lambda r: (r["lane"], r["source"], r["job"])  # noqa: E731
    by: dict[tuple, list[dict]] = {}
    for p in pages:
        by.setdefault(key(p), []).append(p)
    ended = {key(j): j for j in jobs}  # tried again in the same run: its last word
    out = []
    for k in dict.fromkeys([*(key(j) for j in jobs), *by]):
        # A page tried twice: its last reading that worked. A page of one of AutoTempest's lists side by side (`origin`) is its own
        # page, and what shows further down a page adds to it (2027-01-02: the report counted 50 of a search's 96 cards).
        last_of: dict[tuple, list[dict]] = {}
        for p in by.get(k, []):
            at = (p.get("origin") or "", p["page"] or 0)
            if at in last_of and p.get("method") == "scroll" and last_of[at][0]["status"] not in ("blocked", "failed"):
                last_of[at].append(p)
            elif at not in last_of or p["status"] in ("ok", "empty", "partial") or last_of[at][0]["status"] in ("blocked", "failed"):
                last_of[at] = [p]
        mine = [p for at in sorted(last_of) for p in last_of[at]]
        read = sum(1 for ps in last_of.values() if any(p["status"] in ("ok", "empty", "partial") for p in ps))
        runs: dict[str, list[int]] = {}
        for o, n in sorted(last_of):
            runs.setdefault(o, []).append(n)
        j = ended.get(k)
        if j is None:
            last = mine[-1]
            j = {"kind": "job", **{x: last.get(x) for x in ("lane", "source", "origin", "search", "job", "query", "total")}, "state": "blocked" if last["status"] == "blocked" else "partial", "stop": last["stop"],
                 "pages": None, "pagesExpected": None, "cards": None, "distinct": None, "attemptedAt": last["at"], "savedAt": None, "nextRetry": None}
            defects.add("search-not-ended", 1, "one end record a search", "none", where(j))
        ok = [p for p in mine if p["status"] in ("ok", "empty", "partial")]
        for p in mine:
            if p["cards"] is not None and None not in (p["extracted"], p["parseFailed"]):
                gap = p["cards"] - p["extracted"] - sum(p["skipped"].values()) - p["parseFailed"]
                if gap > 0:  # more is a listing outside the page's boxes, read all the same: nothing is lost
                    defects.add("page-sum", gap, f"{p['cards']} cards", f"{p['extracted']} read + {sum(p['skipped'].values())} skipped + {p['parseFailed']} failed", where(p, p["page"]))
            if None not in (p["extracted"], p["distinct"], p["dupes"]) and p["extracted"] != p["distinct"] + p["dupes"]:
                defects.add("page-distinct", abs(p["extracted"] - p["distinct"] - p["dupes"]), f"{p['extracted']} offers read", f"{p['distinct']} different + {p['dupes']} repeats", where(p, p["page"]))
            if p["parseFailed"]:
                defects.add("parse-failed", p["parseFailed"], "every card read", f"{p['parseFailed']} failed", where(p, p["page"]))
            if p["saved"] == "failed":
                defects.add("save-failed", p["distinct"] or 1, "a page that's read is saved", "it wasn't", where(p, p["page"]))
        ids = {i for p in mine for i in p["ids"]}
        known = all(p["distinct"] is None or len(set(p["ids"])) == p["distinct"] for p in mine) and bool(mine)
        found = len(ids) if known else j["distinct"]
        cards = [p["cards"] for p in ok]
        cards = None if not cards or None in cards else sum(cards)
        # Taken up where an earlier run left it: its pages don't run from 1 without a hole.
        resumed = any(ns != list(range(1, len(ns) + 1)) for ns in runs.values())
        if j["pages"] is not None and mine and j["pages"] != read and j["pages"] != len(last_of) and not resumed:
            defects.add("job-sum", abs(j["pages"] - read), f"{read} pages read", f"the search says {j['pages']}", where(j))
        if j["cards"] is not None and cards is not None and j["cards"] != cards and not resumed:
            defects.add("job-sum", abs(j["cards"] - cards), f"{cards} cards on its pages", f"the search says {j['cards']}", where(j))
        if j["distinct"] is not None and known and (j["distinct"] < len(ids) or (j["distinct"] > len(ids) and not resumed)):
            defects.add("job-sum", abs(j["distinct"] - len(ids)), f"{len(ids)} different offers on its pages", f"the search says {j['distinct']}", where(j))
        total, why_not = comparable_total(j, mine)
        # A search taken up where an earlier run left it: what that run found counts, when the search says so.
        have = max(x for x in (found, j["distinct"], 0) if x is not None) if resumed else found
        state, short = j["state"], None
        if total is not None and have is not None and have < total:
            short = total - have
        if state in TO_THE_END:
            wrong = [w for w in (
                f"{short} of {total} unseen" if short else "", f"page {mine[-1]['page']} {mine[-1]['status']}" if mine and mine[-1]["status"] in ("blocked", "failed", "partial") else "",
                f"{read} of {j['pagesExpected']} pages" if j["pagesExpected"] and mine and not resumed and read < j["pagesExpected"] else "",
                f"it stopped on \"{j['stop']}\"" if j["stop"] not in ("end", "end-no-total", None) else "", "a page wasn't saved" if any(p["saved"] == "failed" for p in mine) else "",
                "no page was read" if not ok and not j["pages"] else "") if w]
            if wrong:
                defects.add("called-complete", short or 1, "read to the end", "; ".join(wrong), where(j))
                state = "partial"
        cause = STOP_CAUSE.get(j["stop"] or "")
        if cause and state not in TO_THE_END:
            defects.add(cause, 1, "read to the end", STOP_TEXT[j["stop"]], where(j, mine[-1]["page"] if mine else None))
        out.append({
            "lane": j["lane"], "source": j["source"], "origin": j.get("origin"), "search": j.get("search"), "job": j["job"], "query": j["query"], "state": state, "stop": j["stop"],
            "pages": read, "pagesExpected": j["pagesExpected"], "lastPage": ok[-1]["page"] if ok else None, "cards": cards if mine else j["cards"],
            "extracted": None if not ok or any(p["extracted"] is None for p in ok) else sum(p["extracted"] for p in ok), "skipped": dict(sum((Counter(p["skipped"]) for p in ok), Counter())),
            "parseFailed": None if not ok or any(p["parseFailed"] is None for p in ok) else sum(p["parseFailed"] for p in ok),
            "distinct": have, "ofTotal": total, "noTotal": why_not or None, "unseen": short, "pagesRecorded": bool(mine),
            "attemptedAt": j["attemptedAt"] or next((p["at"] for p in reversed(mine) if p["at"]), None), "savedAt": j["savedAt"], "nextRetry": j["nextRetry"], "_ids": ids,
        })
    return out


# Why a site gave the nationwide search nothing, from the collector's own words (they can hold an error's text, which stays out).
REFUSALS = (("bot check", "blocked"), ("log in", "login"), ("HTTP 403", "http-403"), ("HTTP 429", "http-429"), ("showed no cars", "showed-nothing"), ("didn't save", "save-failed"))


def nation_record(c: dict, waits: list) -> dict:
    """The nationwide search's own account of the run (profile_jobs.Turns: coverage and waits with every region), as counts,
    codes and times only."""
    code = lambda v: v if isinstance(v, str) and CODE.fullmatch(v) else None  # noqa: E731
    at = lambda v: v if secs(v) is not None else None  # noqa: E731
    hours = lambda v: v if isinstance(v, (int, float)) and not isinstance(v, bool) and 0 <= v < 1e6 else None  # noqa: E731
    of = lambda v: v if isinstance(v, dict) else {}  # noqa: E731
    rows = lambda v: [x for x in v if isinstance(x, dict) and code(x.get("id"))] if isinstance(v, list) else []  # noqa: E731
    nums = lambda v: {k: n for k, n in of(v).items() if CODE.fullmatch(str(k).lower()) and _n(n) is not None}  # noqa: E731

    def waiting(v) -> list[dict]:
        out = []
        for w in rows(v):
            x = {"id": w["id"], "jobs": _n(w.get("jobs")), "never": _n(w.get("never")), "typical": hours(w.get("typical")), "worst": hours(w.get("worst")), "next": at(w.get("next")), "retry": at(w.get("retry"))}
            if r := of(w.get("regions")):
                x["regions"] = {"total": _n(r.get("total")), "never": _n(r.get("never")), "typical": hours(r.get("typical")), "worst": hours(r.get("worst")), "oldest": [h for h in r.get("oldest") or [] if code(h)],
                                **({"last": {h: at(t) for h, t in of(r["last"]).items() if code(h)}} if "last" in r else {})}
            if m := nums(w.get("models")):
                x["models"] = m
            out.append(x)
        return out

    b, rnd = of(c.get("budget")), of(c.get("round"))
    return {
        "kind": "nation", "slot": c.get("slot") if SLOT.fullmatch(str(c.get("slot"))) else None, "worker": c.get("worker") if c.get("worker") in ("finished", "stopped") else None, "reach": c.get("reach") if c.get("reach") in ("complete", "partial", "none") else None,
        "jobs": nums(c.get("jobs")), "cars": nums(c.get("cars")), "round": {**nums(rnd), "next": at(rnd.get("next")), "full": at(rnd.get("full"))},
        "sources": [{"id": s["id"], **{k: _n(s.get(k)) for k in ("tried", "read", "listings")}, "lastSuccess": at(s.get("lastSuccess")), "nextRetry": at(s.get("nextRetry")),
                     "why": next((k for w, k in REFUSALS if w in s["why"]), "failed") if isinstance(s.get("why"), str) else None} for s in rows(c.get("sources"))],
        "waits": waiting(waits),
        "budget": {"max": _n(b.get("max")), "state": b.get("state") if b.get("state") in ("read", "partial", "failed", "cooling-down", "not-run") else None, "jobs": nums(b.get("jobs")), "cars": nums(b.get("cars")), "waiting": _n(b.get("waiting")), "noPrice": _n(b.get("noPrice")),
                   **{k: at(b.get(k)) for k in ("lastSuccess", "general", "hybrid", "others", "nextRetry", "next")}, "waits": waiting(b.get("waits"))} if b else None,
    }


def nation_jobs(nat: dict, lane: str) -> dict | None:
    """The lane's own part of the nationwide search's pages: the low-price ones, or all the others. None when it wasn't said."""
    low = (nat.get("budget") or {}).get("jobs")
    if lane == "budget":
        return low or None
    mine = nat.get("jobs") or None
    return mine and {k: max(0, n - (low or {}).get(k, 0)) for k, n in mine.items()}


def nation_state(jobs: dict, said: str | None = None) -> str:
    """One word for its pages of this run. A page that couldn't be read is never a success, whatever became of the rest."""
    planned, read = jobs.get("planned", 0), jobs.get("read", 0)
    if read and read == planned:
        return "complete" if jobs.get("toEnd") == planned else "pages-read"
    if read:
        return "partial"
    if said == "cooling-down":
        return said
    return "failed" if jobs.get("failed", 0) + jobs.get("refused", 0) else "not-run"


def lane_state(rows: list[dict], offers: dict | None) -> str:
    """One word for a lane's searches of this run."""
    if not rows:
        return "read" if offers and offers["occurrences"] else "unknown"
    tried = [r for r in rows if r["state"] != "not-run"]
    if not tried:
        return "not-run"
    states = {r["state"] for r in rows}
    if states <= set(TO_THE_END):
        return "complete"
    if all(r["state"] == "blocked" and not r["pages"] for r in tried):
        return "blocked"
    return "failed" if all(r["state"] in ("failed", "blocked") and not r["pages"] for r in tried) else "partial"


def source_rows(rows: list[dict]) -> list[dict]:
    """A lane's searches by site. Different offers are counted over the ids, so a car in two searches counts once."""
    out = []
    for site in dict.fromkeys(r["source"] for r in rows):
        mine = [r for r in rows if r["source"] == site]
        add = lambda k: None if any(r[k] is None for r in mine if r["pages"]) or not any(r["pages"] for r in mine) else sum(r[k] for r in mine if r["pages"])  # noqa: E731
        whole = all(r["pagesRecorded"] or not r["pages"] for r in mine)
        expected = None if any(r["pagesExpected"] is None for r in mine) else sum(r["pagesExpected"] for r in mine)
        out.append({"source": site, "searches": len(mine), "states": dict(Counter(r["state"] for r in mine)), "stops": dict(Counter(r["stop"] for r in mine if r["stop"])), "pages": sum(r["pages"] for r in mine), "pagesExpected": expected,
                    "cards": add("cards"), "extracted": add("extracted"), "parseFailed": add("parseFailed"), "skipped": dict(sum((Counter(r["skipped"]) for r in mine), Counter())),
                    "distinct": len(set().union(*(r["_ids"] for r in mine))) if whole and any(r["pages"] for r in mine) else None, "nextRetry": min((r["nextRetry"] for r in mine if r["nextRetry"]), default=None)})
    return out


def build(records: list[dict], before: dict | None = None, kept: dict | None = None) -> dict:
    """The whole report from a run's lines. `before`: the last comparable run's report. `kept`: what earlier runs left
    (each lane's last success, each defect's history)."""
    kept = kept or {}
    one = lambda kind: next((r for r in reversed(records) if r["kind"] == kind), {})  # noqa: E731
    many = lambda kind: [r for r in records if r["kind"] == kind]  # noqa: E731
    start, end, plan, work, stages = one("start"), one("end"), one("plan"), one("work"), one("fits")
    defects = Defects()
    for r in many("bad"):
        defects.add("bad-records", 1, "a record with the shared fields", f"wrong: {', '.join(r['fields'])}", r.get("of", ""))
    pages, jobs = many("page"), many("job")
    rows = job_rows(pages, jobs, defects)
    ends = {i: c for i, c in stages["items"]} if stages.get("items") is not None else None
    shown = set(stages.get("shown") or []) if stages.get("shown") is not None else None
    nationwide, nat = plan.get("nationwide", "unknown"), one("nation")
    if nationwide == "not-given":
        defects.add("nationwide-not-given", 1, "the nationwide search, as it's on", "a collector without it")
    started, at = start.get("at"), end.get("at") or (records[-1].get("at") if records else None) or start.get("at")
    read_pages = any(r["kind"] == "sent" and not r.get("opened") and r["lane"] not in ("dealer",) for r in records)
    if not pages and not jobs and read_pages:
        defects.add("no-page-records", 1, "a record a page", "none")

    lanes, gaps_known, gaps_unknown, budget = [], [], Counter(), []
    accepted_all: dict[str, set[str]] = {}
    for lane in ORDER:
        mine = [r for r in rows if r["lane"] == lane]
        sent = [r for r in many("sent") if r["lane"] == lane]
        offers = offers_of(lane, sent, defects)
        dealer = [r for r in many("dealer")] if lane == "dealer" else []
        if dealer:
            ran = [d for d in dealer if d["ran"]]
            add = lambda k: None if not ran or any(d.get(k) is None for d in ran) else sum(d[k] for d in ran)  # noqa: E731, B023
            checked, fit, new = add("checked"), add("fit"), add("added")
            offers = {"occurrences": checked, "submitted": checked, "duplicate": None, "retried": 0, "accepted": fit, "new": new, "known": None if None in (fit, new) else max(0, fit - new), "excluded": None if None in (checked, fit) else max(0, checked - fit),
                      "failed": 0 if ran else None, "waiting": None, "unexplained": None, "reasons": {}, "opened": {"ofThisRun": 0, "ofEarlierRuns": 0}, "_ids": {i for d in ran for i in d["ids"]}}
            for d in dealer:
                if not d["ran"]:
                    budget.append({"lane": "dealer", "source": d["source"], "code": d["why"], "n": 1})
        for s in many("offers"):
            if s["lane"] == lane and offers is None:
                offers = {"occurrences": None, "submitted": None, "duplicate": None, "retried": 0, "accepted": None, "new": None, "known": None, "excluded": None, "failed": None, "waiting": None, "unexplained": None, "reasons": {}, "opened": None, "_ids": set()}
            if s["lane"] == lane and offers.get(s["stage"], 0) is None:
                offers[s["stage"]] = s["n"]
                if s["reasons"]:
                    offers["reasons"][s["stage"]] = s["reasons"]
        ids = offers["_ids"] if offers else set()
        accepted_all[lane] = ids
        compared = comparison_of(ids, ends, lane, defects) if offers and lane != "market" else None
        if compared and dealer and (offers["accepted"] or 0) > len(ids):
            # The dealer search names 40 of its cars at most; the rest are saved, and compared on the board.
            compared["waiting"] += offers["accepted"] - len(ids)
            compared["of"] = offers["accepted"]
        active = plan.get("lanes", {}).get(lane)
        off = nationwide == "off" and lane in ("nationwide", "budget")
        if off:
            state = "switched-off"
        elif dealer:
            state = "searched" if any(d["ran"] for d in dealer) else "not-run"
        elif plan and lane in ("camry", "accord") and not active:
            state = "no-search"
        else:
            state = lane_state(mine, offers)
        own = nation_jobs(nat, lane) if lane in ("budget", "nationwide") and not off else None
        low = (nat.get("budget") or {}) if lane == "budget" and not off else {}
        if own and not mine:
            # No record of its pages: what the nationwide search itself counted.
            state = nation_state(own, low.get("state"))
        resting = state == "cooling-down" and low.get("nextRetry")
        if lane == "budget" and nationwide == "on" and not mine and not sent and not (own or {}).get("planned") and not resting:
            defects.add("no-budget-turn", 1, "one low-price search or more", "none, and no reason", str(start.get("slot")))
        good = [r for r in mine if r["pages"] and (r["savedAt"] or (r["state"] in TO_THE_END and not r["distinct"]))]
        saved = [s["at"] for s in sent if not s.get("opened") and any(i[2] in ACCEPTED or i[2].startswith(("out", "near")) for i in s["items"])]
        now_ok = max([*(r["savedAt"] or r["attemptedAt"] for r in good if r["savedAt"] or r["attemptedAt"]), *saved, *(d["at"] for d in dealer if d["ran"])], default=None)
        was = (kept.get("lanes") or {}).get(lane) or {}
        if low.get("lastSuccess") and low["lastSuccess"] > (now_ok or was.get("lastSuccess") or ""):
            # Its own memory goes back further than these reports.
            was = {**was, "lastSuccess": low["lastSuccess"], "slot": slot_name(secs(low["lastSuccess"]))}
        tried = max([*(r["attemptedAt"] for r in mine if r["attemptedAt"] and r["state"] != "not-run"), *(s["at"] for s in sent if not s.get("opened")), *(d["at"] for d in dealer if d["ran"])], default=None)
        last = {"at": now_ok, "slot": start.get("slot")} if now_ok else {"at": was.get("lastSuccess"), "slot": was.get("slot")}
        retries = [r["nextRetry"] for r in mine if r["nextRetry"]]
        # The next scheduled time, or later when every site of the lane asked to be left alone past it.
        coming = iso(slot_start(secs(at) or time.time()) + SLOT_S)
        nxt = None if state in ("switched-off", "no-search") else max(coming, min(retries)) if retries and len(retries) == len(mine) else max(coming, low["nextRetry"]) if resting else low.get("next") or coming
        found = len(set().union(*(r["_ids"] for r in mine))) if mine and any(r["pages"] for r in mine) and all(r["pagesRecorded"] or not r["pages"] for r in mine) else None
        w = (work.get("lanes") or {}).get(lane)
        if state == "unknown" and lane == "other":
            continue
        lanes.append({
            "lane": lane, "state": state, "searches": dict(Counter(r["state"] for r in mine)), "pagesRecorded": bool(mine) and any(r["pagesRecorded"] for r in mine), "sources": source_rows(mine), "distinct": found,
            "offers": {k: v for k, v in offers.items() if k != "_ids"} if offers else None, "comparison": compared, "shown": None if shown is None or not offers else len(ids & shown), "deep": w, "planned": own,
            "lastAttempt": tried or was.get("lastAttempt"), "lastSuccess": last["at"], "lastSlot": last["slot"], "next": nxt,
        })
        for r in mine:
            if r["unseen"]:
                gaps_known.append({"lane": lane, "source": r["source"], "query": r["query"], "found": r["distinct"], "of": r["ofTotal"], "unseen": r["unseen"], "stop": r["stop"], "afterPage": r["lastPage"] or 0})
            elif r["ofTotal"] is None and r["state"] not in ("not-run",) and r["state"] not in TO_THE_END:
                gaps_unknown[(lane, r["source"], "stopped early, and " + r["noTotal"])] += 1
            elif r["ofTotal"] is None and r["state"] in TO_THE_END:
                gaps_unknown[(lane, r["source"], "read to the end, but " + r["noTotal"])] += 1
            elif r["state"] == "not-run":
                gaps_unknown[(lane, r["source"], "not searched this run")] += 1
            if r["pages"] and r["cards"] is None:
                gaps_unknown[(lane, r["source"], "its cards weren't counted apart from the reader")] += 1
        for (code, site), n in Counter((r["stop"], r["source"]) for r in mine if r["stop"] in ("budget", "cap", "cooling-down")).items():
            budget.append({"lane": lane, "source": site, "code": code, "n": n})
        if offers and offers["waiting"]:
            budget.append({"lane": lane, "source": None, "code": "no-room-to-save", "n": offers["waiting"]})
    budget += [{"lane": None, "source": None, "code": "deep-checks", "n": 1}] if many("deep-stop") else []

    u = start.get("unobserved")
    if u and u["slots"]:
        skipped = [s for s in u["slots"] if s["why"] != "unobserved"]
        if len(skipped) < len(u["slots"]):
            defects.add("missed-slots", len(u["slots"]) - len(skipped), "a search every 6 hours", f"none between {u['from'] or 'an unknown time'} and {u['to']}", ", ".join(s["slot"] for s in u["slots"] if s["why"] == "unobserved")[:160])
    finished = bool(end) and not end.get("why")
    if not finished:
        defects.add("run-stopped", 1, "a search that finishes", end.get("why") or "cut short: no end was written", str(start.get("run")))

    return {
        "rev": REV, "run": start.get("run"), "slot": start.get("slot"), "worker": start.get("worker", "pc"), "version": start.get("version", "unknown"), "started": started, "ended": at if end else None, "finished": finished,
        "late": start.get("late"), "unobserved": u, "nationwide": nationwide, "pagesRecorded": bool(pages), "lanes": lanes, "nation": {k: v for k, v in nat.items() if k != "kind"} or None,
        "waiting": {k: work.get(k) for k in ("ofThisRun", "ofEarlierRuns", "oldest", "oldestLane", "overdue", "unaccounted")} if work else None,
        "alerted": stages.get("alerted"), "missedOffers": sorted(gaps_known, key=lambda g: -g["unseen"]), "notMeasurable": [{"lane": a, "source": b, "why": c, "n": n} for (a, b, c), n in gaps_unknown.most_common()],
        "budget": budget, "searches": [{k: v for k, v in r.items() if not k.startswith("_")} for r in rows], "trend": trend(rows, lanes, before), "defects": history(defects.rows(), kept.get("defects") or {}, bool(pages or jobs)),
    }


def trend(rows: list[dict], lanes: list[dict], before: dict | None) -> dict | None:
    """Against the last comparable run: only searches both of them made, since each run makes different ones."""
    if not before:
        return None
    old = {(r["lane"], r["source"], r["query"] or r["job"]): r for r in before.get("searches") or []}
    out = []
    for lane in lanes:
        both = [(r, old[k]) for r in rows if r["lane"] == lane["lane"] and (k := (r["lane"], r["source"], r["query"] or r["job"])) in old and None not in (r["distinct"], old[k]["distinct"])]
        was = next((x for x in before.get("lanes") or [] if x["lane"] == lane["lane"]), None)
        pick = lambda x, *path: None if x is None else pick(x.get(path[0]), *path[1:]) if path else x  # noqa: E731, B023
        out.append({"lane": lane["lane"], "sameSearches": len(both), "distinct": [sum(b["distinct"] for _, b in both), sum(a["distinct"] for a, _ in both)] if both else None,
                    **{k: [pick(was, *p), pick(lane, *p)] for k, p in (("accepted", ("offers", "accepted")), ("new", ("offers", "new")), ("compared", ("comparison", "compared")))}, "state": [was and was["state"], lane["state"]]})
    return {"run": before.get("run"), "slot": before.get("slot"), "version": before.get("version"), "lanes": out}


def history(rows: list[dict], known: dict, pages: bool) -> list[dict]:
    """Each defect with how long it has been there, and the ones of earlier runs this run didn't show."""
    out = []
    for d in rows:
        k = known.get(d["cause"]) or {}
        out.append({**d, "status": "still there" if k.get("quiet") == 0 else "back" if k else "new", "runs": (k.get("runs") or 0) + 1, "since": k.get("since")})
    now = {d["cause"] for d in rows}
    for cause, k in known.items():
        if cause in now or cause not in CAUSES or k.get("quiet", 0) >= 4:
            continue
        # A run without page records can't show a page's defect is gone.
        seen = pages or cause in ("missed-slots", "run-stopped", "nationwide-not-given", "no-disposition", "compare-sum", "unreadable-offers", "none-fit", "new-over-saved", "no-page-records")
        out.append({"cause": cause, "severity": CAUSES[cause][0], "what": CAUSES[cause][1], "n": 0, "places": 0, "status": f"not seen in {k.get('quiet', 0) + 1} run{'s' if k.get('quiet', 0) else ''}" if seen else "not checked: this run kept no page records", "runs": k.get("runs"), "since": k.get("since")})
    return out


# ---- In words ---------------------------------------------------------------------------------------------------------
STATE_TEXT = {"complete": "Read to the end", "partial": "Partial", "blocked": "Blocked", "failed": "Failed", "not-run": "Not searched this run", "switched-off": "Switched off", "no-search": "No active search", "cooling-down": "Nothing read: its sites asked to be left alone", "pages-read": "Every planned page read", "read": "Read, its pages weren't recorded", "searched": "Searched", "unknown": "Unknown: nothing was recorded"}
WHY_TEXT = {"recent": "searched in the last 20 hours", "quota": "the month's free lookups are kept for deep checks", "unread": "what's already saved couldn't be read", "feed-only-counted": "the feed is only counted, not saved", "not-said": "VinVerdict didn't say why",
            "no-room-to-save": "offers over this run's room, not saved", "deep-checks": "today's deep checks are used up", "budget": STOP_TEXT["budget"], "cap": STOP_TEXT["cap"], "cooling-down": STOP_TEXT["cooling-down"]}


def say(v, of=None) -> str:
    """A count, or "unknown"; with what it's out of when that's known to be something else."""
    a = "unknown" if v is None else f"{v:,}"
    return a if of is None else f"{a} of {of:,}"


def when(v: str | None) -> str:
    return "never recorded" if not v else v.replace("T", " ").replace("Z", " UTC") if len(v) < 15 else v[:16].replace("T", " ") + " UTC"


def source_line(lane: dict, s: dict) -> str:
    """One site of a lane: what was reached, and what stopped it."""
    done = sum(s["states"].get(k, 0) for k in TO_THE_END)
    tried = s["searches"] - s["states"].get("not-run", 0)
    what = "Not searched this run" if not tried else "Read to the end" if done == s["searches"] else "Blocked" if not s["pages"] and s["states"].get("blocked") else "Partial" if s["pages"] else "Failed"
    said = [f"{SITE_NAME.get(s['source'], s['source'])} · {what} · {done} of {s['searches']} searches to the end. {say(s['pages'])} {'of ' + format(s['pagesExpected'], ',') + ' ' if s['pagesExpected'] else ''}pages read" + ("" if s["pagesExpected"] else " (how many there are is unknown)")]
    if s["pages"]:
        skipped = sum(s["skipped"].values())
        said.append(f"{say(s['cards'])} cards seen, {say(s['extracted'])} read" + (f", {skipped} skipped ({', '.join(f'{k} {n}' for k, n in s['skipped'].items())})" if skipped else "") + (f", {s['parseFailed']} failed" if s["parseFailed"] else "") + f", {say(s['distinct'])} different offers")
    stops = {k: n for k, n in s["stops"].items() if k not in ("end", "end-no-total")}
    if stops:
        said.append("; ".join(f"{STOP_TEXT[k]} ({n})" for k, n in stops.items()) + (f"; asked again {when(s['nextRetry'])}" if s["nextRetry"] else ""))
    return ". ".join(said) + "."


WHY_NOT = {**STOP_TEXT, "showed-nothing": "the page showed no cars", "failed": "the page couldn't be read"}


def span(h: float | None) -> str:
    """Hours as read: days from three days on."""
    return "unknown" if h is None else f"{h / 24:.0f} days" if h >= 72 else f"{h:.0f} h" if h >= 1 else "under 1 h"


def wait_rows(name: str, waits: list[dict]) -> list[str]:
    """How long each site's searches, and its regions, have gone since they were last read and saved."""
    out = []
    for w in waits:
        g = w.get("regions") or {}
        out.append("| " + " | ".join([name, SITE_NAME.get(w["id"], w["id"]), say(w["jobs"]), say(w["never"]), span(w["typical"]) if w["typical"] is not None else "-", span(w["worst"]) if w["worst"] is not None else "-",
                                      *([say(g["total"]), say(g["never"]), f"{span(g['typical'])} / {span(g['worst'])}" if g["worst"] is not None else "-", ", ".join(g["oldest"]) or "-"] if g else ["-"] * 4),
                                      when(w["next"]) if w["next"] else "not within 15 days", when(w["retry"]) if w["retry"] else "-"]) + " |")
    return out


def nation_lines(n: dict, now: str = "") -> list[str]:
    """What the nationwide search did after his own searches. Getting through its list and covering the country are two things."""
    j, b, c, rnd = n["jobs"], n["budget"], n["cars"], n["round"]
    did = {"finished": "The PC got to the end of its list for this run", "stopped": "**The PC stopped before the end of its list**"}.get(n["worker"], "Whether the PC got to the end of its list isn't known")
    much = {"complete": "every planned search was read to its end", "partial": "only part of it was covered", "none": "no page was read"}.get(n["reach"], "how much was covered isn't known")
    if n["worker"] == "finished" and j.get("left"):
        did += f", leaving out {j['left']} pages whose site had refused it"
    out = [f"{did}; {much}. {say(j.get('read'))} of {say(j.get('planned'))} pages read ({say(j.get('toEnd'))} to the end of their list), {say(j.get('failed'))} showed nothing, {say(j.get('refused'))} refused, {say(j.get('left'))} left. {say(c.get('read'))} cards read, {say(c.get('saved'))} new saved.",
           "", f"This round: {say(rnd.get('read'))} of {say(rnd.get('total'))} searches read, {say(rnd.get('never'))} never yet. The last ones get their turn " + (f"around {when(rnd['next'])}." if rnd["next"] else "later than can be worked out.") + (f" The last full round ended {when(rnd['full'])}." if rnd["full"] else " No round has been finished yet.")]
    if b:
        x, k = b["jobs"], b["cars"]
        out += ["", f"Low prices (up to ${say(b['max'])}): {STATE_TEXT[nation_state(x, b['state'])].lower()}. {say(x.get('read'))} of {say(x.get('planned'))} pages read, {say(k.get('cars'))} cards read, {say(k.get('saved'))} new saved, {say(k.get('opened'))} listings opened, {say(b['waiting'])} waiting to be opened, {say(b['noPrice'])} without a price on their card."
                + (f" Its sites asked to be left alone, the first one until {when(b['nextRetry'])}." if b["nextRetry"] else ""),
                f"Last read: every sedan {when(b['general'])}, hybrids {when(b['hybrid'])}, other models {when(b['others'])}."]
    for s in n["sources"]:
        # A time that has gone by isn't one it's still left alone until.
        s = {**s, "nextRetry": s["nextRetry"] if (s["nextRetry"] or "") > now else None}
        if s["why"] or (not s["tried"] and s["nextRetry"]):
            out.append(f"- {SITE_NAME.get(s['id'], s['id'])}: {say(s['read'])} of {say(s['tried'])} pages read" + (f" ({WHY_NOT[s['why']]})" if s["why"] else "") + (f"; left alone until {when(s['nextRetry'])}" if s["nextRetry"] else "") + ".")
    if n["waits"]:
        out += ["", "Time since each site's searches were last read and saved. One never read has no time, so it's counted apart. Every region's own time is in the .json, under `nation`.", "",
                "| Searches | Site | How many | Never read | Typical | Longest | Regions | Never read | Typical / longest | Waited longest | Last one's turn | Left alone until |", "|---|---|---|---|---|---|---|---|---|---|---|---|",
                *wait_rows("All", n["waits"]), *wait_rows("Low prices", (b or {}).get("waits") or [])]
    return out


def markdown(r: dict) -> str:
    """The report in one page."""
    out = [f"# What the {when(r['slot'])} search covered", "",
           f"Run {r['run']} on the {'PC' if r['worker'] == 'pc' else 'cloud machine'}, version {r['version']}. Started {when(r['started'])}, " + (f"ended {when(r['ended'])}." if r["ended"] else "and never wrote an end.") + ("" if r["finished"] else " **It didn't finish.**")]
    if r["late"]:
        out.append(f"It started {r['late'] / 3600:.1f} hours after its slot began.")
    u = r["unobserved"]
    if u and u["slots"]:
        out += ["", f"**No search between {when(u['from'])} and {when(u['to'])}:** " + ", ".join(f"{s['slot']}{'' if s['why'] == 'unobserved' else ' (' + s['why'] + ')'}" for s in u["slots"]) + ". Nothing is known about that time."]
    elif u and not u["from"]:
        out += ["", "When the search before this one ran is unknown."]
    if r["nationwide"] in ("off", "unknown", "not-given"):
        out += ["", {"off": "**The nationwide search is switched off**, so its low-price searches are too. That isn't a result of zero cars. It's turned on in VinVerdict's Settings.", "unknown": "Whether the nationwide search is on isn't known: VinVerdict didn't say.",
                     "not-given": "**The nationwide search is on, but this collector wasn't given it** (an old copy on the PC)."}[r["nationwide"]]]
    if not r["pagesRecorded"]:
        out += ["", "This run kept no record of its pages. Pages, cards and how much of each site was read are unknown; only what was sent to VinVerdict is counted."]
    out += ["", "## By search", "", "| Search | This run | Different offers on its pages | Sent | Fit | Price compared | Deep checks done | Last success | Next try |", "|---|---|---|---|---|---|---|---|---|"]
    for x in r["lanes"]:
        o, c, d = x["offers"] or {}, x["comparison"] or {}, x["deep"] or {}
        quiet = x["state"] in ("switched-off", "no-search")
        out.append("| " + " | ".join([LANE_NAME[x["lane"]], STATE_TEXT[x["state"]], *(["-"] * 5 if quiet else [
            say(x["distinct"]), say(o.get("submitted")), say(o.get("accepted"), o.get("submitted")), say(c.get("compared"), c.get("of")) if x["comparison"] else "not compared here" if x["lane"] == "market" else "unknown",
            say(d.get("doneNow"), d.get("promising")) if x["deep"] else "unknown"]), when(x["lastSuccess"]), when(x["next"]) if x["next"] else "-"]) + " |")
    out += ["", "The same car can be in two searches, so the rows don't add up to a number of cars. \"Deep checks done\" is out of the promising offers in line, older ones included."]
    if r.get("nation"):
        out += ["", "## The nationwide search", "", *nation_lines(r["nation"], r["ended"] or r["started"] or "")]
    sites = [f"- {LANE_NAME[x['lane']]}: {source_line(x, s)}" for x in r["lanes"] for s in x["sources"]]
    if sites:
        out += ["", "## By site", "", *sites]
    left = []
    for x in r["lanes"]:
        o = x["offers"]
        if o and o["submitted"]:
            why = "; ".join(f"{k}: " + ", ".join(f"{a} {n}" for a, n in list(v.items())[:6]) for k, v in o["reasons"].items())
            left.append(f"- {LANE_NAME[x['lane']]}: {say(o['submitted'])} offers = {say(o['accepted'])} fit ({say(o['new'])} new, {say(o['known'])} known) + {say(o['excluded'])} ruled out + {say(o['waiting'])} waiting + {say(o['failed'])} failed"
                        + (f" + {o['unexplained']} UNEXPLAINED" if o["unexplained"] else "") + (f". {o['duplicate']} repeats not counted" if o["duplicate"] else "") + (f". {why}" if why else "") + ".")
        c = x["comparison"]
        if c and c["of"]:
            left.append(f"  Of the {c['of']} that fit: {c['compared']} compared, {c['unavailable']} with nothing to compare to" + (f" ({', '.join(f'{k} {n}' for k, n in c['reasons'].items())})" if c["reasons"] else "") + f", {c['waiting']} left out of the report, {c['failed']} not read back.")
    if left:
        out += ["", "## What became of the offers", "", *left]
    w = r["waiting"]
    if w:
        out += ["", "## Waiting for a deep check", "", f"{say(w['ofThisRun'])} found by this run and {say(w['ofEarlierRuns'])} from earlier runs. The oldest has waited since {when(w['oldest'])}" + (f" ({LANE_NAME[w['oldestLane']]})" if w["oldestLane"] else "") + f". Overdue: {say(w['overdue'])}. Without an outcome: {say(w['unaccounted'])}."]
    out += ["", "## Known to be missed", ""]
    out += [f"- {LANE_NAME[g['lane']]}, {SITE_NAME.get(g['source'], g['source'])}, search {g['query']}: {g['found']} of {g['of']:,} found, **{g['unseen']:,} unseen** after page {g['afterPage']} ({STOP_TEXT.get(g['stop'] or '', 'no reason given')})." for g in r["missedOffers"][:12]] or ["No search has a site total that proves offers were missed."]
    if len(r["missedOffers"]) > 12:
        out.append(f"- and {len(r['missedOffers']) - 12} more searches (in the .json).")
    if r["notMeasurable"]:
        out += ["", "## Can't be measured", "", *[f"- {LANE_NAME[g['lane']]}, {SITE_NAME.get(g['source'], g['source'])}: {g['n']} search{'es' if g['n'] != 1 else ''} {g['why']}." for g in r["notMeasurable"][:15]]]
    if r["budget"]:
        out += ["", "## Limits reached", "", *[f"- {LANE_NAME[b['lane']] + ': ' if b['lane'] else ''}{SITE_NAME.get(b['source'], b['source']) + ', ' if b['source'] else ''}{WHY_TEXT.get(b['code'], b['code'])} ({b['n']})." for b in r["budget"]]]
    t = r["trend"]
    out += ["", "## Against the run before", ""]
    if t:
        out.append(f"Run {t['run']} ({t['slot']}).")
        for x in t["lanes"]:
            if x["state"][1] in ("switched-off", "no-search"):
                continue
            same = f"{x['sameSearches']} searches made both times: {x['distinct'][0]:,} then {x['distinct'][1]:,} offers" if x["distinct"] else "no search made both times with a count"
            out.append(f"- {LANE_NAME[x['lane']]}: {same}. Fit {say(x['accepted'][0])} then {say(x['accepted'][1])}, new {say(x['new'][0])} then {say(x['new'][1])}, compared {say(x['compared'][0])} then {say(x['compared'][1])}.")
    else:
        out.append("No earlier run to compare with: one that finished, and recorded its pages if this one did.")
    open_ = [d for d in r["defects"] if d["n"]]
    out += ["", "## Defects", "", *([f"- **{d['severity']}** {d['what']}: {d['n']} ({d['status']})." for d in open_] or ["None found by these checks."]), "", "Details for the coding agent are in agent-findings.md."]
    return "\n".join(out) + "\n"


def findings(r: dict) -> str:
    """The run's defects for a coding agent."""
    out = [f"# Findings of run {r['run']} ({r['slot']}, version {r['version']})", "",
           "Worked out by tools/coverage.py from counts and codes. Nothing below is text from a listing or a site. An id is the first 12 hex digits of a search's or listing's sha256. Severity \"outside\" means no code is known to be at fault.", ""]
    open_ = [d for d in r["defects"] if d["n"]]
    for k, d in enumerate(open_, 1):
        out += [f"## {k}. {d['what']}", "", f"- Cause: `{d['cause']}`, severity {d['severity']}, {d['status']}" + (f" ({d['runs']} runs, since {d['since']})" if d.get("since") else ""), f"- Affected: {d['n']}, in {d['places']} place{'s' if d['places'] != 1 else ''}",
                f"- Expected: {d['expected']}", f"- Actual: {d['actual']}", *([f"- Examples: {'; '.join(d['examples'])}"] if d["examples"] else []), f"- Likely module: {d['module']}", f"- Fix: {d['fix']}", f"- Regression test: {d['test']}",
                f"- Reproduce: the records of this run are in coverage-{r['slot']}-{r['run']}.json, under `searches`; tools/test_coverage.py has a fixture for this cause.", f"- Retest: {'this run is the retest, and it is ' + d['status'] if d['status'] != 'new' else 'first seen in this run'}", ""]
    if not open_:
        out += ["No defects found by these checks. What they can't see is under \"Can't be measured\" in the run's report.", ""]
    gone = [d for d in r["defects"] if not d["n"]]
    if gone:
        out += ["## Found before, not in this run", "", *[f"- `{d['cause']}`: {d['status']}." for d in gone], ""]
    return "\n".join(out)


def summary(r: dict) -> dict:
    """What goes to VinVerdict with the run report: codes and counts only, a few KB (src/lib/searches/run-lanes.ts reads it)."""
    lanes = []
    for x in r["lanes"]:
        o, c, d = x["offers"] or {}, x["comparison"] or {}, x["deep"] or {}
        lanes.append({"lane": x["lane"], "state": x["state"], "searches": x["searches"], "pages": sum(s["pages"] for s in x["sources"]) if x["pagesRecorded"] else None, "distinct": x["distinct"], "sent": o.get("submitted"), "fit": o.get("accepted"), "new": o.get("new"),
                      "failed": o.get("failed"), "waiting": o.get("waiting"), "compared": c.get("compared"), "comparable": c.get("of"), "deep": d.get("doneNow"), "last": x["lastSuccess"], "slot": x["lastSlot"], "next": x["next"]})
    stuck = [(s["searches"] - sum(s["states"].get(k, 0) for k in TO_THE_END), x["lane"], s) for x in r["lanes"] for s in x["sources"] if set(s["stops"]) - {"end", "end-no-total"}]
    blocker = None
    if stuck:
        n, lane, s = max(stuck, key=lambda b: b[0])
        stop = max((k for k in s["stops"] if k not in ("end", "end-no-total")), key=lambda k: s["stops"][k])
        blocker = {"lane": lane, "source": s["source"], "stop": stop, "searches": n, "of": s["searches"], "pages": s["pages"], "pagesExpected": s["pagesExpected"], "next": s["nextRetry"]}
    u = r["unobserved"] or {}
    w = r["waiting"] or {}
    return {"rev": REV, "run": r["run"], "slot": r["slot"], "version": r["version"], "started": r["started"], "finished": True, "late": r["late"], "nationwide": r["nationwide"], "pagesRecorded": r["pagesRecorded"], "lanes": lanes, "blocker": blocker,
            "missed": {"from": u.get("from"), "to": u.get("to"), "slots": [{"slot": s["slot"], "why": s["why"]} for s in u["slots"][-40:]], "n": len(u["slots"])} if u.get("slots") else None,
            "unseen": {"offers": sum(g["unseen"] for g in r["missedOffers"]), "searches": len(r["missedOffers"])} if r["missedOffers"] else None, "unknown": sum(g["n"] for g in r["notMeasurable"]),
            "waiting": {"ofThisRun": w.get("ofThisRun"), "ofEarlierRuns": w.get("ofEarlierRuns"), "oldest": w.get("oldest")} if w else None,
            "defects": [{"cause": d["cause"], "severity": d["severity"], "n": d["n"]} for d in r["defects"] if d["n"]][:20]}


# ---- The time nobody searched -------------------------------------------------------------------------------------------
def unobserved(last: float | None, now: float, asked: str = "") -> dict:
    """The slots between the last search and this one. `asked`: runs\\asked.log, where a run he skipped or snoozed is noted."""
    hand: dict[str, str] = {}
    for line in asked.splitlines():
        m = re.match(r"(\d{4}-\d\d-\d\d \d\d:\d\d) (skipped|snoozed)", line)
        if m:
            try:
                hand[slot_name(time.mktime(time.strptime(m[1], "%Y-%m-%d %H:%M")))] = m[2] + " by hand"
            except (ValueError, OverflowError):
                pass
    if last is None or last > now:
        return {"from": None, "to": iso(now), "slots": []}
    out, t = [], slot_start(last) + SLOT_S
    while t < slot_start(now) and len(out) < 400:
        out.append({"slot": slot_name(t), "why": hand.get(slot_name(t), "unobserved")})
        t += SLOT_S
    return {"from": iso(last), "to": iso(now), "slots": out}


# ---- The run --------------------------------------------------------------------------------------------------------------
class RunCoverage:
    """One search run's record. Every method swallows its own errors: a search never stops over its report."""

    def __init__(self, home: Path, started: float, version: str = "unknown", worker: str = "pc", key_of=None, say=print):
        self.home, self.runs, self.state_file = home, home / "runs", home / "coverage-state.json"
        self.key_of, self.print = key_of or (lambda u: u), say
        self.records: list[dict] = []
        self.lanes: dict[str, str] = {}
        self.sent: dict[str, str] = {}  # which lane an offer came in with, for when its own page is opened
        self.base = {"run": time.strftime("%Y-%m-%d_%H%M", time.localtime(started)), "slot": slot_name(started), "worker": worker, "version": version if CODE.fullmatch(version) else "unknown"}
        self.file = self.runs / f"coverage-{self.base['slot']}-{self.base['run']}.jsonl"
        self.done = False
        try:
            self.runs.mkdir(parents=True, exist_ok=True)
            self._finish_old()
            last = self._last_run(started)
            asked = self.runs / "asked.log"
            gap = unobserved(last, started, asked.read_text(encoding="utf-8", errors="replace") if asked.exists() else "")
            self._put({"kind": "start", "at": iso(started), **self.base, "late": round(started - slot_start(started)) if started - slot_start(started) >= LATE_S else None, "unobserved": gap})
            missed = [s["slot"] for s in gap["slots"] if s["why"] == "unobserved"]
            if missed:
                self.print(f"No search ran between {when(gap['from'])} and {when(gap['to'])}: {len(missed)} missed ({', '.join(missed[:6])}{', ...' if len(missed) > 6 else ''}). What was listed and sold in that time isn't known.")
        except Exception as e:
            self._trouble(e)

    def _trouble(self, e: Exception) -> None:
        self.print(f"Coverage report: {type(e).__name__} (the search goes on)")

    def _put(self, record: dict) -> None:
        self.records.append(record)
        with self.file.open("a", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps(record, separators=(",", ":")) + "\n")

    def _last_run(self, started: float) -> float | None:
        """When the search before this one started: from the last report, else from the newest archived log's name."""
        kept = read_json(self.state_file)
        t = secs((kept or {}).get("lastRun")) if isinstance(kept, dict) else None
        names = []
        for p in self.runs.glob("????-??-??_????.log"):
            try:
                names.append(time.mktime(time.strptime(p.stem, "%Y-%m-%d_%H%M")))
            except (ValueError, OverflowError):
                pass
        return max((x for x in (t, *names) if x is not None and x < started - 60), default=None)

    def _finish_old(self) -> None:
        """A run that was killed left its lines: its report is made now, and says it was cut short."""
        for p in sorted(self.runs.glob("coverage-*.jsonl")):
            if p == self.file:
                continue
            try:
                records = []
                for line in p.read_text(encoding="utf-8", errors="replace").splitlines():
                    try:
                        r = json.loads(line)
                    except ValueError:
                        continue  # the line being written when it was killed
                    if isinstance(r, dict) and isinstance(r.get("kind"), str):
                        records.append(r)
                if records and records[0]["kind"] == "start" and RUN.fullmatch(str(records[0].get("run"))) and SLOT.fullmatch(str(records[0].get("slot"))):
                    self._write(records)
                p.unlink()
            except Exception as e:
                self._trouble(e)
                try:
                    p.replace(p.with_suffix(".unread"))  # kept to look at, never tried again
                except OSError:
                    pass

    def log(self, record: dict) -> None:
        """One page, search or offers record (the shared format). What's wrong with it is dropped and named, never guessed."""
        try:
            if self.done:
                return
            got, bad = clean(record)
            if bad:
                of = record.get("kind") if isinstance(record, dict) and record.get("kind") in ("page", "job", "offers") else "record"
                self._put({"kind": "bad", "of": of, "fields": bad[:8]})
            if got:
                self._put(got)
        except Exception as e:
            self._trouble(e)

    # ---- What VinVerdict answered -----------------------------------------------------------------------------------
    def answered(self, asked: dict, got: dict) -> None:
        """A request to VinVerdict and its answer: who got which offers, and what became of each. Called for every request."""
        try:
            how = None if self.done or not isinstance(asked, dict) or not isinstance(got, dict) else {"searches": self._searches, "add": self._add, "market": self._market, "dealers": self._dealers, "run": self._run, "work": self._work, "deep": self._deep}.get(asked.get("op"))
            if how:
                how(asked, got)
        except Exception as e:
            self._trouble(e)

    def nationwide(self, covered: dict, waits) -> None:
        """The nationwide search's own account, once its part of the run is over. `waits`: asked for here, so an error in it stays here."""
        try:
            if not self.done and isinstance(covered, dict):
                self._put(nation_record(covered, waits()))
        except Exception as e:
            self._trouble(e)

    def _id(self, url) -> str | None:
        return offer_id(self.key_of(url)) if isinstance(url, str) and url else None

    def _lane(self, search) -> str:
        return self.lanes.get(str(search), "other")

    def _searches(self, asked: dict, got: dict) -> None:
        if got.get("error") or not isinstance(got.get("searches"), list):
            return
        mine = [s for s in got["searches"] if isinstance(s, dict)]
        # The run reads its searches twice, the second time without the nationwide one: what's known stays known.
        self.lanes.update({str(s.get("id")): lane_of_search(s) for s in mine})
        if asked.get("profile") != 1:
            return
        given = any(lane_of_search(s) == "nationwide" for s in mine)
        said = got.get("nationwide")
        lanes: dict[str, int] = dict(Counter(lane_of_search(s) for s in mine))
        # Asked with profile 1, an active nationwide search is always given: none means it's off. "on" without it: an old copy here.
        self._put({"kind": "plan", "nationwide": "on" if given else "not-given" if said == "on" else "off", "lanes": lanes})

    def _add(self, asked: dict, got: dict) -> None:
        items = [x for x in asked.get("items") or [] if isinstance(x, dict)]
        if not items:
            return
        opened = all(x.get("p") == 1 for x in items)
        lane = asked["lane"] if asked.get("lane") in LANES else self._lane(asked.get("search"))
        if opened and lane == "nationwide":
            lane = self.sent.get(self._id(items[0].get("u")) or "", lane)
        ends = got.get("ends") if isinstance(got.get("ends"), list) and len(got["ends"]) == len(items) else None
        kept = {self.key_of(u) for u in got.get("kept") or [] if isinstance(u, str)}
        rows = []
        for k, x in enumerate(items):
            oid = self._id(x.get("u"))
            if got.get("error"):
                code = "failed:not-saved"
            elif ends:
                code = ends[k] if isinstance(ends[k], str) and CODE.fullmatch(ends[k]) else "unsaid"
                code = {"unread": "failed:unreadable", "room": "waiting:no-room", "held": "waiting:list-not-read", "cap": "waiting:too-many-sent"}.get(code, code)
            elif isinstance(got.get("kept"), list):
                code = "saved" if self.key_of(x.get("u") or "") in kept else "out:not-said"  # a VinVerdict from before `ends`
            else:
                code = "unsaid"
            if oid and not opened:
                self.sent.setdefault(oid, lane)
            rows.append([oid or offer_id(f"no-link-{k}-{len(self.records)}"), site_of(x.get("u") or ""), code])
        self._put({"kind": "sent", "lane": lane, "at": iso(time.time()), "items": rows, "added": _n(got.get("added")), **({"opened": True} if opened else {})})

    def _market(self, asked: dict, got: dict) -> None:
        self._add({"lane": "market", "items": asked.get("items")}, {**got, "kept": got.get("kept") if isinstance(got.get("kept"), list) else None})

    def _dealers(self, asked: dict, got: dict) -> None:
        for x in got.get("searches") or []:
            if not isinstance(x, dict):
                continue
            why = x.get("why") if x.get("why") in ("recent", "quota", "unread", "feed-only-counted") else "not-said"
            self._put({"kind": "dealer", "at": iso(time.time()), "source": "autodev" if x.get("source") == "autodev" else "marketcheck", "ran": x.get("ran") is True, "why": why, "checked": _n(x.get("checked")), "fit": _n(x.get("fit")), "added": _n(x.get("added")),
                       "ids": [i for k in x.get("kept") or [] if isinstance(k, dict) and (i := self._id(k.get("url")))]})

    def _run(self, asked: dict, got: dict) -> None:
        if got.get("error"):
            return
        fits = (asked.get("report") or {}).get("fits") or []
        ends = got.get("fitEnds") if isinstance(got.get("fitEnds"), list) else None
        rows = None
        if ends is not None:
            rows = []
            for k, f in enumerate(fits):
                code = ends[k] if k < len(ends) else "waiting:left-out-of-report"
                code = code if isinstance(code, str) and CODE.fullmatch(code) else "unsaid"
                if (i := self._id(f.get("url"))):
                    rows.append([i, code])
        pushed = got.get("pushed") if isinstance(got.get("pushed"), dict) else None
        self._put({"kind": "fits", "items": rows, "shown": [i for u in got["onBoard"] if (i := self._id(u))] if isinstance(got.get("onBoard"), list) else None, "alerted": _n(pushed.get("added")) if pushed else None})

    def _work(self, asked: dict, got: dict) -> None:
        if not isinstance(got.get("work"), list):
            return
        start = secs(self.records[0]["at"]) or 0
        lanes: dict[str, dict] = {}
        here = older = 0
        oldest: tuple[float, str] | None = None
        for x in got["work"]:
            if not isinstance(x, dict) or x.get("state") == "superseded":
                continue
            lane = self._lane(x.get("search"))
            n = lanes.setdefault(lane, {"promising": 0, "queued": 0, "blocked": 0, "done": 0, "doneNow": 0})
            n["promising"] += 1
            # Started and not answered yet is still in line.
            state = "queued" if x.get("state") in ("queued", "running") else x.get("state")
            if state in n:
                n[state] += 1
            if (secs(x.get("finished")) or 0) >= start and x.get("finished"):
                n["doneNow"] += 1
            if state == "queued":
                t = secs(x.get("first")) or secs(x.get("at"))
                if t is not None and t >= start:
                    here += 1
                else:
                    older += 1
                if t is not None and (oldest is None or t < oldest[0]):
                    oldest = (t, lane)
        c = got.get("counts") if isinstance(got.get("counts"), dict) else {}
        self._put({"kind": "work", "lanes": lanes, "ofThisRun": here, "ofEarlierRuns": older, "oldest": iso(oldest[0]) if oldest else None, "oldestLane": oldest[1] if oldest else None, "overdue": _n(c.get("overdue")), "unaccounted": _n(c.get("unaccounted"))})

    def _deep(self, asked: dict, got: dict) -> None:
        if got.get("stop") and not got.get("result") and not str(got["stop"]).startswith("No offer"):
            self._put({"kind": "deep-stop"})

    # ---- The end --------------------------------------------------------------------------------------------------------
    def _kept(self) -> dict:
        kept = read_json(self.state_file)
        return kept if isinstance(kept, dict) and kept.get("rev") == REV else {}

    def _before(self, records: list[dict]) -> dict | None:
        """The newest earlier report worth comparing with: the same kind of machine, finished, with page records if this one has them."""
        run, pages = records[0].get("run"), any(r["kind"] == "page" for r in records)
        for p in sorted(self.runs.glob("coverage-*.json"), reverse=True)[:12]:
            r = read_json(p)
            if isinstance(r, dict) and r.get("rev") == REV and str(r.get("run")) < str(run) and r.get("finished") and r.get("worker") == records[0].get("worker") and r.get("pagesRecorded") == pages:
                return r
        return None

    def so_far(self) -> dict | None:
        """The report as it stands, for the one that goes to VinVerdict before the run's last steps. None when it can't be made."""
        try:
            return summary(build([*self.records, {"kind": "end", "at": iso(time.time())}], None, self._kept()))
        except Exception as e:
            self._trouble(e)
            return None

    def finish(self, why: str | None = None) -> dict | None:
        """Writes the three files. `why`: what stopped the run short, in the collector's own words."""
        if self.done:
            return None
        try:
            self._put({"kind": "end", "at": iso(time.time()), "why": why[:160] if why else None})
            self.done = True
            r = self._write(self.records)
            self.file.unlink(missing_ok=True)
            bad = [d for d in r["defects"] if d["n"] and d["severity"] in ("critical", "high")]
            self.print(f"Coverage report: {self.file.stem}.md in the runs folder, {len(bad)} serious finding{'s' if len(bad) != 1 else ''}" + (f" ({', '.join(d['cause'] for d in bad[:5])})" if bad else "") + ".")
            return r
        except Exception as e:
            self._trouble(e)
            return None

    def _write(self, records: list[dict]) -> dict:
        kept = self._kept()
        r = build(records, self._before(records), kept)
        name = f"coverage-{r['slot']}-{r['run']}"
        write_whole(self.runs / f"{name}.json", json.dumps(r, separators=(",", ":")))
        write_whole(self.runs / f"{name}.md", markdown(r))
        write_whole(self.runs / "agent-findings.md", findings(r))
        # What the next run needs: each lane's last success, and how long each defect has been there.
        was = kept.get("defects") or {}
        now = {d["cause"]: d for d in r["defects"] if d["n"]}
        defects = {c: {"since": (was.get(c) or {}).get("since") or r["slot"], "runs": d["runs"], "quiet": 0} for c, d in now.items()}
        for c, k in was.items():
            if c not in now and k.get("quiet", 0) < 28:
                checked = not any(d["cause"] == c and str(d["status"]).startswith("not checked") for d in r["defects"])
                defects[c] = {**k, "quiet": k.get("quiet", 0) + (1 if checked else 0)}
        lanes = dict(kept.get("lanes") or {})
        for x in r["lanes"]:
            if x["lastSuccess"] or x["lastAttempt"]:
                lanes[x["lane"]] = {"lastSuccess": x["lastSuccess"], "slot": x["lastSlot"], "lastAttempt": x["lastAttempt"]}
        write_whole(self.state_file, json.dumps({"rev": REV, "lastRun": r["started"], "lanes": lanes, "defects": defects}))
        for ext in ("json", "md", "unread"):
            for old in sorted(self.runs.glob(f"coverage-*.{ext}"))[:-KEEP_REPORTS]:
                old.unlink(missing_ok=True)
        return r
