"""
The nationwide search's turns (2026-12-28): which pages a run reads for it, and what became of each. Used by
auto_collect.py on his PC, which opens the pages; nothing here touches a site, a file or a clock of its own, so
tools/test_profile_jobs.py can play hundreds of runs.

VinVerdict sends the queries and areas (op "searches", src/lib/profile/queries.ts). Each query and place is one job. A run
reads about as many as its page budget, never all of them, and:
- some of its pages are the budget lane's in every run (Turns.cheap): the searches up to the discovery price ($4,000 unless
  VinVerdict says another), private sellers first. That price only says where to look: it rules no car out;
- two in three of its pages go to the jobs that waited longest and the states read longest ago, whatever they gave
  before; the rest to the ones that gave the most cars priced well under their model's middle asking price;
- every job it planned ends as read, failed, refused or left, and the ones left are first in line in the next run;
- a site that refuses is left alone as long as it asks (Retry-After), else 6, 12, 24, then 48 hours. A refusal, an empty
  page or a timeout is never news about a car.
That a run got through its list (`worker`) and how much of it was really read (`reach`) are two things, said apart.
"""
import copy
import math
import re
import statistics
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
CUT_AT = {"craigslist": 200, "autotrader": 95}
CUT_ANY = 395
SPLIT_MOST = 4
BACKOFF = (6, 12, 24, 48)
LINE_DAYS = 10
# Listing pages opened on one site in a run (the same as VinVerdict's own re-checks: lib/searches/listed-plan).
SITE_PAGES = 15
LINE_MOST = 3000
# The budget lane's share: one Craigslist area in eight, two browser pages in fifteen (at least one in all), one listing
# page in five, and three times the room for new cars an ordinary page gets (only a saved car is ever compared).
LANE_AREAS = 8
LANE_PAGES = (2, 15)
LANE_OF = 30
LANE_OPENS = 5
LANE_ROOM = 3
# Pages a Craigslist area gets a run. One each took 12 runs to get round the country however many browser pages there were
# (2027-01-02). So they double after each run Craigslist answered to the end, until every search is read, and halve after it
# refuses: what it bears is found out, not guessed. The same for the browser's sites (`site_most`), each by its own answers.
EACH_START = {"craigslist": 1}
SITE_START = 10
# Sources tried one after another when none of the lane's planned pages could be read.
LANE_SPARE = 6
# The cars he searches for by name already: the lane opens the others first.
FAVORITES = ("accord", "camry")
# A "price" under this is a down payment or a placeholder nearly every time: the lane keeps no place for it.
CASH_LEAST = 1000
# How a list's reading ended, for the ones that may be called read to the end.
TO_END = ("complete", "end-unknown-total")
# How far ahead the next turns are worked out.
AHEAD = 60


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


def budget_of(profile: dict) -> dict | None:
    """What VinVerdict sent for the budget lane, checked: {max, models, words, except}. An older VinVerdict sends none: the lane is then its low-price searches alone."""
    b = profile.get("budget")
    if not isinstance(b, dict) or not _num(b.get("maxPrice")) or b["maxPrice"] < 1000:
        return None
    strs = lambda v: [x for x in v if isinstance(x, str)] if isinstance(v, list) else []  # noqa: E731
    return {"max": b["maxPrice"], "models": strs(b.get("models")), "words": [w for w in map(strs, b["words"] if isinstance(b.get("words"), list) else []) if w],
            "except": [plain(x) for x in strs(b.get("except"))] or list(FAVORITES)}


def plain(x) -> str:
    return re.sub(r"[^a-z0-9]", "", str(x).lower())


def is_low(q: dict) -> bool:
    """A search with a highest price and no lowest one."""
    return _num(q.get("maxPrice")) is not None and q.get("minPrice") is None


# Craigslist's own "miles from" filter, at its most: one page for everything within 1,000 miles of a city, whichever of its
# areas it was posted in (2027-01-02: the 63 areas read until then are 63 of its 413, and a page around Wichita had cars from
# Pittsburgh to Las Vegas, where Wichita's own had none). These six reach every US area: measured against Craigslist's list of
# them (reference.craigslist.org/Areas), none is more than 930 miles from one. hub: (the area asked, its zip).
WIDE = {"widecentral": ("wichita", "67202"), "wideeast": ("philadelphia", "19103"), "widesouth": ("atlanta", "30303"), "widewest": ("reno", "89501"),
        "widealaska": ("anchorage", "99501"), "widehawaii": ("honolulu", "96813")}
WIDE_MILES = 1000
WIDE_RUN = 320
# The two with few cars of their own: their area's page already shows them all to the nationwide search.
WIDE_MAIN = ("widecentral", "wideeast", "widesouth", "widewest")


def cl_page(hub: str, q: dict) -> str:
    """A Craigslist search page: one area's, or everything around it (`WIDE`)."""
    area, zip_ = WIDE.get(hub, (hub, None))
    return f"https://www.craigslist.org/search/area/{area}?" + urllib.parse.urlencode({**q, **({"postal": zip_, "search_distance": WIDE_MILES} if zip_ else {})})


def cl_words(q: dict) -> str:
    """What to ask Craigslist for a model. Its make too when the model's name is short or a number ("A4", "3 Series")."""
    model = str(q["model"])
    return " ".join(x for x in (str(q["make"]) if len(model) <= 3 or model[0].isdigit() else "", model, "hybrid" if q.get("hybrid") else "") if x)


