"""
The nationwide search's turns (2026-12-28): which pages a run reads for it, and what became of each. Used by
auto_collect.py on his PC, which opens the pages; nothing here touches a site, a file or a clock of its own, so
tools/test_profile_jobs.py can play hundreds of runs.

VinVerdict sends the queries and areas (op "searches", src/lib/profile/queries.ts). Each query and place is one job. A run
reads about as many as its page budget, never all of them, and:
- two in three of its pages go to the jobs that waited longest and the states read longest ago, whatever they gave
  before; the rest to the ones that gave the most cars priced well under their model's middle asking price;
- every job it planned ends as read, failed, refused or left, and the ones left are first in line in the next run;
- a site that refuses is left alone as long as it asks (Retry-After), else 6, 12, 24, then 48 hours. A refusal, an empty
  page or a timeout is never news about a car.
"""
import math
import re
import time
import urllib.parse
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime

HOUR = 3600
SLOT_HOURS = (0, 6, 12, 18)
WEB = ("autotempest", "autotrader", "autolist")
# TrueCar blocks quick visits (spread_truecar): one page a run, so only the body queries; AutoTempest shows its cars too.
SITE_LIMIT = {"truecar": 1}
# Cards at which a site's list was cut short, so the job is split by model year next time.
CUT_AT = {"craigslist": 330, "autotrader": 95}
CUT_ANY = 395
SPLIT_MOST = 4
BACKOFF = (6, 12, 24, 48)
LINE_DAYS = 10
# Listing pages opened on one site in a run (the same as VinVerdict's own re-checks: lib/searches/listed-plan).
SITE_PAGES = 4
LINE_MOST = 3000


# ---- Slots ----------------------------------------------------------------------------------------------------------
def slot_of(now: float) -> str:
    """The slot that's on ("2026-12-28T06Z"): UTC, so New York's clock changes never move one."""
    t = datetime.fromtimestamp(now, timezone.utc)
    return f"{t:%Y-%m-%d}T{max(h for h in SLOT_HOURS if h <= t.hour):02d}Z"


