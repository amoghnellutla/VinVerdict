"""
The live auditor: watches a search run while it happens and says what's wrong with it (Amogh, 2027-01-01: "a live auditor
sees everything it is searching and interacting").

auto_collect.py has a few points everything goes through: the browser's page loads, Craigslist's plain reads, the requests to
VinVerdict, and the line that says what the run is doing. Each tells this recorder, so a page can't be searched unseen. For
every event it does three things:
  - writes a line in runs\\live-<run>.jsonl the moment it happens (a run that's killed leaves its lines);
  - holds the run to the rules in ISSUES, and names the trouble at once, not at the end;
  - every BEAT seconds sends a short status to the owner's own row in VinVerdict's database (agent_beat, the "Your PC" row of
    20261214_agent.sql: only his two-step login reads it). Nothing goes through Vercel, and nothing is sent between runs.

What it finds outlives the run. live-book.json keeps each trouble until the same place was tried in CLEAN later runs without
it: then it's fixed, and if it returns it's said to be back. live-issues.md is that book in words, for whoever fixes the code.

It only watches. It opens no site, changes nothing in a page, decides nothing about a car, and an error in it never stops a
search. Kept on this PC: the site, the path and the numbers. Never a key, a postcode or the words of a page.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import statistics
import threading
import time
import urllib.parse
import urllib.request
from collections import Counter, deque
from pathlib import Path

BEAT = 15
# Nothing at all for this long: the longest single step (a page's 45 seconds, then an AI answer's 75) is well under it.
QUIET = 300
LONG = 5 * 3600  # the next run starts at 6 hours
SLOW = 45
CLEAN = 3
USUAL = 8  # readings kept for what a search page usually shows
STATUS_MAX = 2_600  # the database refuses a status over 4,000 bytes as it stores it
KEEP_RUNS = 60
BOOK_MAX = 200
REFUSED = (401, 403, 429)

# code -> (how bad, what he reads, what whoever fixes it should look at). "stop": against a rule of ours. "fix": cars are being missed or lost.
# "watch": may be the site's doing, or pass by itself.
ISSUES: dict[str, tuple[str, str, str]] = {
    "closed-page": ("stop", "A page the site asks automated visitors not to open was opened.", "Whatever chose this address skips page_closed()."),
    "asked-again": ("stop", "The site refused, and the run kept asking it.", "A page list that doesn't check `walled` or the site's rest."),
    "out-of-order": ("fix", "The nationwide search started before your own searches were done.", "run_order() in auto_collect.py."),
    "refused": ("watch", "The site refused automated visits, so its cars weren't read.", "Waited out, never got around. If it keeps happening, ask it less often or use another source."),
    "login": ("watch", "The site asked to log in, so its cars weren't read.", "Read logged out on purpose. Use another source if it keeps happening."),
    "sent-elsewhere": ("watch", "The site sent the browser to a different site.", "An advert, a moved site or a dead address."),
    "page-error": ("fix", "Search pages didn't load.", "The address may be out of date: open it by hand."),
    "load-failed": ("watch", "A page didn't load in time.", "Slow site or connection. A lot of them: the PC's connection."),
    "no-cars": ("fix", "A search page that usually shows cars showed none.", "The site's page may have changed: compare it with the reader in collect.ts."),
    "fewer-cars": ("watch", "A search page showed far fewer cars than usual.", "The page may not have finished loading, or the site changed its filters or layout."),
    "cars-not-read": ("fix", "Cars on the page couldn't be read.", "The reader in collect.ts misses this card layout."),
    "count-mismatch": ("fix", "The cars counted on a page don't add up.", "extracted + skipped + unread should equal the cards on the page (coverage record)."),
    "filters-changed": ("fix", "The site changed or dropped the search's filters.", "The address's filters for this site are out of date."),
    "nothing-fits": ("watch", "None of a page's cars fit the search.", "The search may be showing other cars than it asks for."),
    "not-saved": ("fix", "Cars were read but not saved.", "VinVerdict refused or didn't answer the save: see the detail."),
    "server-error": ("fix", "VinVerdict answered with an error.", "See the request's name and message in the run's log."),
    "slow-answer": ("watch", "VinVerdict took a long time to answer.", "A request near the server's time limit."),
    "not-recorded": ("fix", "A search page was opened but nothing says what was on it.", "A path through the page reader that ends without a record."),
    "not-reached": ("fix", "Planned search pages were never opened.", "The run ended, or skipped them without saying why."),
    "listings-gone": ("watch", "Most listings opened at a site were gone.", "The queue holds old links: re-check them sooner."),
    "opened-twice": ("watch", "The same page was opened again and again.", "A loop in the page reader, or the same search planned twice."),
    "stuck": ("fix", "Nothing happened for several minutes.", "The last step before the gap is where it hung."),
    "too-long": ("fix", "The search ran so long it would meet the next one.", "Fewer pages a run, or a step without a time limit."),
    "browser-closed": ("watch", "The search browser closed or crashed during the run.", "It reopens by itself; often means the PC is short of memory."),
    "cut-short": ("fix", "The search stopped before it finished.", "The last step is where it stopped."),
}
LEVEL = {"stop": 0, "fix": 1, "watch": 2}
NAME = {"truecar": "TrueCar", "cargurus": "CarGurus", "autotrader": "Autotrader", "autotempest": "AutoTempest", "autolist": "Autolist", "carmax": "CarMax", "carvana": "Carvana", "cars": "Cars.com",
        "facebook": "Facebook", "craigslist": "Craigslist", "offerup": "OfferUp", "vinverdict": "VinVerdict", "run": "the run"}
GROUPS = ("yours", "nationwide", "market")
# Words in an address that place him: never written down.
PLACE = re.compile(r"zip|postal|lat|lon|lng|location|address|radius_from|near", re.I)


def iso(t: float) -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(t))


def shown(where: str) -> str:
    return NAME.get(where, where)


def tidy(url: str) -> str:
    """An address as it's kept: the site, the path and the filters, without anything that says where he lives."""
    try:
        u = urllib.parse.urlsplit(url or "")
        q = [(k, v) for k, v in urllib.parse.parse_qsl(u.query) if not PLACE.search(k)]
        return f"{u.hostname or ''}{u.path}{'?' + urllib.parse.urlencode(q) if q else ''}"[:220]
    except ValueError:
        return ""