def jobs_of(profile: dict, splits: dict | None = None) -> list[dict]:
    """Every job: {key, kind ("web", "cl", "fb"), site, hub, q, states, lane ("budget", "nationwide")}. A job whose list was cut short is several, by years."""
    qs, out = queries_of(profile), []
    budget = budget_of(profile)
    regions = [r for r in profile.get("regions") or [] if isinstance(r, dict) and isinstance(r.get("hub"), str) and re.fullmatch(r"[a-z]+", r["hub"])]

    def add(kind: str, site: str, hub: str, q: dict, states: list, rank: int = 0) -> None:
        base = f"{site}|{hub}|{q['id']}" if kind != "web" else f"{site}|{q['id']}"
        parts = (splits or {}).get(base) or [[q["minYear"], q["maxYear"]]]
        for y0, y1 in parts:
            # A new model year joins the newest part by itself.
            y1 = q["maxYear"] if [y0, y1] == parts[-1] else y1
            key = base if len(parts) == 1 else f"{base}#{y0}"
            out.append({"key": key, "base": base, "kind": kind, "site": site, "hub": hub, "q": {**q, "minYear": y0, "maxYear": y1}, "states": states, "lane": "budget" if is_low(q) else "nationwide", **({"rank": rank} if rank else {})})

    def turns(kind: str, site: str, hub: str, name: str, models: list, states: list, **more) -> None:
        """One job that asks for the next of `models` each time."""
        key = f"{site}|{hub}|{name}"
        out.append({"key": key, "base": key, "kind": kind, "site": site, "hub": hub, "q": models[0], "models": models, "states": states, "lane": "nationwide", **more})

    # The lane's own: on Craigslist the models he doesn't search by name, from private sellers; on Facebook one such model at a time.
    # A plan of named models alone (2027-01-02: only the cars he asked for) has no "any sedan" search to take the years from.
    bodies = [q for q in qs if q["kind"] == "body"]
    low = next((q for q in bodies if is_low(q)), None) if bodies else next((q for q in qs if q["kind"] == "words"), None)
    names, each = [], []
    if budget and low:
        names = [{"id": f"budget-names-{k}", "kind": "words", "hybrid": None, "minYear": low["minYear"], "maxYear": low["maxYear"], "minPrice": None, "maxPrice": budget["max"], "words": w, "seller": "private"} for k, w in enumerate(budget["words"], 1)]
        each = [{**q, "id": f"budget-{q['id']}", "minPrice": None, "maxPrice": budget["max"]} for q in qs if q["kind"] == "model" and q["id"] in budget["models"]]

    for q in qs:
        if q["kind"] in ("model", "body"):
            for site in WEB + (("truecar",) if q["kind"] == "body" else ()):
                add("web", site, f"{site} {q['id']}", q, [])
    if any(r.get("kind") == "cl" for r in regions):
        # Every model, and the budget lane's names, in every town: no state is called covered by these.
        for hub in WIDE_MAIN:
            for q in [*(q for q in qs if q["kind"] in ("model", "words")), *names]:
                add("cl", "craigslist", hub, q, [])
    fbs = 0
    for n, r in enumerate(regions):
        states = [x for x in r.get("states") or [] if isinstance(x, str) and re.fullmatch(r"[A-Z]{2}", x)]
        if r.get("kind") == "cl":
            for q in qs:
                # Each area's words and body searches; a hybrid is found by its model's name.
                if q["kind"] == "words" or (q["kind"] == "body" and not q.get("hybrid")):
                    add("cl", "craigslist", r["hub"], q, states)
            if names:
                # Each area starts at another set, so a run asks for many different models.
                turns("cl", "craigslist", r["hub"], "budget", names, states, lane="budget", first=n)
        elif r.get("kind") == "fb":
            for q in qs:
                if q["kind"] == "body":
                    add("fb", "facebook", r["hub"], q, states)
            # One more job a hub, which asks for the next model each time.
            models = [q for q in qs if q["kind"] == "model"]
            fbs += 1
            if models and not bodies:
                # Few models, so each is a search of its own. Every hub starts at another one: a run's first pages are of them all.
                for k, q in enumerate(models):
                    add("fb", "facebook", r["hub"], q, states, rank=(k - fbs) % len(models))
            elif models:
                turns("fb", "facebook", r["hub"], "models", models, states)
            if each:
                turns("fb", "facebook", r["hub"], "budget", each, states, lane="budget", first=n)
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
        asked = {"query": "|".join(f'"{w}"' if " " in w else w for w in q["words"])} if q["kind"] == "words" else {"query": cl_words(q)} if q["kind"] == "model" else {"auto_bodytype": 8}
        return cl_page(job["hub"], {
            "cat": "cto" if q.get("seller") == "private" else "cta", **asked,
            "min_auto_year": y0, "max_auto_year": y1, **some(min_price=lo, max_price=hi), "sort": "date"})
    if site == "facebook":
        base = f"https://www.facebook.com/marketplace/{job['hub']}/"
        rest = {"radius": 805, "minYear": y0, "maxYear": y1, **some(minPrice=lo, maxPrice=hi)}  # never sorted: auto_collect.fb_url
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
        f = {**({"body_type": "sedan"} if body else {"make": make, "model": model if named.get("model") else f"{model}{' Hybrid' if hyb else ''}"}), "year_min": y0, "year_max": y1,
             **some(price_min=lo, price_max=hi), **({"fuel_type": "Hybrid"} if body and hyb else {}), "radius": "any", "sort_filter": "price:asc"}
        return "https://www.autolist.com/listings#" + enc(f, quote_via=urllib.parse.quote)
    raise ValueError(site)


MONEY = re.compile(r"\$\s?(\d{1,3}(?:,\d{3})+|\d{3,6})(?![\d,]*\d)")
# The words that make an amount something else than the price to pay, right after it or right before it.
PART_AFTER = re.compile(r"^\s*(?:(?:dollars?|cash|total|only|as|is|the|a|your|low|min(?:imum)?)\s+)*(?:down(?: ?payments?)?\b(?!\s*(?:from|to)\b)|dn\b|deposit\b|(?:de\s+)?enganche\b|to drive\b|drives? (?:it|you)\b|gets? you\b|(?:/|per|a|an)\s*(?:mo|month|wk|week|bi)|monthly\b|weekly\b|off\b|discount\b|/\s*(?:mo|wk))", re.I)
PART_BEFORE = re.compile(r"(?:\bdown ?payments?|\b(?:money|cash) down|\bdeposits?|\benganche|\bdown\s*[:=]|\bpayments?|\bmonthly|\bsave|\bdiscount)\s*(?:(?:of|is|are|only|just|as low as|from|starting at|required|de|desde)\s*|[:=]\s*)*$", re.I)


def price_of(t: str) -> float:
    """A card's first price, to send a page's cheapest cars first; one with none goes last. A down payment, a deposit, a
    monthly payment or an amount off is never the price (VinVerdict's own reading is lib/profile/cash)."""
    t, used = t or "", 0  # `used`: the words up to here are already another amount's
    for m in MONEY.finditer(t):
        line = t.rfind("\n", 0, m.start()) + 1
        after = PART_AFTER.match(t[m.end():m.end() + 40].split("\n")[0])
        if after:
            used = m.end() + after.end()
        elif not PART_BEFORE.search(t[max(line, used, m.start() - 50):m.start()]):
            return float(m.group(1).replace(",", ""))
    return math.inf