def start_boundary(now: float) -> str:
    """When the scheduled task first starts: the next slot, in UTC (the "Z" makes Windows keep it there through a clock change)."""
    n = (int(now) // (6 * HOUR) + 1) * 6 * HOUR
    return f"{datetime.fromtimestamp(n, timezone.utc):%Y-%m-%dT%H:%M:%S}Z"


def iso(t) -> str | None:
    return f"{datetime.fromtimestamp(t, timezone.utc):%Y-%m-%dT%H:%M:%SZ}" if t else None


def retry_after(value, now: float) -> float | None:
    """A Retry-After header (seconds, or a date) as the time it's over; None when there's none that makes sense. A week at most."""
    if not value:
        return None
    try:
        t = now + int(str(value).strip())
    except ValueError:
        try:
            t = parsedate_to_datetime(str(value)).timestamp()
        except (TypeError, ValueError):
            return None
    return min(t, now + 7 * 24 * HOUR) if t > now else None


# ---- Jobs -----------------------------------------------------------------------------------------------------------
def _num(v):
    return v if isinstance(v, int) and not isinstance(v, bool) else None


def queries_of(profile: dict) -> list[dict]:
    """The queries as sent, each checked: a name, a kind and years; anything else is left out."""
    out = []
    for q in profile.get("queries") or []:
        if not isinstance(q, dict) or not isinstance(q.get("id"), str) or q.get("kind") not in ("model", "body", "words"):
            continue
        if _num(q.get("minYear")) is None or _num(q.get("maxYear")) is None or q["maxYear"] < q["minYear"]:
            continue
        if q["kind"] == "model" and not (isinstance(q.get("make"), str) and isinstance(q.get("model"), str)):
            continue
        if q["kind"] == "words" and not [w for w in q.get("words") or [] if isinstance(w, str)]:
            continue
        out.append(q)
    return out


def jobs_of(profile: dict, splits: dict | None = None) -> list[dict]:
    """Every job: {key, kind ("web", "cl", "fb"), site, hub, q, states}. A job whose list was cut short is several, by years."""
    qs, out = queries_of(profile), []
    regions = [r for r in profile.get("regions") or [] if isinstance(r, dict) and isinstance(r.get("hub"), str) and re.fullmatch(r"[a-z]+", r["hub"])]

    def add(kind: str, site: str, hub: str, q: dict, states: list) -> None:
        base = f"{site}|{hub}|{q['id']}" if kind != "web" else f"{site}|{q['id']}"
        parts = (splits or {}).get(base) or [[q["minYear"], q["maxYear"]]]
        for y0, y1 in parts:
            # A new model year joins the newest part by itself.
            y1 = q["maxYear"] if [y0, y1] == parts[-1] else y1
            key = base if len(parts) == 1 else f"{base}#{y0}"
            out.append({"key": key, "base": base, "kind": kind, "site": site, "hub": hub, "q": {**q, "minYear": y0, "maxYear": y1}, "states": states})

    for q in qs:
        if q["kind"] in ("model", "body"):
            for site in WEB + (("truecar",) if q["kind"] == "body" else ()):
                add("web", site, f"{site} {q['id']}", q, [])
    for r in regions:
        states = [x for x in r.get("states") or [] if isinstance(x, str) and re.fullmatch(r"[A-Z]{2}", x)]
        if r.get("kind") == "cl":
            for q in qs:
                # Each area's words and body searches; a hybrid is found by its model's name.
                if q["kind"] == "words" or (q["kind"] == "body" and not q.get("hybrid")):
                    add("cl", "craigslist", r["hub"], q, states)
        elif r.get("kind") == "fb":
            for q in qs:
                if q["kind"] == "body":
                    add("fb", "facebook", r["hub"], q, states)
            # One more job a hub, which asks for the next model each time.
            models = [q for q in qs if q["kind"] == "model"]
            if models:
                out.append({"key": f"facebook|{r['hub']}|models", "base": f"facebook|{r['hub']}|models", "kind": "fb", "site": "facebook", "hub": r["hub"], "q": models[0], "models": models, "states": states})
    return out


def url_of(job: dict, zip_: str = "66952") -> str:
    """The job's search page. The body filters are the sites' own names for a sedan, not yet seen working in a browser: a
    page that ignores one still only adds cars nothing rules out, since VinVerdict judges every card."""
    q, site = job["q"], job["site"]
    slug = lambda x: "-".join(str(x).lower().split())  # noqa: E731
    enc = urllib.parse.urlencode
    named = ((q.get("sites") or {}).get(site) or {}) if isinstance(q.get("sites"), dict) else {}
    make, model = named.get("make") or q.get("make"), named.get("model") or q.get("model")
    y0, y1, lo, hi, hyb = q["minYear"], q["maxYear"], q.get("minPrice"), q.get("maxPrice"), bool(q.get("hybrid"))
    body = q["kind"] == "body"
    some = lambda **k: {a: b for a, b in k.items() if b}  # noqa: E731
    if site == "craigslist":
        # Craigslist's "a|b|c": a title with any of them. No lowest price: a floor would hide the cheapest cars.
        return f"https://www.craigslist.org/search/area/{job['hub']}?" + enc({
            "cat": "cta", **({"query": "|".join(f'"{w}"' if " " in w else w for w in q["words"])} if q["kind"] == "words" else {"auto_bodytype": 8}),
            "min_auto_year": y0, "max_auto_year": y1, **some(min_price=lo, max_price=hi), "sort": "date"})
    if site == "facebook":
        base = f"https://www.facebook.com/marketplace/{job['hub']}/"
        rest = {"radius": 805, "sortBy": "creation_time_descend", "minYear": y0, "maxYear": y1, **some(minPrice=lo, maxPrice=hi)}
        if body:
            return base + "vehicles?" + enc({**rest, "carType": "sedan", **({"query": "hybrid"} if hyb else {})})
        return base + "search?" + enc({"query": f"{q['make']} {q['model']}{' hybrid' if hyb else ''}", **rest})
    if site == "autotempest":
        return "https://www.autotempest.com/results?" + enc({
            **({"bodystyle": "sedan"} if body else {"make": slug(make), "model": slug(model)}), "zip": zip_, "radius": "any", "minyear": y0, "maxyear": y1,
            "sort": "price_asc", **({"keywords": "hybrid"} if hyb else {}), **some(minprice=lo, maxprice=hi)})
    if site == "autotrader":
        path = "sedan" if body else f"{slug(make)}/{slug(model)}"
        return f"https://www.autotrader.com/cars-for-sale/used-cars/{path}/?" + enc({
            "zip": zip_, "searchRadius": 0, "startYear": y0, "endYear": y1, "sortBy": "derivedpriceASC", "numRecords": 100,
            **({"fuelTypeGroup": "HYB"} if hyb else {}), **some(minPrice=lo, maxPrice=hi)})
    if site == "truecar":
        return f"https://www.truecar.com/used-cars-for-sale/listings/body-sedan/year-{y0}-{y1}/?" + enc({
            **some(price_low=lo, price_high=hi), **({"fuel_type[]": "Hybrid"} if hyb else {}), "searchRadius": 5000, "sort[]": "price_asc"})
    if site == "autolist":
        f = {**({"body_type": "sedan"} if body else {"make": make, "model": f"{model}{' Hybrid' if hyb else ''}"}), "year_min": y0, "year_max": y1,
             **some(price_min=lo, price_max=hi), **({"fuel_type": "Hybrid"} if body and hyb else {}), "radius": "any", "sort_filter": "price:asc"}
        return "https://www.autolist.com/listings#" + enc(f, quote_via=urllib.parse.quote)
    raise ValueError(site)


def price_of(t: str) -> float:
    """A card's first price, to send a page's cheapest cars first; one with none goes last."""
    m = re.search(r"\$\s?(\d{1,3}(?:,\d{3})+|\d{3,6})", t or "")
    return float(m.group(1).replace(",", "")) if m else math.inf


# ---- A run ----------------------------------------------------------------------------------------------------------
class Turns:
    """The nationwide search's memory (state["profile"], kept on the PC) and one run's work with it."""

    def __init__(self, state: dict, profile: dict, now: float, pages: int = 30, slot: str | None = None, by: str = "pc"):
        m = state.get("profile")
        self.m = state["profile"] = m if isinstance(m, dict) else {}
        for k in ("done", "tries", "yield", "sources", "split", "states", "line", "cursor", "cut"):
            if not isinstance(self.m.get(k), dict):
                self.m[k] = {}
        self.by, self.pages, self.slot = by, pages, slot
        self.all = jobs_of(profile, self.m["split"])
        self.asks = profile.get("asks") if isinstance(profile.get("asks"), dict) else {}
        # The first new-car room is a guess for a server that didn't say.
        self.room = profile["room"] if _num(profile.get("room")) is not None else 100
        self.cars = {"read": 0, "saved": 0, "noRoom": 0, "ruledOut": 0, "cut": 0, "unread": 0}
        keys = {j["key"] for j in self.all}
        self.m["done"] = {k: t for k, t in self.m["done"].items() if k in keys and isinstance(t, (int, float))}
        self.m["round"] = self.m["round"] if isinstance(self.m.get("round"), (int, float)) else now
        run = self.m.get("run") if isinstance(self.m.get("run"), dict) else {}
        # The same slot again, after a crash: what's left of the same plan, not a new one.
        if slot and run.get("slot") == slot and isinstance(run.get("plan"), list) and not run.get("ended"):
            self.run = run
            self.cars = {**self.cars, **{k: v for k, v in (run.get("cars") or {}).items() if k in self.cars and _num(v) is not None}}
        else:
            self.run = self.m["run"] = {"slot": slot, "at": now, "plan": [j["key"] for j in self.pick(now)], "end": {}, "sources": {}}
        by_key = {j["key"]: j for j in self.all}
        self.todo = [by_key[k] for k in self.run["plan"] if k in by_key and k not in self.run["end"]]

    # -- choosing
    def resting(self, site: str, now: float) -> bool:
        return float((self.m["sources"].get(site) or {}).get("nextRetry") or 0) > now

    def last(self, job: dict) -> float:
        """When it was last tried, read or not: a page that keeps failing takes its turn like any other, not everyone's."""
        return max(self.m["done"].get(job["key"], 0), self.m["tries"].get(job["key"], 0))

    def pick(self, now: float) -> list[dict]:
        """The run's jobs: Craigslist's areas (plain pages, one job each), then the browser's, two in three by need and the rest by promise."""
        free = [j for j in self.all if not self.resting(j["site"], now)]
        out, seen = [], set()
        areas: dict[str, list] = {}
        for j in free:
            if j["kind"] == "cl":
                areas.setdefault(j["hub"], []).append(j)
        # Every area gets one a run, the areas read longest ago first, in case Craigslist stops answering midway.
        for hub in sorted(areas, key=lambda h: (max(self.last(j) for j in areas[h]), h)):
            out.append(min(areas[hub], key=lambda j: (self.last(j), j["key"])))
        web = [j for j in free if j["kind"] != "cl"]
        waiting = sorted(web, key=lambda j: (self.last(j), j["key"]))
        # The Facebook areas of the states read longest ago.
        far = sorted([j for j in web if j["states"]], key=lambda j: (min(self.m["states"].get(s, 0) for s in j["states"]), self.last(j), j["key"]))
        # Nothing is known of a job never read, so it comes by need; the best givers come back at most once a day.
        good = sorted([j for j in web if self.m["yield"].get(j["key"], 0) > 0 and now - self.last(j) > 20 * HOUR], key=lambda j: (-self.m["yield"][j["key"]], self.last(j), j["key"]))
        n: dict[str, int] = {}
        picked: list[dict] = []

        def take(rows: list, most: int, one_a_hub: bool = False) -> int:
            got, hubs = 0, set()
            for j in rows:
                if len(picked) >= self.pages or got >= most:
                    break
                if j["key"] in seen or n.get(j["site"], 0) >= SITE_LIMIT.get(j["site"], self.pages) or (one_a_hub and j["hub"] in hubs):
                    continue
                seen.add(j["key"])
                hubs.add(j["hub"])
                n[j["site"]] = n.get(j["site"], 0) + 1
                picked.append(j)
                got += 1
            return got

        need = self.pages - self.pages // 3
        take(far, need // 4, True)
        take(waiting, need - len(picked))
        take(good, self.pages - len(picked))
        take(waiting, self.pages)
        return out + picked

    # -- what became of a job
    def query(self, job: dict) -> dict:
        """The job with the query it asks this time (a hub's models take turns)."""
        ms = job.get("models")
        return job if not ms else {**job, "q": ms[int(self.m["cursor"].get(job["key"], 0)) % len(ms)]}

    def room_now(self) -> int:
        """How many new cars this page may add: an even share of the room left, so the first pages can't use it all."""
        left = sum(1 for j in self.todo if j["key"] not in self.run["end"])
        return min(100, max(0, self.room // max(1, left))) if self.room > 0 else 0

    def _source(self, job: dict, now: float, **add) -> None:
        s = self.run["sources"].setdefault(job["site"], {"tried": 0, "read": 0, "listings": 0})
        s["tried"] += 1
        for k, v in add.items():
            s[k] = s.get(k, 0) + v if isinstance(v, int) and not isinstance(v, bool) else v
        self.m["sources"].setdefault(job["site"], {})["lastAttempt"] = now

    def read(self, job: dict, now: float, cards: int, got: dict | None = None) -> None:
        """Its page was read (`cards` on it, none is an answer too when the page says so) and VinVerdict took it (`got`)."""
        got = got or {}
        k = job["key"]
        self.m["done"][k] = now
        self.m["tries"].pop(k, None)
        for s in job["states"]:
            self.m["states"][s] = now
        if job.get("models"):
            self.m["cursor"][k] = int(self.m["cursor"].get(k, 0)) + 1
        self._source(job, now, read=1, listings=cards)
        src = self.m["sources"][job["site"]]
        src.update(lastSuccess=now, fails=0)
        src.pop("nextRetry", None)
        added = _num(got.get("added")) or 0
        self.room = max(0, self.room - added)
        for a, b in (("read", cards), ("saved", added), ("noRoom", _num(got.get("over")) or 0), ("unread", _num(got.get("unread")) or 0), ("ruledOut", sum(v for v in (got.get("out") or {}).values() if _num(v)))):
            self.cars[a] += b
        self.m["yield"][k] = round(0.5 * float(self.m["yield"].get(k, 0)) + 0.5 * self.offer(job, got.get("opens") or [], now), 3)
        if cards >= CUT_AT.get(job["site"], CUT_ANY):
            self.cars["cut"] += 1
            self._split(job)
        self._end(k, "read")

    def _split(self, job: dict) -> None:
        y0, y1 = job["q"]["minYear"], job["q"]["maxYear"]
        parts = self.m["split"].get(job["base"]) or [[y0, y1]]
        if job.get("models") or y1 <= y0 or len(parts) >= SPLIT_MOST:
            return
        mid = (y0 + y1) // 2
        self.m["split"][job["base"]] = [p for x in parts for p in ([[y0, mid], [mid + 1, y1]] if x[0] == y0 else [x])]

    def failed(self, job: dict, now: float, why: str) -> None:
        """A timeout, an error, an address that isn't there, a page with nothing on it: tried, and nothing learned."""
        self.m["tries"][job["key"]] = now
        self._source(job, now, why=str(why)[:100])
        self._end(job["key"], "failed")

    def refused(self, job: dict, now: float, why: str, until: float | None = None) -> None:
        """The site turned the read away: it's left alone until it says, or longer each time it does it again."""
        self._source(job, now, why=str(why)[:100])
        self.rest(job["site"], now, until)
        self._end(job["key"], "refused")

    def rest(self, site: str, now: float, until: float | None = None) -> None:
        """Leaves a site alone: until the time it gave, else longer after each refusal in a row."""
        src = self.m["sources"].setdefault(site, {})
        n = int(src.get("fails") or 0)
        src.update(fails=n + 1, lastAttempt=now, nextRetry=until or now + BACKOFF[min(n, len(BACKOFF) - 1)] * HOUR)

    def _end(self, key: str, how: str) -> None:
        self.run["end"][key] = how
        self.run["cars"] = self.cars

    # -- the listings to open
    def offer(self, job: dict, opens: list, now: float) -> int:
        """Puts a page's new cars in the line to be opened. Returns how many are priced well under their model's middle ask."""
        line, good = self.m["line"], 0
        for o in opens:
            if not isinstance(o, dict) or not isinstance(o.get("u"), str) or not isinstance(o.get("price"), (int, float)):
                continue
            mid = self.asks.get(o.get("k") or "")
            share = o["price"] / mid if isinstance(mid, (int, float)) and mid > 0 else 0.9
            good += share <= 0.8
            # Under half is nearly always a down payment shown as the price: last, not left out.
            score = 1.5 if share < 0.5 else round(share, 3)
            # Craigslist's and Facebook's cards leave out most of what their pages say. The big sites' cards say it, except
            # the VIN on nearly all of them (stored cards of Dec 25: 402 of 418), and a car with no VIN can't be checked.
            if (job["kind"] in ("cl", "fb") or o.get("n") == 1) and o["u"] not in line:
                line[o["u"]] = {"s": score, "at": now}
        return good

    def to_open(self, now: float, n: int, opened: set, key_of, skip=lambda u: False, site_of=None) -> list[str]:
        """The listings to open: two in three the best priced, the rest the ones that waited longest. With `site_of`, a
        site gets SITE_PAGES of them; only Craigslist and Facebook get more, when places are left. A Facebook page seldom
        gives a VIN (24 of 193 opened by Dec 25) and is often the cheapest, so by price alone it would take every place, and
        a burst of pages is what a big site's bot check answers."""
        line = self.m["line"]
        for u in [u for u, x in line.items() if key_of(u) in opened]:
            del line[u]
        old = [u for u, x in line.items() if now - x["at"] > LINE_DAYS * 24 * HOUR]
        best = sorted(line, key=lambda u: (line[u]["s"], line[u]["at"], u))
        # Said, never silent: ones that waited too long (their ad has moved on) and any past what the PC keeps.
        drop = set(old) | set(best[LINE_MOST:])
        self.run["dropped"] = len(drop)
        for u in drop:
            del line[u]
        # One on a site that refused this run keeps its place.
        best = [u for u in best if u in line and not skip(u) and not (site_of and self.resting("page:" + site_of(u), now))]
        late = sorted(best, key=lambda u: (line[u]["at"], u))
        out: list[str] = []
        used: dict[str, int] = {}
        for rows, upto, spare in ((best, n - n // 3, False), (late, n, False), (best, n, True)):
            for u in rows:
                site = site_of(u) if site_of else ""
                if len(out) >= upto:
                    break
                if u not in out and (not site_of or used.get(site, 0) < SITE_PAGES or (spare and site in ("craigslist", "facebook"))):
                    out.append(u)
                    used[site] = used.get(site, 0) + 1
        return out

    def put_back(self, url: str, now: float, site: str | None = None) -> None:
        """Its page asked for a bot check: it goes to the back of the line, so it can't take a place every run, and the
        site's listing pages are left alone, longer after each refusal (its searches have their own count)."""
        if site:
            self.rest("page:" + site, now)
        if url in self.m["line"]:
            self.m["line"][url] = {"s": 1.5, "at": now}

    def page_read(self, site: str) -> None:
        self.m["sources"].pop("page:" + site, None)

    def was_opened(self, url: str) -> None:
        self.m["line"].pop(url, None)

    # -- what the run says
    def counts(self) -> dict:
        how = list(self.run["end"].values())
        c = {k: how.count(k) for k in ("read", "failed", "refused")}
        return {"planned": len(self.run["plan"]), **c, "left": len(self.run["plan"]) - sum(c.values())}

    def round(self, now: float) -> dict:
        """Where the round of all jobs is; a new one starts once every job was read since the last began."""
        read = sum(1 for j in self.all if self.m["done"].get(j["key"], 0) >= self.m["round"])
        if self.all and read == len(self.all):
            self.m["round"], self.m["rounds"], read = now, int(self.m.get("rounds") or 0) + 1, 0
        waiting = [j for j in self.all if self.m["done"].get(j["key"], 0) < self.m["round"]]
        ts = [self.m["done"][j["key"]] for j in waiting if j["key"] in self.m["done"]]
        pace = self.counts()["read"]
        runs = math.ceil(len(waiting) / pace) if pace else None
        return {"total": len(self.all), "read": read, "never": len(waiting) - len(ts), "oldest": iso(min(ts)) if ts else None, "next": iso(now + runs * 6 * HOUR) if runs else None}

    def sources(self) -> list[dict]:
        out = []
        for site, s in sorted(self.run["sources"].items()):
            m = self.m["sources"].get(site) or {}
            out.append({"id": site, "tried": s["tried"], "read": s["read"], "listings": s["listings"], "lastAttempt": iso(m.get("lastAttempt")), "lastSuccess": iso(m.get("lastSuccess")),
                        "nextRetry": iso(m.get("nextRetry")), **({"why": s["why"]} if s.get("why") and s["read"] < s["tried"] else {})})
        # A site left alone this run is said too, with when it's asked again.
        for site, m in sorted(self.m["sources"].items()):
            if site not in self.run["sources"] and m.get("nextRetry"):
                out.append({"id": site, "tried": 0, "read": 0, "listings": 0, "lastAttempt": iso(m.get("lastAttempt")), "lastSuccess": iso(m.get("lastSuccess")), "nextRetry": iso(m["nextRetry"])})
        return out

    def coverage(self, now: float) -> dict:
        """The run report's `coverage` (src/lib/profile/coverage.ts)."""
        jobs = self.counts()
        rnd = self.round(now)
        return {"rev": 1, "by": self.by, "slot": self.slot, "state": "done" if self.by == "pc" and jobs["read"] and not jobs["left"] else "partial",
                "states": {s: iso(t) for s, t in sorted(self.m["states"].items())}, "round": rnd, "jobs": jobs, "cars": dict(self.cars), "sources": self.sources()}

    def mark(self, now: float) -> dict:
        """What a claimed slot keeps on the server while it's worked on: enough for another machine to see how far it got."""
        return {"at": iso(now), "jobs": self.counts(), "states": {s: iso(t) for s, t in sorted(self.m["states"].items())}}

    def finish(self, now: float) -> str:
        """Ends the run and says it in one line."""
        self.run["ended"] = now
        j, r, c = self.counts(), self.round(now), self.cars
        parts = [f"Nationwide search: {j['read']} of {j['planned']} pages read"]
        if j["failed"] or j["refused"] or j["left"]:
            parts.append(", ".join(f"{j[k]} {w}" for k, w in (("failed", "showed nothing"), ("refused", "refused"), ("left", "left for the next run")) if j[k]))
        parts.append(f"{c['read']} cars read, {c['saved']} new saved" + (f", {c['noRoom']} not saved for lack of room" if c["noRoom"] else "") + (f", {c['ruledOut']} ruled out by their own ad" if c["ruledOut"] else ""))
        if c["unread"]:
            parts.append(f"{c['unread']} cards couldn't be read as a car")
        if c["cut"]:
            parts.append(f"{c['cut']} list{'s' if c['cut'] != 1 else ''} longer than the site shows: split by year next time where possible")
        parts.append(f"this round: {r['read']} of {r['total']} searches read" + (f", the last ones around {r['next'][:16].replace('T', ' ')} UTC" if r["next"] else ""))
        if self.m["line"]:
            parts.append(f"{len(self.m['line'])} listings wait to be opened")
        if self.run.get("dropped"):
            parts.append(f"{self.run['dropped']} dropped from that line after {LINE_DAYS} days or for being too many")
        return ". ".join(parts) + "."


# ---- The slot's claim -----------------------------------------------------------------------------------------------
class Slot:
    """This machine's claim on the slot (op "slot"). `ask` sends a request to VinVerdict; it may raise OSError."""

    def __init__(self, ask, state: dict, worker: str = "pc", clock=time.time):
        self.ask, self.worker, self.clock = ask, worker, clock
        self.keep = state.setdefault("slot", {}) if isinstance(state.get("slot", {}), dict) else {}
        state["slot"] = self.keep
        self.token: int | None = None
        self.id = slot_of(clock())
        self.at = 0.0
        self.why: str | None = None
        self.note = ""
        self.watermark: dict = {}

    def stamp(self, mine: bool = True) -> dict:
        """What a write for the nationwide search carries, so VinVerdict can refuse it once the claim is gone."""
        return {"token": self.token} if mine and self.token is not None else {}

    def _say(self, **body) -> dict:
        try:
            r = self.ask({"op": "slot", **body})
            return r if isinstance(r, dict) else {}
        except OSError:
            return {}

    def claim(self) -> bool:
        """
        Whether this machine may do the slot's nationwide search. The slots not being set up (or not readable, or an older
        VinVerdict) lets the PC work alone, as it always has; a cloud machine then does nothing.
        """
        r = self._say(do="claim", worker=self.worker, **({"token": self.keep["token"]} if _num(self.keep.get("token")) else {}))
        if isinstance(r.get("slot"), str):
            self.id = r["slot"]
        if r.get("ok") is True and _num(r.get("token")):
            self.token, self.at, self.why = r["token"], self.clock(), None
            self.keep.update(token=self.token, slot=self.id)
            self.watermark = r.get("watermark") if isinstance(r.get("watermark"), dict) else {}
            return True
        self.why = str(r.get("why") or "unreachable")
        self.note = str(r.get("note") or r.get("error") or "VinVerdict didn't answer about the slot.")
        return self.worker == "pc" and self.why in ("not-set-up", "unreachable")

    def tick(self, mark: dict | None = None, every: float = 120) -> bool:
        """Keeps the claim, at most every `every` seconds. False: another machine has it now, so nothing more is sent for it."""
        if self.token is None or self.clock() - self.at < every:
            return self.why != "lost"
        r = self._say(do="renew", token=self.token, **({"watermark": mark} if mark else {}))
        self.at = self.clock()
        if r.get("ok") is False and "why" not in r:
            return self.lost()
        return True

    def lost(self) -> bool:
        """The claim is gone (this PC slept past it). The PC asks once more: it can do more than the cloud, so it may take the slot back."""
        old, self.token = self.token, None
        if self.worker == "pc" and self.claim() and self.token is not None and self.token != old:
            return True
        self.token, self.why = None, "lost"
        return False

    def finish(self, done: bool, mark: dict) -> bool:
        if self.token is None:
            return False
        ok = self._say(do="finish", token=self.token, done=done, watermark=mark).get("ok") is True
        if ok:
            self.keep.pop("token", None)
        return ok