def site_name(url: str) -> str:
    host = (urllib.parse.urlsplit(url or "").hostname or "").lower().removeprefix("www.")
    parts = host.split(".")
    return parts[-2] if len(parts) >= 2 else host


def safe(f):
    """An error in the auditor is counted and written down. It never reaches the search."""
    def g(self, *a, **k):
        try:
            return f(self, *a, **k)
        except Exception as e:
            self.errors[f"{f.__name__}: {type(e).__name__}"] += 1
            return None
    return g


class LiveAudit:
    """One run's auditor. `closed(url)`: a page robots.txt closes. `send(status) -> list | None`: the heartbeat (None: not sent)."""

    def __init__(self, home: Path, started: float, closed=lambda u: False, site_of=site_name, send=None, clock=time.time):
        self.home, self.runs, self.book_file = home, home / "runs", home / "live-book.json"
        self.started, self.closed, self.site_of, self.send, self.clock = started, closed, site_of, send, clock
        self.errors: Counter = Counter()
        self.lock = threading.RLock()
        self.run = time.strftime("%Y-%m-%d_%H%M", time.localtime(started))
        self.file = self.runs / f"live-{self.run}.jsonl"
        self.n: Counter = Counter()
        self.found: dict[tuple[str, str], dict] = {}
        self.latest: deque = deque(maxlen=6)
        self.now = ("Starting the search", "")
        self.at = clock()
        self.plan: dict[str, dict] = {}  # page address -> {group, site, done}
        self.refused_at: dict[str, int] = {}
        self.visits: Counter = Counter()
        self.sites: Counter = Counter()  # page loads by site: where a trouble could have shown itself this run
        self.opens: dict[str, list[bool]] = {}
        self.waiting: str | None = None  # a planned page opened, whose result isn't in yet
        self.records_come = False  # the page reader tells its results (coverage records)
        self.searches: dict[str, str] = {}
        self.ended: str | None = None
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self.book = self._load()
        self._start()

    # ---- Writing down -----------------------------------------------------------------------------------------------
    def _load(self) -> dict:
        try:
            got = json.loads(self.book_file.read_text(encoding="utf-8"))
            if isinstance(got, dict) and isinstance(got.get("issues"), dict) and isinstance(got.get("usual"), dict):
                return got
        except (OSError, ValueError):
            pass
        return {"issues": {}, "usual": {}}

    @safe
    def _start(self) -> None:
        self.runs.mkdir(parents=True, exist_ok=True)
        # A run that was killed (the PC turned off, a crash) never closed its book: done for it now, from its own lines.
        for p in sorted(self.runs.glob("live-*.jsonl")):
            if p != self.file:
                self._close_for(p)
        self._put({"kind": "start"})
        for p in sorted(self.runs.glob("live-*.jsonl.done"))[:-KEEP_RUNS]:
            p.unlink(missing_ok=True)

    def _close_for(self, p: Path) -> None:
        rows = []
        for line in p.read_text(encoding="utf-8", errors="replace").splitlines():
            try:
                r = json.loads(line)
                rows += [r] if isinstance(r, dict) else []
            except ValueError:
                pass  # the line being written when it stopped
        if rows and not any(r.get("kind") == "end" for r in rows):
            step = next((r.get("head", "") for r in reversed(rows) if r.get("kind") == "step"), "")
            found = {(r["code"], r["where"]): {"n": r.get("n", 1), "detail": r.get("detail", "")} for r in rows if r.get("kind") == "issue" and r.get("code") in ISSUES}
            for site in {r.get("site") for r in rows if r.get("kind") == "let-in"}:
                found.pop(("refused", site), None)
            found[("cut-short", "run")] = {"n": 1, "detail": f"Last step: {step}" if step else ""}
            self._keep(found, {r["site"] for r in rows if r.get("kind") == "visit" and r.get("site")}, p.stem.removeprefix("live-"))
        p.replace(p.with_name(p.name + ".done"))

    def _put(self, row: dict) -> None:
        now = self.clock()
        self.at = now
        with self.file.open("a", encoding="utf-8", newline="\n") as f:
            f.write(json.dumps({"at": iso(now), **row}, separators=(",", ":"), ensure_ascii=False) + "\n")

    def _say(self, where: str, words: str) -> None:
        self.latest.append((self.clock(), where, words))

    def issue(self, code: str, where: str, detail: str = "") -> None:
        """A trouble, by its rule and its place. The first and each doubling is written down, so a bad night isn't a thousand lines."""
        x = self.found.setdefault((code, where), {"n": 0, "detail": "", "first": self.clock()})
        x["n"] += 1
        x["detail"] = (detail or x["detail"])[:200]
        if x["n"] & (x["n"] - 1) == 0:
            self._put({"kind": "issue", "code": code, "where": where, "n": x["n"], "detail": x["detail"], "step": self.now[0][:80]})

    # ---- What the run tells it --------------------------------------------------------------------------------------
    @safe
    def step(self, head: str, sub: str = "") -> None:
        with self.lock:
            self.now = (str(head)[:90], str(sub)[:120])
            self._put({"kind": "step", "head": self.now[0], "sub": self.now[1]})

    @safe
    def planned(self, todo: list[tuple[str, str]]) -> None:
        """The run's search pages in order: (group, address). "yours" is his own searches."""
        with self.lock:
            for group, url in todo:
                self.plan.setdefault(url, {"group": group, "site": self.site_of(url), "done": False})
            self._put({"kind": "plan", "pages": dict(Counter(x["group"] for x in self.plan.values()))})

    @safe
    def knows(self, searches: list[dict]) -> None:
        self.searches = {str(s.get("id")): str(s.get("name") or s.get("id"))[:60] for s in searches}

    @safe
    def left(self, url: str, why: str) -> None:
        """A planned page the run leaves for later, and its reason: not the same as one nobody mentions."""
        with self.lock:
            p = self.plan.get(url)
            if p and not p["done"]:
                p["done"], p["why"] = True, why
                self._put({"kind": "left", "site": p["site"], "group": p["group"], "why": why})

    @safe
    def visit(self, asked: str, final: str, status: int | None, ms: int, how: str = "opened", error: str = "") -> None:
        """One page load: what was asked for, where it ended up, what the site answered."""
        if not asked.startswith("http"):
            return
        with self.lock:
            site, landed = self.site_of(asked), self.site_of(final or asked)
            self.n["pages"] += 1
            self.sites[site] += 1
            self._put({"kind": "visit", "how": how, "site": site, "url": tidy(asked), **({"to": tidy(final)} if final and tidy(final) != tidy(asked) else {}), "status": status, "ms": ms,
                       **({"error": error[:80]} if error else {})})
            self._unrecorded()
            plan = self.plan.get(asked)
            key = tidy(asked)
            self.visits[key] += 1
            if self.visits[key] == 4:
                self.issue("opened-twice", site, key)
            if self.closed(asked) or self.closed(final or ""):
                self.issue("closed-page", site, key)
            if site in self.refused_at:
                self.refused_at[site] += 1
                # One more try at the end of a run is the design: its home page, then its pages. More than that isn't.
                if self.refused_at[site] > 4:
                    self.issue("asked-again", site, f"{self.refused_at[site]} more pages after it refused")
            ok = not error and (status is None or status < 400)
            if plan:
                if plan["group"] == "nationwide" and not plan["done"]:
                    early = [p for p in self.plan.values() if p["group"] == "yours" and not p["done"]]
                    if early:
                        self.issue("out-of-order", "run", f"{len(early)} of your pages were still to come")
                plan["done"] = True
                self.waiting = asked if ok else None
            if status in REFUSED:
                self.wall(asked, f"HTTP {status}")
            elif re.search(r"/login|/checkpoint", urllib.parse.urlsplit(final or "").path):
                self.waiting = None
                self.issue("login", site)
            elif error:
                self.issue("load-failed", site, error)
            elif plan and not ok:
                self.issue("page-error", site, f"HTTP {status}: {key}")
            elif landed != site and not final.startswith("about:"):
                self.issue("sent-elsewhere", site, f"to {landed}")
            if not plan and how == "opened":
                seen = self.opens.setdefault(site, [])
                seen.append(status in (404, 410))
                if len(seen) >= 6 and sum(seen) * 2 > len(seen):
                    self.issue("listings-gone", site, f"{sum(seen)} of {len(seen)}")
            self._say(site, "refused" if status in REFUSED else "didn't load" if error else f"error {status}" if not ok else "search page opened" if plan else "listing opened" if how == "opened" else "moved to another page")

    @safe
    def moved(self, url: str) -> None:
        """The page went somewhere by itself: a click on "next", or the site's own script."""
        if not url.startswith("http"):
            return
        with self.lock:
            site = self.site_of(url)
            self._put({"kind": "moved", "site": site, "url": tidy(url)})
            if self.closed(url):
                self.issue("closed-page", site, tidy(url))

    @safe
    def wall(self, url: str, why: str = "a bot check") -> None:
        with self.lock:
            site = self.site_of(url)
            self.waiting = None
            if site not in self.refused_at:
                self.refused_at[site] = 0
                self.n["refused"] += 1
                self.issue("refused", site, why)
                self._say(site, "refused the visit")

    @safe
    def passed(self, url: str) -> None:
        """The bot check let the browser in by itself on the same visit: no refusal after all."""
        with self.lock:
            site = self.site_of(url)
            if self.refused_at.get(site) == 0 and (self.found.get(("refused", site)) or {}).get("detail") == "a bot check":
                del self.refused_at[site], self.found[("refused", site)]
                self.n["refused"] -= 1
                self._put({"kind": "let-in", "site": site})
                self._say(site, "its check let the browser in")

    @safe
    def closed_browser(self) -> None:
        with self.lock:
            self.issue("browser-closed", "run", self.now[0])

    def _unrecorded(self) -> None:
        """The last search page's result never came (only once the page reader is known to tell its results)."""
        if self.waiting and self.records_come:
            self.issue("not-recorded", self.site_of(self.waiting), tidy(self.waiting))
        self.waiting = None

    @safe
    def record(self, r: dict) -> None:
        """One page or search record of the page reader (tools/coverage.py's format): the run's own count of a page."""
        if not isinstance(r, dict) or r.get("kind") not in ("page", "job"):
            return
        with self.lock:
            site = str(r.get("source") or "run")
            if r["kind"] == "job":
                self._put({"kind": "search-end", "site": site, "lane": r.get("lane"), "state": r.get("state"), "stop": r.get("stop"), "pages": r.get("pages")})
                return
            self.records_come, self.waiting = True, None
            int_ = lambda v: v if isinstance(v, int) and not isinstance(v, bool) else None  # noqa: E731
            got, cards, unread = int_(r.get("extracted")), int_(r.get("cards")), int_(r.get("parseFailed")) or 0
            skipped = sum(v for v in (r.get("skipped") or {}).values() if isinstance(v, int))
            self._put({"kind": "result", "site": site, "lane": r.get("lane"), "page": r.get("page"), "how": r.get("method"), "status": r.get("status"), "stop": r.get("stop"), "cards": cards, "read": got, "skipped": skipped, "unread": unread, "saved": r.get("saved")})
            self.n["cars"] += got or 0
            if r.get("status") == "blocked":
                self.wall(f"https://www.{site}.com/", str(r.get("stop") or "a bot check")) if "." not in site else None
            if str(r.get("filters") or "").startswith("mismatch"):
                self.issue("filters-changed", site, str(r["filters"]).partition(":")[2])
            if cards is not None and got is not None and cards != got + skipped + unread:
                self.issue("count-mismatch", site, f"{cards} on the page, {got + skipped + unread} accounted for")
            if unread and unread * 5 >= (cards or unread):
                self.issue("cars-not-read", site, f"{unread} of {cards if cards is not None else '?'}")
            if r.get("saved") == "failed":
                self.issue("not-saved", site)
            if r.get("status") in ("ok", "empty", "partial") and got is not None and r.get("page") == 1:
                self._usual(f"{site}|{r.get('lane')}|{r.get('origin') or ''}|{r.get('query') or ''}", site, got)
            self._say(site, f"{got} cars read" if got is not None else "nothing read")

    def _usual(self, key: str, site: str, got: int) -> None:
        past = self.book["usual"].get(key) or []
        if len(past) >= 4:
            usual = statistics.median(past)
            if got == 0 and usual >= 3:
                self.issue("no-cars", site, f"usually about {usual:.0f}")
            elif usual >= 10 and got <= 0.35 * usual:
                self.issue("fewer-cars", site, f"{got}, usually about {usual:.0f}")
        self.book["usual"][key] = [*past, got][-USUAL:]

    @safe
    def sent(self, asked: dict, got, ms: int, error: str = "") -> None:
        """One request to VinVerdict and its answer: the numbers, never the cars or the key."""
        op = str(asked.get("op"))[:20]
        got = got if isinstance(got, dict) else {}
        error = error or str(got.get("error") or "")
        with self.lock:
            items = asked.get("items") if isinstance(asked.get("items"), list) else []
            first = next((x.get("u") for x in items if isinstance(x, dict) and isinstance(x.get("u"), str)), "")
            site = self.site_of(first) if first else "vinverdict"
            self._put({"kind": "asked", "op": op, "ms": ms, **({"search": asked["search"]} if isinstance(asked.get("search"), (int, str)) else {}), **({"cars": len(items), "site": site} if items else {}),
                       **{k: got[k] for k in ("added", "kept") if isinstance(got.get(k), int)}, **({"error": error[:160]} if error else {})})
            self.sites["vinverdict"] += 1
            if ms > SLOW * 1000:
                self.issue("slow-answer", "vinverdict", f"{op}: {ms // 1000} seconds")
            if error:
                lost = op in ("add", "market") and items
                self.issue("not-saved" if lost else "server-error", site if lost else "vinverdict", f"{op}: {error}")
                return
            if op != "add":
                return
            if not self.records_come:
                self.n["cars"] += len(items)  # until the page reader tells its own count
            self.n["saved"] += got.get("added") if isinstance(got.get("added"), int) else 0
            fits = got.get("fits")
            if isinstance(fits, list):
                if len(items) >= 15 and not fits:
                    self.issue("nothing-fits", site, self.searches.get(str(asked.get("search")), ""))
                self._say(site, f"{len(items)} sent, {len(fits)} fit, {got.get('added', 0)} new")

    # ---- The browser ------------------------------------------------------------------------------------------------
    def watch(self, page, ctx=None) -> None:
        """Every load this page makes, whoever asks for it. The page itself is untouched: nothing is put in it."""
        try:
            real = page.goto

            def goto(url, **k):
                t, resp, err = time.monotonic(), None, ""
                try:
                    resp = real(url, **k)
                    return resp
                except Exception as e:
                    err = f"{type(e).__name__}: {str(e).splitlines()[0][:60] if str(e) else ''}"
                    raise
                finally:
                    own["at"] = time.monotonic()
                    try:
                        final, status = page.url, resp.status if resp is not None else None
                    except Exception:
                        final, status = "", None
                    self.visit(url, final, status, round((own["at"] - t) * 1000), error=err)

            own = {"at": 0.0}
            page.goto = goto
            # Its own loads come through goto above; what's left is a click or the site's script.
            page.on("framenavigated", lambda f: self._frame(page, f, own))
            page.on("crash", lambda *_: self.closed_browser())
            if ctx is not None:
                ctx.on("page", lambda p: self.moved(p.url))
        except Exception as e:
            self.errors[f"watch: {type(e).__name__}"] += 1

    @safe
    def _frame(self, page, frame, own: dict) -> None:
        if frame == page.main_frame:
            self.moved(frame.url)

    # ---- The heartbeat ----------------------------------------------------------------------------------------------
    def counts(self) -> dict:
        out = {}
        for g in GROUPS:
            mine = [p for p in self.plan.values() if p["group"] == g]
            if mine:
                out[g] = [sum(p["done"] for p in mine), len(mine)]
        return out

    def troubles(self) -> list[dict]:
        rows = []
        for (code, where), x in self.found.items():
            kept = self.book["issues"].get(f"{code}|{where}") or {}
            rows.append({"code": code, "where": where, "n": x["n"], "detail": x["detail"], "level": ISSUES[code][0], "text": ISSUES[code][1], "runs": int(kept.get("runs", 0)), "fixed": bool(kept.get("fixed"))})
        return sorted(rows, key=lambda r: (LEVEL[r["level"]], -r["runs"], -r["n"], r["code"], r["where"]))

    def status(self) -> dict:
        """What his phone shows, small enough for the row it's kept in: fewer lines rather than a cut one."""
        with self.lock:
            all_ = self.troubles()
            for most in (6, 4, 2, 0):
                live = {
                    "head": self.now[0], "sub": self.now[1], "at": int(self.at), "done": self.ended is not None, **({"why": self.ended} if self.ended else {}),
                    "plan": self.counts(), "n": {k: self.n[k] for k in ("pages", "cars", "saved", "refused")},
                    "bad": [[r["level"], shown(r["where"]), r["text"], r["n"], r["runs"], "back" if r["fixed"] else ""] for r in all_[:most]], "more": max(0, len(all_) - most),
                    "last": [[int(t), shown(w), s] for t, w, s in list(self.latest)[-most:]] if most else [],
                }
                st = {"v": "run", "running": self.ended is None, "runSince": int(self.started), **({"lastRun": int(self.at)} if self.ended is not None else {}), "live": live}
                if len(json.dumps(st, ensure_ascii=False).encode()) <= STATUS_MAX:
                    return st
            return st

    @safe
    def tick(self) -> None:
        """Between events: the two troubles that make no event of their own."""
        with self.lock:
            now = self.clock()
            if self.ended is None and now - self.at > QUIET:
                was = self.at
                self.issue("stuck", "run", f"{(now - was) / 60:.0f} minutes after: {self.now[0]}")
            if now - self.started > LONG and ("too-long", "run") not in self.found:
                self.issue("too-long", "run", f"{(now - self.started) / 3600:.1f} hours")

    def begin(self) -> "LiveAudit":
        if self.send:
            self._thread = threading.Thread(target=self._beats, daemon=True)
            self._thread.start()
        return self

    def _beats(self) -> None:
        wait = 1.0
        while not self._stop.wait(wait):
            self.tick()
            wait = BEAT if self._beat() else 60

    @safe
    def _beat(self) -> bool:
        return self.send(self.status()) is not None

    # ---- The end, and the book --------------------------------------------------------------------------------------
    @safe
    def end(self, why: str | None = None) -> None:
        """The run is over. `why`: what stopped it short."""
        if self.ended is not None:
            return
        self._stop.set()
        with self.lock:
            self._unrecorded()
            self.ended = why or ""
            if why:
                self.issue("cut-short", "run", why)
            else:
                for (site, group), n in Counter((p["site"], p["group"]) for p in self.plan.values() if not p["done"] and p["site"] not in self.refused_at).items():
                    self.issue("not-reached", site, f"{n} {group} page{'' if n == 1 else 's'}")
            self.now = ("The search stopped early" if why else "The search finished", why or "")
            self._put({"kind": "end", "why": why, "counts": dict(self.n), "plan": self.counts(), **({"auditor": dict(self.errors)} if self.errors else {})})
            # Sent before the book counts this run, so "seen in N runs before" on his phone means before.
            st = self.status()
            self._keep({k: {"n": x["n"], "detail": x["detail"]} for k, x in self.found.items()}, set(self.sites), self.run)
            self.file.replace(self.file.with_name(self.file.name + ".done"))
        if self._thread:
            self._thread.join(timeout=12)
        if self.send:
            self.send(st)

    def _keep(self, found: dict, tried: set[str], run: str) -> None:
        """This run in the book: what it found, and what it didn't find again where it looked."""
        issues = self.book["issues"]
        for (code, where), x in found.items():
            k = f"{code}|{where}"
            old = issues.get(k)
            issues[k] = {"code": code, "where": where, "first": (old or {}).get("first", run), "last": run, "runs": (old or {}).get("runs", 0) + 1, "n": x["n"], "detail": x["detail"], "clean": 0,
                         **({"back": True} if old and (old.get("fixed") or old.get("back")) else {})}
        for k, x in issues.items():
            # A site nobody visited proves nothing about its trouble. The run itself is always there to be judged.
            if x.get("last") != run and (x.get("where") == "run" or x.get("where") in tried) and not x.get("fixed"):
                x["clean"] = int(x.get("clean", 0)) + 1
                if x["clean"] >= CLEAN:
                    x["fixed"] = run
        keep = sorted(issues.items(), key=lambda kv: bool(kv[1].get("fixed")))
        self.book["issues"] = dict(keep[:BOOK_MAX])
        if len(self.book["usual"]) > 2_000:
            self.book["usual"] = dict(list(self.book["usual"].items())[-2_000:])
        for path, text in ((self.book_file, json.dumps(self.book, ensure_ascii=False)), (self.home / "live-issues.md", self.markdown())):
            new = path.with_name(path.name + ".new")
            new.write_text(text, encoding="utf-8", newline="\n")
            os.replace(new, path)

    def markdown(self) -> str:
        """The book in words: open troubles first, the worst and the oldest at the top."""
        rows = [x for x in self.book["issues"].values() if x.get("code") in ISSUES]
        open_ = sorted((x for x in rows if not x.get("fixed")), key=lambda x: (LEVEL[ISSUES[x["code"]][0]], -x["runs"]))
        fixed = [x for x in rows if x.get("fixed")]
        out = ["# What the live auditor has found", "", f"Updated by the run of {self.run}. A trouble counts as fixed after {CLEAN} runs that tried the same place without it.", ""]
        out += [f"## Open ({len(open_)})", ""]
        for x in open_:
            level, text, look = ISSUES[x["code"]]
            detail = str(x.get("detail") or "").replace("\n", " ")
            out += [f"- **{shown(x['where'])}: {text}** ({level}, `{x['code']}`)", f"  - In {x['runs']} run{'' if x['runs'] == 1 else 's'}, first {x['first']}, last {x['last']}, {x['n']} time{'' if x['n'] == 1 else 's'} then{'. It was fixed once and came back' if x.get('back') else ''}.",
                    *([f"  - Detail: {detail}"] if detail else []), f"  - Where to look: {look}"]
        out += ["Nothing open."] if not open_ else []
        out += ["", f"## Fixed ({len(fixed)})", "", *([f"- {shown(x['where'])}: {ISSUES[x['code']][1]} Last seen {x['last']}." for x in fixed] or ["None yet."]), ""]
        return "\n".join(out)