def part_price(t: str, price) -> bool:
    """Whether a card's words say `price` is a down payment or the like, and not what the car costs."""
    said = [float(m.group(1).replace(",", "")) for m in MONEY.finditer(t or "")]
    return isinstance(price, (int, float)) and price in said and price_of(t) != price and not any(price_of(x) == price for x in (t or "").split("\n"))


# ---- The cars that fit and found no room ------------------------------------------------------------------------------
POOL_DAYS = 3  # how long a card counts for the middle prices
POOL_SEND = 8  # hours a card may still be sent: VinVerdict dates a car by when it gets it, so an older one would look seen today
POOL_MOST = 30_000


class Pool:
    """
    Every car that fit and wasn't saved for lack of room, kept on the PC (2027-01-02: one run read 7,847 cards, saved 300
    and dropped 5,109 that fit, three or four kept of each page whatever the others were worth). At the run's end, and in
    the next ones, the room goes to the best of all of them: the asking price against the middle one of its model and year
    over every card read, then the miles against theirs. A car whose turn doesn't come is read again in its search's next round. Only an order for saving: VinVerdict judges each car as always.
    """

    def __init__(self, got=None):
        cars = got.get("cars") if isinstance(got, dict) else None
        self.cars = {k: x for k, x in (cars if isinstance(cars, dict) else {}).items() if isinstance(x, dict) and isinstance(x.get("c"), dict) and isinstance(x.get("p"), (int, float)) and _num(x.get("at")) is not None}

    def add(self, key: str, card: dict, over: dict, now: float) -> None:
        if isinstance(over.get("price"), (int, float)) and over["price"] > 0:
            k, m = over.get("k"), over.get("m")
            self.cars[key] = {"c": {x: card[x] for x in ("u", "t", "i") if x in card}, "p": over["price"], "k": k if isinstance(k, str) else None, "m": m if isinstance(m, (int, float)) and m > 0 else None,
                              "at": int(now), **({"part": 1} if part_price(card.get("t") or "", over["price"]) else {})}

    def gone(self, keys) -> None:
        for k in keys:
            self.cars.pop(k, None)

    def best(self, asks: dict, now: float) -> list[str]:
        """Every car waiting, best first. One under half its model's middle ask is nearly always a down payment or a wreck: last, not left out."""
        self.cars = {k: x for k, x in self.cars.items() if now - x["at"] < POOL_DAYS * 24 * HOUR}
        prices, miles = {}, {}
        for x in self.cars.values():
            if x["k"] and not x.get("part"):
                prices.setdefault(x["k"], []).append(x["p"])
                if x["m"]:
                    miles.setdefault(x["k"], []).append(x["m"])
        mid = lambda v, n: sorted(v)[len(v) // 2] if v and len(v) >= n else None  # noqa: E731
        # The saved cars' middle first: VinVerdict leaves down payments and wrecks out of it. Without one, these cars' own.
        ask = {k: _num(asks.get(k)) or mid(v, 8) for k, v in prices.items()}
        far = {k: mid(v, 8) for k, v in miles.items()}

        def rank(key: str) -> tuple:
            x = self.cars[key]
            a, f = ask.get(x["k"]), far.get(x["k"])
            share = x["p"] / a if a else 0.9
            off = max(-1.0, min(1.0, x["m"] / f - 1)) * 0.15 if f and x["m"] else 0
            return (1.5 if share < 0.5 or x.get("part") else share + off, -x["at"], key)

        line = sorted(self.cars, key=rank)
        for k in line[POOL_MOST:]:
            del self.cars[k]
        return [k for k in line[:POOL_MOST] if now - self.cars[k]["at"] < POOL_SEND * HOUR]

    def kept(self) -> dict:
        return {"v": 1, "cars": self.cars}


# ---- A run ----------------------------------------------------------------------------------------------------------
class Turns:
    """The nationwide search's memory (state["profile"], kept on the PC) and one run's work with it."""

    def __init__(self, state: dict, profile: dict, now: float, pages: int = 30, slot: str | None = None, by: str = "pc", pool: bool = False):
        m = state.get("profile")
        self.m = state["profile"] = m if isinstance(m, dict) else {}
        # "done": when a job's page was read and VinVerdict confirmed it kept it. "attempted": when it was last asked for, whatever came of it.
        for k in ("done", "tries", "strikes", "attempted", "yield", "sources", "split", "states", "line", "cursor", "cut", "pace", "bears"):
            if not isinstance(self.m.get(k), dict):
                self.m[k] = {}
        self.by, self.pages, self.slot = by, pages, slot
        self.profile = profile
        # Another list of cars than the one that filled the line of listings to open: those pages would be of cars nobody asked for.
        if (_num(profile.get("rev")) or 1) > (_num(self.m.get("rev")) or 1):
            self.m["line"] = {}
        self.m["rev"] = profile.get("rev")
        self.all = jobs_of(profile, self.m["split"])
        low = [j["q"]["maxPrice"] for j in self.all if j["lane"] == "budget"]
        self.budget = {"max": max(low), "except": (budget_of(profile) or {}).get("except") or list(FAVORITES)} if low else None
        self.asks = profile.get("asks") if isinstance(profile.get("asks"), dict) else {}
        # The first new-car room is a guess for a server that didn't say.
        self.room = profile["room"] if _num(profile.get("room")) is not None else 100
        # `pool`: half of it waits for the run's end, when the best of every car read takes it (Pool).
        self.pool_room = self.room // 2 if pool else 0
        self.room -= self.pool_room
        self.room_start, self.room_used = self.room, {}  # what the run began with, and what each kind of page took of it
        self.cars = {"read": 0, "saved": 0, "noRoom": 0, "ruledOut": 0, "cut": 0, "unread": 0}
        keys = {j["key"] for j in self.all}
        self.m["done"] = {k: t for k, t in self.m["done"].items() if k in keys and isinstance(t, (int, float))}
        self.m["attempted"] = {k: t for k, t in self.m["attempted"].items() if k in keys and isinstance(t, (int, float))}
        self.m["round"] = self.m["round"] if isinstance(self.m.get("round"), (int, float)) else now
        run = self.m.get("run") if isinstance(self.m.get("run"), dict) else {}
        # The same slot again, after a crash: what's left of the same plan, not a new one.
        if slot and run.get("slot") == slot and isinstance(run.get("plan"), list) and not run.get("ended"):
            self.run = run
            self.cars = {**self.cars, **{k: v for k, v in (run.get("cars") or {}).items() if k in self.cars and _num(v) is not None}}
        else:
            self.run = self.m["run"] = {"slot": slot, "at": now, "plan": [j["key"] for j in self.pick(now)], "end": {}, "sources": {}}
        self.run.setdefault("ends", {})
        self.run.setdefault("lane", {"cars": 0, "saved": 0, "noRoom": 0, "opened": 0})
        by_key = {j["key"]: j for j in self.all}
        self.todo = [by_key[k] for k in self.run["plan"] if k in by_key and k not in self.run["end"]]

    # -- choosing
    def resting(self, site: str, now: float) -> bool:
        return float((self.m["sources"].get(site) or {}).get("nextRetry") or 0) > now

    def last(self, job: dict) -> float:
        """When it was last tried, read or not: a page that keeps failing takes its turn like any other, not everyone's. Each
        time its turn comes it gets a second try before it goes to the back: a timeout shouldn't cost a search the round."""
        if self.m["strikes"].get(job["key"], 0) % 2 == 1:
            return self.m["done"].get(job["key"], 0)
        return max(self.m["done"].get(job["key"], 0), self.m["tries"].get(job["key"], 0))

    def cl_each(self) -> int:
        """Pages a Craigslist area gets a run."""
        return self._most("craigslist", 1)

    def site_most(self, site: str) -> int:
        """Pages one of the browser's sites gets a run."""
        return SITE_LIMIT[site] if site in SITE_LIMIT else self._most(site, SITE_START)

    def _most(self, site: str, start: int) -> int:
        n = (self.m["bears"]).get(site)
        return max(1, min(100_000, n)) if isinstance(n, int) and not isinstance(n, bool) else start

    def _bears(self) -> None:
        """How each site took this run's pages decides its next run's."""
        by: dict[str, list[str]] = {}
        site = {j["key"]: j["site"] for j in self.all}
        for k in self.run["plan"]:
            if k in site:
                by.setdefault(site[k], []).append(self.run["end"].get(k, "left"))
        for name, ends in by.items():
            now = self._most(name, EACH_START.get(name, SITE_START))
            if "refused" in ends:
                self.m["bears"][name] = max(1, now // 2)
            elif sum(e == "read" for e in ends) * 10 >= len(ends) * 9:
                self.m["bears"][name] = min(now * 2, 1_000)
            elif ends.count("left") * 4 >= len(ends):
                # The run's time ended first. Less is planned next time, so what comes after the nationwide search (the market
                # pages the price check learns from) gets its turn too. Nothing is dropped: these searches are the next in line.
                self.m["bears"][name] = max(1, now // 2)

    def pick(self, now: float) -> list[dict]:
        """The run's jobs: Craigslist's areas (plain pages, one job each), then the browser's, two in three by need and the rest by promise. The budget lane's come first in both."""
        free = [j for j in self.all if not self.resting(j["site"], now)]
        seen = set()
        # The circles first: a page of theirs is hundreds of areas', the ones read longest ago first, each about once a day.
        wide = sorted([j for j in free if j["hub"] in WIDE and now - self.last(j) > 20 * HOUR], key=lambda j: (self.last(j), j["key"]))
        # A list cut short is several jobs (by years), so there can be four times as many: then they're spread over the day's
        # runs, and the other sites keep their time.
        out = wide[:max(WIDE_RUN, math.ceil(sum(j["hub"] in WIDE for j in self.all) / 3))]
        areas: dict[str, list] = {}
        for j in free:
            if j["kind"] == "cl" and j["hub"] not in WIDE:
                areas.setdefault(j["hub"], []).append(j)
        # Every area gets one a run, the areas read longest ago first, in case Craigslist stops answering midway. One area
        # in eight gives its turn to a budget search, the ones whose budget search waited longest.
        hubs = sorted(areas, key=lambda h: (max(self.last(j) for j in areas[h]), h))
        cheap = {h: min((j for j in areas[h] if j["lane"] == "budget"), key=lambda j: (self.last(j), j["key"]), default=None) for h in hubs}
        first = sorted([h for h in hubs if cheap[h]], key=lambda h: (self.last(cheap[h]), hubs.index(h)))[:math.ceil(len(hubs) / LANE_AREAS)]
        out += [cheap[h] for h in first]
        for hub in hubs:
            if hub not in first:
                out.append(min(areas[hub], key=lambda j: (self.last(j), j["lane"] == "budget", j["key"])))
        # Then the areas' further pages, after everyone's first: a refusal midway costs the extra ones, never an area's turn.
        planned = {j["key"] for j in out}
        for _ in range(self.cl_each() - 1):
            before = len(out)
            for hub in hubs:
                due = [j for j in areas[hub] if j["key"] not in planned and now - self.last(j) > 20 * HOUR]
                if due:
                    out.append(min(due, key=lambda j: (self.last(j), j["lane"] == "budget", j["key"])))
                    planned.add(out[-1]["key"])
            if len(out) == before:
                break  # nothing else is due
        web = [j for j in free if j["kind"] != "cl"]
        # Among equals, a site that gets one page a run goes first: its searches need a run each.
        waiting = sorted(web, key=lambda j: (self.last(j), j["site"] not in SITE_LIMIT, j.get("rank", 0), j["key"]))
        # The Facebook areas of the states read longest ago.
        late = lambda j: min((self.m["states"].get(s, 0) for s in j["states"]), default=0)  # noqa: E731
        far = sorted([j for j in web if j["states"]], key=lambda j: (late(j), self.last(j), j.get("rank", 0), j["key"]))
        # Nothing is known of a job never read, so it comes by need; the best givers come back at most once a day.
        good = sorted([j for j in web if self.m["yield"].get(j["key"], 0) > 0 and now - self.last(j) > 20 * HOUR], key=lambda j: (-self.m["yield"][j["key"]], self.last(j), j["key"]))
        n: dict[str, int] = {}
        picked: list[dict] = []

        def take(rows: list, most: int, one_a_hub: bool = False) -> int:
            got, hubs = 0, set()
            for j in rows:
                if len(picked) >= self.pages or got >= most:
                    break
                if j["key"] in seen or n.get(j["site"], 0) >= self.site_most(j["site"]) or (one_a_hub and j["hub"] in hubs):
                    continue
                seen.add(j["key"])
                hubs.add(j["hub"])
                n[j["site"]] = n.get(j["site"], 0) + 1
                picked.append(j)
                got += 1
            return got

        # The budget lane's browser pages: three in four to Facebook, where private sellers are, the rest to the big sites,
        # each by the longest wait. With Craigslist's own budget areas a small run may have none; without them, always one.
        # Only those go ahead of the line, however long the run is: as a share of a run without a limit they took a one-page
        # site's only place every time, and its other searches were never read.
        lane = min(self.pages, LANE_OF) * LANE_PAGES[0] // LANE_PAGES[1]
        lane = min(self.pages, lane if first else max(1, lane))
        private = sorted([j for j in web if j["lane"] == "budget" and j["kind"] == "fb"], key=lambda j: (self.last(j), late(j), j["key"]))
        # At a site with one page a run, only the search that waited longest may have it, cheap or not: two cheap ones taking
        # turns there kept the others out for good.
        mine = {j["key"] for j in waiting if j["site"] not in SITE_LIMIT} | {next(j["key"] for j in waiting if j["site"] == s) for s in {j["site"] for j in waiting} & set(SITE_LIMIT)}
        sites = sorted([j for j in web if j["lane"] == "budget" and j["kind"] == "web" and j["key"] in mine], key=lambda j: (self.last(j), j["q"]["id"], j["site"]))
        take(private, lane - lane // 4, True)
        take(sites, lane - len(picked))
        take(private, lane - len(picked))
        need = self.pages - self.pages // 3
        take(far, min(need // 4, max(0, need - len(picked))), True)
        take(waiting, need - len(picked))
        take(good, self.pages - len(picked))
        take(waiting, self.pages)
        return out + picked

    def spare(self, now: float, skip=()) -> dict | None:
        """One more budget search, when none of the planned ones was read and none is still to come: on a source not asked
        yet, else the one asked least. A source that refused, or is in `skip`, is never asked again."""
        lane = [j for j in self.all if j["lane"] == "budget"]
        mine = [j for j in lane if j["key"] in self.run["plan"]]
        end, added = self.run["end"], self.run.setdefault("spare", [])
        shut = lambda j: self.resting(j["site"], now) or j["site"] in skip  # noqa: E731
        if len(added) >= LANE_SPARE or any(end.get(j["key"]) == "read" or (j["key"] not in end and not shut(j)) for j in mine):
            return None
        asked = lambda site: sum(1 for j in mine if j["site"] == site and j["key"] in end)  # noqa: E731
        planned = [k.split("|")[0] for k in self.run["plan"]]
        left = [j for j in lane if j["key"] not in self.run["plan"] and not shut(j) and planned.count(j["site"]) < SITE_LIMIT.get(j["site"], math.inf)]
        if not left:
            return None
        job = min(left, key=lambda j: (asked(j["site"]), self.last(j), j["kind"] == "web", j["key"]))
        added.append(job["key"])
        self.run["plan"].append(job["key"])
        self.todo.append(job)
        return job

    # -- what became of a job
    def query(self, job: dict) -> dict:
        """The job with the query it asks this time (a hub's models take turns)."""
        ms = job.get("models")
        return job if not ms else {**job, "q": ms[(int(self.m["cursor"].get(job["key"], 0)) + job.get("first", 0)) % len(ms)]}

    def _kind(self, job: dict) -> str:
        """Whose part of the room a page uses: the circles', the budget lane's, or its kind's (areas, Facebook, the big sites)."""
        return "wide" if job["hub"] in WIDE else "budget" if job.get("lane") == "budget" else job["kind"]

    def room_now(self, job: dict | None = None) -> int:
        """How many new cars this page may add: an even share of the room left, so the first pages can't use it all. A budget
        search's share is three times as big. Never nothing while its kind has room, however many pages are left: a car that
        isn't saved is never compared, and with more pages than room the first ones saved none at all. Each kind still to come
        keeps a part of its own, or the hundreds of Craigslist pages, which go first, would leave the other sites none."""
        left = [j for j in self.todo if j["key"] not in self.run["end"]]
        low = bool(job) and job.get("lane") == "budget"
        mine = self._kind(job) if job else None
        kinds = {self._kind(j) for j in self.todo}
        part = self.room_start // (len(kinds) + 1)
        # A site that refused has no pages to come this run: what was kept for it goes to the others.
        gone = {k.split("|")[0] for k, how in self.run["end"].items() if how == "refused"}
        kept = sum(max(0, part - self.room_used.get(k, 0)) for k in {self._kind(j) for j in left if j["site"] not in gone} - {mine}) if job else 0
        free = self.room - kept
        shares = sum(LANE_ROOM if j["lane"] == "budget" else 1 for j in left)
        return min(100, free, max(1, self.room * (LANE_ROOM if low else 1) // max(1, shares))) if free > 0 else 0

    def take_room(self, n: int) -> None:
        self.room = max(0, self.room - n)

    def _source(self, job: dict, now: float, **add) -> None:
        s = self.run["sources"].setdefault(job["site"], {"tried": 0, "read": 0, "listings": 0})
        s["tried"] += 1
        for k, v in add.items():
            s[k] = s.get(k, 0) + v if isinstance(v, int) and not isinstance(v, bool) else v
        self.m["sources"].setdefault(job["site"], {})["lastAttempt"] = now
        self.m["attempted"][job["key"]] = now

    def read(self, job: dict, now: float, cards: int, got: dict | None = None, end: str | None = None) -> None:
        """Its page was read (`cards` on it, none is an answer too when the page says so) and VinVerdict took it (`got`).
        `end`: how the reading of its list ended ("complete", "end-unknown-total", "partial"); None when nobody checked, and
        then the list isn't called read to its end."""
        got = got or {}
        k = job["key"]
        self.m["done"][k] = now
        self.m["tries"].pop(k, None)
        self.m["strikes"].pop(k, None)
        for s in job["states"]:
            self.m["states"][s] = now
        if job.get("models"):
            self.m["cursor"][k] = int(self.m["cursor"].get(k, 0)) + 1
        self._source(job, now, read=1, listings=cards)
        src = self.m["sources"][job["site"]]
        src.update(lastSuccess=now, fails=0)
        src.pop("nextRetry", None)
        added = _num(got.get("added")) or 0
        self.take_room(added)
        self.room_used[self._kind(job)] = self.room_used.get(self._kind(job), 0) + added
        for a, b in (("read", cards), ("saved", added), ("noRoom", _num(got.get("over")) or 0), ("unread", _num(got.get("unread")) or 0), ("ruledOut", sum(v for v in (got.get("out") or {}).values() if _num(v)))):
            self.cars[a] += b
        if job.get("lane") == "budget":
            for a, b in (("cars", cards), ("saved", added), ("noRoom", _num(got.get("over")) or 0)):
                self.run["lane"][a] = self.run["lane"].get(a, 0) + b
        if end:
            self.run["ends"][k] = str(end)[:30]
        self.m["yield"][k] = round(0.5 * float(self.m["yield"].get(k, 0)) + 0.5 * self.offer(job, got.get("opens") or [], now), 3)
        # Craigslist's is read on by year until no page is full (auto_collect.cl_whole): only one that stays too full was cut.
        if cards >= CUT_AT.get(job["site"], CUT_ANY) and not (job["site"] == "craigslist" and end == "end-unknown-total"):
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
        self.m["strikes"][job["key"]] = self.m["strikes"].get(job["key"], 0) + 1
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
            score = 1.5 if share < 0.5 or o.get("part") else round(share, 3)
            # Craigslist's and Facebook's cards leave out most of what their pages say. The big sites' cards say it, except
            # the VIN on nearly all of them (stored cards of Dec 25: 402 of 418), and a car with no VIN can't be checked.
            if (job["kind"] in ("cl", "fb") or o.get("n") == 1) and o["u"] not in line:
                line[o["u"]] = {"s": score, "at": now}
                # In the lane's price range, whichever search found it: it has places of its own (to_open). "q": its real share.
                if self.budget and CASH_LEAST <= o["price"] <= self.budget["max"] and not o.get("part"):
                    named = ((o.get("k") or "").split("|") + [""])[1]
                    line[o["u"]].update(b=1, q=round(share, 3), **({"f": 1} if named in self.budget["except"] else {}))
        return good

    def unpriced(self, cards: list, now: float) -> int:
        """Cards of a car from 2010 on that name no cash price (none, "$1", only a down payment): VinVerdict can't keep one
        by its card, so its own page is opened for the price. And cards that name one of the models and no year ("HONDA CIVIC"):
        a private seller's short title, whose page says the year. Nothing is guessed. Returns how many joined the line."""
        line, n = self.m["line"], 0
        norm = lambda x: re.sub(r"[^a-z0-9]+", " ", str(x).lower()).strip()  # noqa: E731
        # A model wanted only as a hybrid must say so. The words searches know the models' other names ("mazda 3").
        asked = [j["q"] for j in self.all]
        models = {(norm(q["model"]), bool(q.get("hybrid"))) for q in asked if q["kind"] == "model"}
        models |= {(norm(w), False) for q in asked if q["kind"] == "words" for w in q["words"] if isinstance(w, str)}
        any_sedan = any(q["kind"] == "body" for q in asked)
        for c in cards:
            title = str(c.get("t") or "").split("\n")[0]
            year = re.search(r"\b(20[1-9]\d)\b", title)
            words = f" {norm(title)} "
            hyb = " hybrid " in words or bool(re.search(r" (?:es ?)?\d{3}h ", words))
            said = {m.split()[0] for m, only in models if f" {m} " in words and (hyb or not only)}
            # One model only: a title that lists several is a parts ad or a dealer's.
            bare = not re.search(r"\b(?:19|20)\d\d\b|(?<!\d)'?\d\d(?!\d)", title) and len(words) <= 42 and len(said) == 1
            if isinstance(c.get("u"), str) and c["u"] not in line and (bare or (year and (said or any_sedan) and price_of(c.get("t") or "") == math.inf)):
                line[c["u"]] = {"s": 1.0, "at": now, **({"np": 1} if price_of(c.get("t") or "") == math.inf else {})}
                n += 1
        return n

    def found(self, job: dict, cards: int, mine: int) -> None:
        """What a search for one model gave, on the big sites: cars read, and how many of them VinVerdict says are on his list."""
        if job["kind"] == "web" and job["q"].get("kind") == "model":
            row = self.run.setdefault("models", {}).setdefault(job["site"], {}).setdefault(job["q"]["id"], [0, 0])
            row[0] += cards
            row[1] += mine

    def unsaid(self, job: dict, urls: list, now: float) -> int:
        """Cars a hybrid search gave whose card doesn't say hybrid: the site found the word in the ad itself, or its filter did
        (2027-01-02: most of Craigslist's own answers to "camry hybrid" were left out by their titles). Their pages are
        opened after the priced bargains, and VinVerdict keeps only what the page says is a hybrid. Facebook's search mixes
        in any car, so its cards must say it."""
        if not job["q"].get("hybrid") or job["site"] == "facebook":
            return 0
        line, n = self.m["line"], 0
        for u in urls:
            if u not in line:
                line[u] = {"s": 1.2, "at": now}
                n += 1
        return n

    def to_open(self, now: float, n: int, opened: set, key_of, skip=lambda u: False, site_of=None) -> list[str]:
        """The listings to open: first the budget lane's one in five (other models than the two he searches by name first,
        half by price (one under a fifth of its model's middle ask after the others) and half by wait, and one with no price on its card), then two in three of the whole the best priced,
        and the rest the ones that waited longest. With `site_of`, a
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

        def fill(rows: list, upto: int, spare: bool = False) -> None:
            for u in rows:
                site = site_of(u) if site_of else ""
                if len(out) >= upto:
                    break
                if u not in out and (not site_of or used.get(site, 0) < SITE_PAGES or (spare and site in ("craigslist", "facebook"))):
                    out.append(u)
                    used[site] = used.get(site, 0) + 1

        mine = n // LANE_OPENS or min(n, 1)
        low = sorted([u for u in best if line[u].get("b")], key=lambda u: (line[u].get("f", 0), line[u]["q"] < 0.2, line[u]["q"], line[u]["at"], u))
        fill(low, math.ceil(mine / 2))
        fill(sorted(low, key=lambda u: (line[u].get("f", 0), line[u]["at"], u)), mine)
        fill([u for u in late if line[u].get("np")], min(n, len(out) + 1))
        fill(best, n - n // 3)
        fill(late, n)
        fill(best, n, True)
        return out

    def put_back(self, url: str, now: float, site: str | None = None) -> None:
        """Its page asked for a bot check: it goes to the back of the line, so it can't take a place every run, and the
        site's listing pages are left alone, longer after each refusal (its searches have their own count)."""
        if site:
            self.rest("page:" + site, now)
        if url in self.m["line"]:
            self.m["line"][url] = {**self.m["line"][url], "s": 1.5, "at": now}

    def again(self, url: str, now: float) -> bool:
        """Its page didn't open: it goes to the back of the line, twice at most. False: it leaves the line."""
        x = self.m["line"].get(url)
        if not x or x.get("x", 0) >= 2:
            return False
        self.m["line"][url] = {**x, "s": 1.5, "at": now, "x": x.get("x", 0) + 1}
        return True

    def page_read(self, site: str) -> None:
        self.m["sources"].pop("page:" + site, None)

    def was_opened(self, url: str) -> None:
        x = self.m["line"].pop(url, None) or {}
        self.run["lane"]["opened"] = self.run["lane"].get("opened", 0) + (1 if x.get("b") or x.get("np") else 0)

    # -- what the run says
    def counts(self, lane: str | None = None) -> dict:
        mine = {j["key"] for j in self.all if j["lane"] == lane} if lane else None
        plan = [k for k in self.run["plan"] if mine is None or k in mine]
        how = [self.run["end"][k] for k in plan if k in self.run["end"]]
        c = {k: how.count(k) for k in ("read", "failed", "refused")}
        return {"planned": len(plan), **c, "left": len(plan) - sum(c.values()), "toEnd": sum(1 for k in plan if self.run["end"].get(k) == "read" and self.run["ends"].get(k) in TO_END)}

    def round(self, now: float) -> dict:
        """Where the round of all jobs is; a new one starts once every job was read since the last began."""
        read = sum(1 for j in self.all if self.m["done"].get(j["key"], 0) >= self.m["round"])
        if self.all and read == len(self.all):
            self.m["round"], self.m["rounds"], read = now, int(self.m.get("rounds") or 0) + 1, 0
            self.m["full"] = now
        waiting = [j for j in self.all if self.m["done"].get(j["key"], 0) < self.m["round"]]
        ts = [self.m["done"][j["key"]] for j in waiting if j["key"] in self.m["done"]]
        turns = self.forecast(now)["sites"]
        return {"total": len(self.all), "read": read, "never": len(waiting) - len(ts), "oldest": iso(min(ts)) if ts else None,
                "next": iso(max(turns.values())) if turns and None not in turns.values() else None, "full": iso(self.m.get("full"))}

    def _pace(self) -> None:
        """Once a run: how many of the pages asked of a source were really read lately, which the turns ahead go by. One
        answer says little (a refusal is one, and the wait it asks for is counted by itself), five or more say half."""
        if self.run.get("paced"):
            return
        self.run["paced"] = True
        for site, s in self.run["sources"].items():
            new = min(0.5, 0.1 * s["tried"])
            self.m["pace"][site] = round((1 - new) * float(self.m["pace"].get(site, 1)) + new * s["read"] / max(1, s["tried"]), 3)

    def forecast(self, now: float) -> dict:
        """When each source's last waiting search gets its turn (`sites`) and when the budget lane's next one comes (`lane`).
        Played forward slot by slot with the same choosing as a real run: each source's own line, its limits, how long it
        asked to be left alone, and how many of its pages were read lately. None: not within 15 days."""
        mark = (now, len(self.run["end"]), len(self.run["plan"]), self.m["round"])
        if getattr(self, "_ahead", (None,))[0] == mark:
            return self._ahead[1]
        t = copy.copy(self)
        t.m = {**self.m, **{k: dict(self.m[k]) for k in ("done", "tries", "strikes", "states", "bears")}}
        t.all = jobs_of(self.profile, self.m["split"])
        wait: dict[str, set] = {}
        for j in t.all:
            wait.setdefault(j["site"], set())
            if t.m["done"].get(j["key"], 0) < t.m["round"]:
                wait[j["site"]].add(j["key"])
        ends: dict = {s: now for s, x in wait.items() if not x}
        lane, due = None, {s: 0.0 for s in wait}
        at = (int(now) // (6 * HOUR) + 1) * 6 * HOUR
        for n in range(AHEAD):
            if len(ends) == len(wait) and (lane or not self.budget):
                break
            when = at + n * 6 * HOUR
            by: dict[str, list] = {}
            for j in t.pick(when):
                by.setdefault(j["site"], []).append(j)
                lane = lane or (when if j["lane"] == "budget" else None)
            for site, jobs in by.items():
                if float(self.m["pace"].get(site, 1)) >= 0.9:  # it will be asked for more, as after a real run (`_bears`)
                    t.m["bears"][site] = min(1_000, 2 * t._most(site, EACH_START.get(site, SITE_START)))
                jobs.sort(key=lambda j: t.last(j))  # the ones that waited longest are the ones taken to be read
                due[site] += len(jobs) * max(0.1, float(self.m["pace"].get(site, 1)))
                reads = min(len(jobs), int(due[site] + 1e-6))
                due[site] -= reads
                for j in jobs[:reads]:
                    t.m["done"][j["key"]] = when
                    t.m["tries"].pop(j["key"], None)
                    t.m["strikes"].pop(j["key"], None)
                    t.m["states"].update({s: when for s in j["states"]})
                    wait[site].discard(j["key"])
                if not wait[site]:
                    ends.setdefault(site, when)
        got = {"sites": {s: ends.get(s) for s in wait}, "lane": lane}
        self._ahead = (mark, got)
        return got

    def waits(self, now: float, lane: str | None = None, all_regions: bool = False) -> list[dict]:
        """For each source: hours since each of its searches was last read and saved (the typical one and the longest), the
        same for its regions, and when the last one waiting gets its turn. One never read is counted apart, never as zero."""
        hours = lambda ts: [max(0.0, now - t) / HOUR for t in ts]  # noqa: E731
        mid = lambda v: round(statistics.median(v), 1) if v else None  # noqa: E731
        top = lambda v: round(max(v), 1) if v else None  # noqa: E731
        ahead, out = self.forecast(now)["sites"], []
        for site in sorted({j["site"] for j in self.all if lane in (None, j["lane"])}):
            jobs = [j for j in self.all if j["site"] == site and lane in (None, j["lane"])]
            old = hours(self.m["done"][j["key"]] for j in jobs if j["key"] in self.m["done"])
            row = {"id": site, "jobs": len(jobs), "never": len(jobs) - len(old), "typical": mid(old), "worst": top(old), "next": iso(ahead.get(site)), "retry": iso((self.m["sources"].get(site) or {}).get("nextRetry")) if self.resting(site, now) else None}
            hubs: dict[str, float | None] = {}
            for j in jobs:
                if j["kind"] != "web" and j["hub"] not in WIDE:
                    hubs[j["hub"]] = max([t for t in (hubs.get(j["hub"]), self.m["done"].get(j["key"])) if t is not None], default=None)
            if hubs:
                there = hours(t for t in hubs.values() if t is not None)
                line = sorted(hubs, key=lambda h: (hubs[h] or 0, h))
                row["regions"] = {"total": len(hubs), "never": len(hubs) - len(there), "typical": mid(there), "worst": top(there), "oldest": line[:5]}
                if all_regions:
                    row["regions"]["last"] = {h: iso(hubs[h]) for h in line}
            # A search that takes its models in turn is "read" with one of them: how many it has really asked for.
            many = [j for j in jobs if j.get("models")]
            if many:
                row["models"] = {"total": sum(len(j["models"]) for j in many), "asked": sum(min(len(j["models"]), int(self.m["cursor"].get(j["key"], 0))) for j in many)}
            out.append(row)
        return out

    def lane(self, now: float) -> dict | None:
        """What the budget lane did this run. `state`: "read" (every planned page), "partial", "failed" (asked, none read),
        "cooling-down" (every source of it asked to be left alone: `nextRetry`), or "not-run". No page read is never a success."""
        if not self.budget:
            return None
        mine = [j for j in self.all if j["lane"] == "budget"]
        keys = {j["key"] for j in mine}
        c = self.counts("budget")
        asked = c["read"] + c["failed"] + c["refused"]
        rest = {s: float(self.m["sources"][s]["nextRetry"]) for s in {j["site"] for j in mine} if self.resting(s, now)}
        cold = len(rest) == len({j["site"] for j in mine})
        state = "read" if c["read"] and c["read"] == c["planned"] else "partial" if c["read"] else "cooling-down" if cold else "failed" if asked else "not-run"
        last = lambda js: iso(max((self.m["done"][j["key"]] for j in js if j["key"] in self.m["done"]), default=None))  # noqa: E731
        by: dict[str, dict] = {}
        for k in self.run["plan"]:
            if k in keys:
                x = by.setdefault(k.split("|")[0], {"planned": 0, "read": 0})
                x["planned"] += 1
                x["read"] += self.run["end"].get(k) == "read"
        x = self.run["lane"]
        return {"max": self.budget["max"], "state": state, "jobs": c, "bySource": by, "cars": {k: x.get(k, 0) for k in ("cars", "saved", "noRoom", "opened")},
                "waiting": sum(1 for v in self.m["line"].values() if v.get("b")), "noPrice": sum(1 for v in self.m["line"].values() if v.get("np")),
                "lastSuccess": last(mine), "general": last([j for j in mine if not j["q"].get("hybrid") and not j.get("models")]), "hybrid": last([j for j in mine if j["q"].get("hybrid") and not j.get("models")]),
                "others": last([j for j in mine if j.get("models")]),
                "nextRetry": iso(min(rest.values())) if cold and rest else None, "next": iso(self.forecast(now)["lane"]), "waits": self.waits(now, "budget")}

    def worker(self) -> str:
        """Whether this machine got to the end of its own list: nothing about what was found there. A page left because its
        source is closed for now was come to all the same; one left without a reason means the run was cut short."""
        shut = {k.split("|")[0] for k, how in self.run["end"].items() if how == "refused"} | set(self.run.get("closed") or [])
        at = self.run.get("ended") or self.run["at"]
        cut = [k for k in self.run["plan"] if k not in self.run["end"] and k.split("|")[0] not in shut and not self.resting(k.split("|")[0], at)]
        return "stopped" if cut else "finished"

    def reach(self) -> str:
        """How much of the planned searches was covered: "complete" only when each was read to the end of its list."""
        c = self.counts()
        return "none" if not c["read"] else "complete" if c["toEnd"] == c["planned"] and not self.cars["cut"] else "partial"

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

    def coverage(self, now: float, closed=()) -> dict:
        """The run report's `coverage` (src/lib/profile/coverage.ts). `closed`: sources shut for this run by his other searches."""
        self.run["closed"] = sorted(closed)
        jobs = self.counts()
        self._pace()
        rnd = self.round(now)
        # "done" only when every planned page was read and saved: an older VinVerdict shows this one word.
        return {"rev": 1, "by": self.by, "slot": self.slot, "state": "done" if self.by == "pc" and jobs["read"] and jobs["read"] == jobs["planned"] else "partial",
                "worker": self.worker(), "reach": self.reach(), "states": {s: iso(t) for s, t in sorted(self.m["states"].items())}, "round": rnd, "jobs": jobs, "cars": dict(self.cars),
                "sources": self.sources(), "waits": self.waits(now), **({"budget": self.lane(now)} if self.budget else {})}

    def mark(self, now: float) -> dict:
        """What a claimed slot keeps on the server while it's worked on: enough for another machine to see how far it got."""
        return {"at": iso(now), "worker": self.worker() if self.run.get("ended") else "running", "reach": self.reach(), "jobs": self.counts(), **({"budget": self.counts("budget")} if self.budget else {}), "states": {s: iso(t) for s, t in sorted(self.m["states"].items())}}

    def finish(self, now: float) -> str:
        """Ends the run and says it in one line."""
        self.run["ended"] = now
        self._pace()
        self._bears()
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
        x = self.lane(now)
        if x:
            what = {"read": f"{x['jobs']['read']} of {x['jobs']['planned']} pages read", "partial": f"{x['jobs']['read']} of {x['jobs']['planned']} pages read",
                    "failed": "no page could be read", "not-run": "not reached", "cooling-down": "nothing read: every source of it asked to be left alone, the first one until " + (x["nextRetry"] or "")[:16].replace("T", " ") + " UTC"}[x["state"]]
            parts.append(f"Budget lane (up to ${x['max']:,}): {what}" + (f", {x['cars']['saved']} new cars saved, {x['cars']['opened']} listings opened" if x["jobs"]["read"] else ""))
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