def sender(key: str, where: dict, timeout: float = 8):
    """The heartbeat's `send`: the PC's status to the owner's own row, with the key's hash (the key itself never leaves this PC
    for there). A request his phone made meanwhile comes back with it. A run can't carry one out, so it's answered, not lost."""
    base, public = str(where.get("url") or ""), str(where.get("key") or "")
    if not re.fullmatch(r"https://[a-z0-9-]+\.supabase\.co/?", base) or not public:
        return None
    hashed = hashlib.sha256(key.encode()).hexdigest()

    def rpc(fn: str, body: dict):
        req = urllib.request.Request(f"{base.rstrip('/')}/rest/v1/rpc/{fn}", data=json.dumps({"p_key_hash": hashed, **body}).encode(), method="POST",
                                     headers={"apikey": public, "Content-Type": "application/json", "User-Agent": "VinVerdict-collector/1"})
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8") or "null")

    def send(status: dict) -> list | None:
        try:
            asks = rpc("agent_beat", {"p_status": status})
        except (OSError, ValueError):
            return None
        for a in asks if isinstance(asks, list) else []:
            try:
                rpc("agent_done", {"p_id": a["id"], "p_ok": False, "p_result": "A search is running on the PC right now. Ask again when it's done."})
            except (OSError, ValueError, KeyError, TypeError):
                pass
        return asks if isinstance(asks, list) else []

    return send


class Off:
    """No auditor (a command that isn't a search, or one that couldn't start): takes every call and does nothing."""

    def __getattr__(self, _name):
        return lambda *a, **k: None
