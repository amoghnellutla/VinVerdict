"""
Every promising offer reaches its deep check by itself (Dec 26, 2026: "zero silently skipped candidates"): the work list
the collector keeps for VinVerdict, deep checks that go on past an error or a car its page rules out, a crash after the
page was read, runs between the searches (--work) and an older VinVerdict. Offline: VinVerdict, the browser and the pages
are stand-ins, and the state is a file in a temporary folder.

Run: .venv\\Scripts\\python -I tools/test_work.py
"""
import contextlib
import io
import json
import os
import sys
import tempfile
import time
import types
import unittest
from pathlib import Path
from unittest.mock import patch

os.environ["VV_COLLECTOR_HOME"] = tempfile.mkdtemp(prefix="vv-collector-test-")
os.environ.pop("VV_DEEP", None)
sys.path.insert(0, str(Path(__file__).resolve().parent))
import offline  # noqa: E402,F401  (no test reaches the internet)
import auto_collect as ac  # noqa: E402

CFG = {"key": "vvc_secret", "base": "http://localhost"}
ALL = {"priced": True, "pageRead": True}


def car(n: int, site: str | None = None) -> str:
    return f"https://www.{site or f'dealer{n}'}.com/used/camry-{n}"


class Crash(BaseException):
    """The PC turned off: nothing after it runs, whatever is caught."""


class Vin:
    """VinVerdict's collector API as the work list needs it: offers it has stored, what it's asked, and what it answers."""

    def __init__(self, *urls: str, great=()):
        self.offers = list(urls)
        self.great = set(great)
        self.sent: list[dict] = []
        self.out: set[str] = set()  # ruled out by what their page says
        self.fail: dict[str, object] = {}  # a listing whose check doesn't answer
        self.gone: set[str] = set()
        self.told: set[str] = set()
        self.knows_work = True
        self.forget: set[str] = set()  # offers its list loses (a fault)

    def ops(self) -> list[str]:
        return [p["op"] + ("+page" if p.get("page") else "") + ("+verify" if p.get("verify") else "") + ("+starting" if p.get("starting") else "") for p in self.sent]

    def api(self, cfg, payload, timeout=60):
        self.sent.append(json.loads(json.dumps(payload)))  # as it would arrive: only what JSON carries
        return getattr(self, "op_" + payload["op"], lambda p: {"error": "Unknown request."})(self.sent[-1])

    def waiting(self, p) -> list[str]:
        ledger = {x["url"]: x["state"] for x in p["listed"]}
        have = {d["key"] for d in p["deep"]} | set(p["tried"])
        rows = [u for u in self.offers if ac.listing_key(u) not in have and u not in ledger and u not in self.out and ac.listing_site(u) not in p["walled"]]
        rows.sort(key=lambda u: u not in self.great)
        return [u for u in rows if u in self.great] if p.get("only") == "great" else rows

    def op_deep(self, p):
        line = self.waiting(p)
        page = p.get("page")
        if page and page["url"] in line:
            u = page["url"]
            bad = self.fail.get(u)
            if isinstance(bad, BaseException):
                raise bad
            if bad:
                return {"error": bad}
            key = ac.listing_key(u)
            return {"result": {"key": key, "name": u.rsplit("/", 1)[1], "price": 12000, "decision": "closer-look", "url": u, "by": "ai", "done": ALL}, "left": 0, "more": len(line) > 1}
        if not line:
            return {"result": None, "left": 0, "more": False, "stop": "No offer is waiting for its deep check."}
        return {"gather": {"url": line[0], "key": ac.listing_key(line[0]), "search": 1}, "left": 0, "more": len(line) > 1}

    def op_work(self, p):
        if not self.knows_work:
            return {"error": "Unknown request."}
        had = {x["id"]: x for x in p["work"]}
        done = {d["key"] for d in p["deep"]}
        items = []
        for u in self.offers:
            key = ac.listing_key(u)
            i = f"1|{key}|r1"
            x = had.get(i, {"id": i, "search": 1, "key": key, "rev": "r1", "url": u, "vin": None, "name": "Camry", "price": 12000, "via": "new", "at": ac.iso_now()})
            x = {**x, "grade": "great" if u in self.great else "plausible"}
            if x.get("state") != "running" or p.get("starting"):
                x.update(state="done" if key in done or u in self.out else "queued", why="Checked" if key in done else "Not checked yet")
            items.append(x)
        n = lambda s: sum(x["state"] == s for x in items)  # noqa: E731
        zero = {"offers": 0, "great": 0, "queued": 0, "running": 0, "finished": 0, "blocked": {}, "qualified": 0, "review": 0, "excluded": 0}
        counts = {"new": {**zero, "offers": len(items), "great": len(self.great), "queued": n("queued"), "running": n("running"), "finished": n("done"), "blocked": {"No VIN": 2}}, "recovered": zero, "unaccounted": 0, "overdue": 0}
        if p.get("verify"):
            lost = [x["id"] for x in items if x["id"] not in had]
            return {"unaccounted": lost, "counts": {**counts, "unaccounted": len(lost)}}
        line = self.waiting({**p, "only": None})
        return {"work": [x for x in items if x["url"] not in self.forget], "missing": [], "counts": counts, "great": sum(u in self.great for u in line), "queued": len(line)}

    def op_listed(self, p):
        out = []
        for e in p["checks"]:
            state = "gone" if e["url"] in self.gone or e.get("status") == 404 else "unknown"
            out.append({"key": e["url"].split("//www.")[1], "url": e["url"], "state": state, "at": ac.iso_now(), "why": e.get("error") or "the page didn't show the car", "signal": "sold"})
        return {"entries": out}

    def op_listed_plan(self, p):
        return {"items": []}

    def op_add(self, p):
        return {"read": 1, "matched": 1, "added": 0}

    def op_run(self, p):
        self.told = {x["key"] for x in p.get("work", [])}
        return {"saved": True, "notDeals": [], "deals": [], **({"work": [{**x, "told": True} for x in p["work"]]} if p.get("work") else {})}


class Base(unittest.TestCase):
    def setUp(self):
        for f in (ac.STATE, ac.WORK_TRACE, ac.LOCK, ac.CONFIG):
            f.unlink(missing_ok=True)
        self.v = Vin()
        self.read: list[str] = []
        self.added: list[tuple] = []
        self.pages: dict[str, dict] = {}
        self.said = io.StringIO()
        for c in (patch.object(ac, "api", lambda *a, **k: self.v.api(*a, **k)), patch.object(ac, "pause", lambda: None), contextlib.redirect_stdout(self.said)):
            c.__enter__()
            self.addCleanup(c.__exit__, None, None, None)

    def gather(self, url):
        self.read.append(url)
        p = self.pages.get(url)
        if isinstance(p, BaseException):
            raise p
        if p:
            return json.loads(json.dumps(p))
        return {**ac.page_dict(url, "2016 Camry VIN", [], []), "read": {"evidence": {"url": url, "status": 200, "n": 900}, "item": {"u": url, "t": "2016 Camry VIN", "p": 1}}}

    def send(self, sid, item):
        self.added.append((sid, item["u"]))
        return {}

    def deep(self, state, **o):
        return ac.deep_checks(CFG, [], state, gather=self.gather, send=self.send, **o)

    def disk(self):
        return json.loads(ac.STATE.read_text(encoding="utf-8"))

    def trace(self):
        return [json.loads(x) for x in ac.WORK_TRACE.read_text(encoding="utf-8").splitlines()]


class Checks(Base):
    def test_goes_on_after_a_free_check_until_theres_no_more(self):
        self.v = Vin(*[car(i) for i in range(5)])
        out = self.deep({})
        self.assertEqual(len(out), 5)  # `left` is 0 all along: `more` decides
        self.assertEqual(self.v.ops(), ["deep", "listed", "deep+page"] * 5)

    def test_at_most_eight_a_run(self):
        self.v = Vin(*[car(i) for i in range(12)])
        self.assertEqual(len(self.deep({})), 8)

    def test_one_cars_error_or_time_out_doesnt_end_the_rest(self):
        self.v = Vin(car(1), car(2), car(3), car(4))
        self.v.fail = {car(1): "HTTP 504", car(3): TimeoutError("timed out")}
        state = {}
        self.assertEqual({r["url"] for r in self.deep(state)}, {car(2), car(4)})
        self.assertEqual({k: v["n"] for k, v in state["deep_tries"].items()}, {ac.listing_key(car(1)): 1, ac.listing_key(car(3)): 1})
        self.assertEqual(self.read, [car(1), car(2), car(3), car(4)])  # each page once

    def test_two_errors_in_a_row_stop_it(self):
        self.v = Vin(car(1), car(2), car(3))
        self.v.fail = {car(1): "HTTP 500", car(2): "HTTP 500"}
        self.assertEqual(self.deep({}), [])
        self.assertEqual(self.read, [car(1), car(2)])
        self.assertIn("stopped after 2 in a row", self.said.getvalue())

    def test_a_car_its_page_rules_out_gives_the_turn_to_the_next(self):
        self.v = Vin(car(1), car(2))
        state = {}
        real = self.v.op_add
        self.v.op_add = lambda p: (self.v.out.add(p["items"][0]["u"]) if p["items"][0]["u"] == car(1) else None, real(p))[1]
        out = ac.deep_checks(CFG, [], state, gather=self.gather, send=lambda sid, it: self.v.api(CFG, {"op": "add", "search": sid, "items": [it]}))
        self.assertEqual([r["url"] for r in out], [car(2)])
        self.assertEqual(state["deep_tries"], {})  # not a failed try
        self.assertEqual(self.v.ops(), ["deep", "listed", "add", "deep+page", "listed", "add", "deep+page"])

    def test_three_pages_a_site_and_the_others_still_go(self):
        self.v = Vin(*[car(i, "truecar") for i in range(5)], car(9))
        self.deep({})
        self.assertEqual(self.read, [car(0, "truecar"), car(1, "truecar"), car(2, "truecar"), car(9)])
        self.assertEqual([r.get("full") for r in self.v.sent if r["op"] == "deep"][-1], ["truecar"])

    def test_the_time_limit(self):
        self.v = Vin(car(1), car(2))
        with patch.object(ac, "DEEP_RUN_SECONDS", -1):
            self.assertEqual(self.deep({}), [])
        self.assertEqual(self.v.sent, [])

    def test_only_great_and_the_refusing_sites_are_said(self):
        self.v = Vin(car(1), car(2), car(3, "cargurus"), great=[car(2), car(3, "cargurus")])
        self.assertEqual([r["url"] for r in self.deep({}, walled={"cargurus"}, only="great", most=2)], [car(2)])
        self.assertTrue(all(p["only"] == "great" and p["walled"] == ["cargurus"] for p in self.v.sent if p["op"] == "deep"))

    def test_an_older_server_stops_when_none_are_left(self):
        self.v = Vin(car(1), car(2))
        real = self.v.op_deep
        self.v.op_deep = lambda p: {k: v for k, v in real(p).items() if k != "more"}
        self.assertEqual(len(self.deep({})), 1)


class ThePage(Base):
    def test_is_sent_to_its_search_before_the_check(self):
        self.v = Vin(car(1))
        self.deep({})
        self.assertEqual(self.added, [(1, car(1))])
        self.assertNotIn("read", self.v.sent[-1]["page"])  # what's for this PC stays here

    def test_that_couldnt_be_read_rests(self):
        self.v = Vin(car(1), car(2))
        self.pages[car(1)] = {**ac.page_dict(car(1), "", [], [], "a bot check"), "read": {"evidence": {"url": car(1), "error": "a bot check"}}}
        state = {}
        self.assertEqual([r["url"] for r in self.deep(state)], [car(2)])
        self.assertEqual([(e["url"], e["state"]) for e in state["listed"].values()], [(car(1), "unknown")])
        self.assertEqual((self.added, state["deep_tries"]), ([(1, car(2))], {}))

    def test_that_was_read_never_rests(self):
        self.v = Vin(car(1))
        state = {}
        self.deep(state)
        self.assertEqual(state.get("listed", {}), {})

    def test_that_says_sold_isnt_checked_or_added(self):
        self.v = Vin(car(1), car(2))
        self.v.gone = {car(1)}
        state = {}
        self.assertEqual([r["url"] for r in self.deep(state)], [car(2)])
        self.assertEqual(self.added, [(1, car(2))])
        self.assertEqual([e["state"] for e in state["listed"].values()], ["gone"])

    def test_photos_are_left_out_before_the_request_is_too_big(self):
        page = ac.page_dict(car(1), "words", [], ["A" * 400] * 4)
        with patch.object(ac, "DEEP_BODY_MAX", 1200):
            ac.deep_ask(CFG, {"op": "deep", "page": page, "listed": [], "deep": [], "tried": [], "walled": []}, 5)
        self.assertEqual(len(self.v.sent[0]["page"]["photos"]), 2)
        self.assertEqual(len(page["photos"]), 4)


class Page:
    """A listing's page in the browser."""

    def __init__(self, text="2016 Toyota Camry Hybrid\nVIN: 4T1BD1FK0GU100000", status=200, final=None):
        self.text, self.status, self.final, self.url = text, status, final, ""

    def goto(self, u, **_):
        self.url = self.final or u
        return types.SimpleNamespace(status=self.status)

    def evaluate(self, js):
        if js == ac.READ_DEEP:
            return {"text": self.text, "links": [], "imgs": [], "final": self.url}
        if js == ac.READ_LISTING:
            return {"title": "", "h1": "", "main": self.text, "n": len(self.text), "final": self.url}
        if js == ac.TC_HISTORY_TAB:
            return False
        if js == ac.TC_HISTORY_TEXT:
            return "No accidents reported"
        return None if "data-latitude" in js else self.text


class Win:
    ctx = None

    def __init__(self, page):
        self.page = page

    def alive(self):
        return self.page

    def fit(self, force=False):
        pass

    def wait(self, ms):
        pass

    def close(self):
        pass


SILENT = types.SimpleNamespace(say=lambda *a: None, close=lambda **k: None)


class GatherPage(Base):
    def one(self, page, url=car(1), wall=False, walled=None):
        with patch.object(ac, "bot_wall", lambda p: wall):
            return ac.gather_page(Win(page), SILENT, url, set() if walled is None else walled)

    def test_the_same_listing_goes_to_its_search_with_its_history(self):
        u = "https://www.truecar.com/used-cars-for-sale/listing/4T1BD1FK0GU100000/"
        with patch.object(ac, "page_closed", lambda u: False):  # the reader itself, for the day a site with a history section may be opened
            read = self.one(Page(), u)["read"]
        self.assertEqual(read["item"]["u"], u)
        self.assertTrue(read["item"]["t"].startswith(f"{ac.HISTORY_START}\nNo accidents reported"))
        self.assertEqual(self.one(Page())["read"]["item"]["t"], Page().text)

    def test_a_page_closed_to_automated_visitors_is_never_opened(self):
        """TrueCar's robots.txt (2027-01-01) closes its single-listing pages; its search pages are open."""
        tc = "https://www.truecar.com/used-cars-for-sale/listing/4T1BD1FK0GU100000/"

        class Never:
            def alive(self):
                raise AssertionError("the browser was asked for a closed page")

        got = ac.gather_page(Never(), SILENT, tc, set())
        self.assertEqual(got["error"], "its site asks automated visitors not to open it")
        self.assertNotIn("read", got)
        s = {"id": 1, "maxPrice": 15000}
        self.assertEqual([u for _, u in ac.best_opens([(s, tc, 0.1), (s, car(2), 0.5)], {"seen": {}}, 5)], [car(2)])
        with patch.object(ac, "api", lambda *a, **k: {"items": [{"url": tc, "expect": {}}, {"url": car(3), "expect": {}}]}), patch.object(ac.NIGHT, "wanted", lambda *a: []):
            self.assertEqual([x["url"] for x in ac.recheck_plan({}, {"listed": {}}, set(), 5)], [car(3)])
        for u, closed in ((tc, True), (tc.replace("www.", ""), True), ("https://www.truecar.com/used-cars-for-sale/listings/toyota/camry/", False), ("https://nottruecar.com/used-cars-for-sale/listing/x/", False), ("http://[bad", False)):
            self.assertEqual(bool(ac.page_closed(u)), closed, u)

    def test_another_page_instead_doesnt(self):
        self.assertNotIn("item", self.one(Page(final="https://www.dealer1.com/inventory"))["read"])

    def test_what_couldnt_be_read_says_why(self):
        walled = set()
        self.assertEqual(self.one(Page(), wall=True, walled=walled)["read"]["evidence"]["error"], "a bot check")
        self.assertEqual(walled, {"dealer1"})
        self.assertNotIn("read", self.one(Page(), walled=walled))  # not opened again, so nothing was seen
        self.assertEqual(self.one(Page(status=404))["read"]["evidence"]["status"], 404)
        # A Craigslist ad its seller took down (Dec 27): the status goes along, so VinVerdict can say it's gone.
        self.assertEqual(self.one(Page(text="This posting has expired.", status=410), "https://cnj.craigslist.org/cto/8004621987.html")["read"]["evidence"]["status"], 410)
        self.assertEqual(self.one(Page(text=" "))["read"]["evidence"]["error"], "an empty page")


class TheList(Base):
    def test_syncing_twice_adds_nothing(self):
        self.v = Vin(car(1), car(2))
        state = {}
        ac.work_sync(CFG, state)
        first = json.dumps(state["work"])
        ac.work_sync(CFG, state)
        self.assertEqual(json.dumps(state["work"]), first)
        self.assertEqual(len({x["id"] for x in self.disk()["work"]}), 2)
        self.assertEqual([t["event"] for t in self.trace()], ["queued", "queued"])  # only what changed

    def test_the_same_item_twice_in_an_answer_is_kept_once(self):
        state = {}
        ac.work_keep(state, [{"id": "a", "state": "queued"}, {"id": "a", "state": "queued"}, {"no": "id"}, "x"])
        self.assertEqual(state["work"], [{"id": "a", "state": "queued"}])
        ac.work_keep(state, [{"id": "a", "state": "queued"}, {"id": "a", "state": "superseded"}])
        self.assertEqual(state["work"], [{"id": "a", "state": "queued"}])

    def test_says_what_was_checked_before_and_the_digest_says_whats_gone(self):
        state = {"work": [{"id": "a", "key": "a", "state": "blocked", "runs": 1}, {"id": "b", "key": "b", "state": "queued"}]}
        self.assertEqual(ac.work_fields(state)["before"], ["a"])
        ac.save(ac.STATE, state)
        self.assertIn("listed", ac.flush_body())

    def test_rows_it_couldnt_read_are_never_called_verified(self):
        counts = {"new": {"offers": 1}, "recovered": {}, "unaccounted": 0, "overdue": 0}
        with patch.object(ac, "api", lambda *a, **k: {"unaccounted": [], "counts": counts, "partial": 1}):
            ac.work_verify(CFG)
        self.assertIn("NOT fully verified: 1 of your searches", self.said.getvalue())
        self.assertEqual(self.trace()[-1]["state"], "partial")

    def test_a_busy_minute_is_waited_out_once(self):
        state, answers, waits = {}, [{"error": "Too many requests."}, {"work": [{"id": "a", "key": "a", "state": "queued"}]}], []
        with patch.object(ac, "api", lambda *a, **k: answers.pop(0)), patch.object(ac.time, "sleep", waits.append):
            self.assertIsNotNone(ac.work_sync(CFG, state))
        self.assertEqual((len(state["work"]), waits), (1, [ac.WORK_WAIT]))

    def test_no_answer_changes_nothing(self):
        state = {"work": [{"id": "a", "key": "a", "state": "queued"}]}
        for got in (OSError("no internet"), {"error": "HTTP 503"}, {"work": "?"}, []):
            def api(*a, **k):
                if isinstance(got, Exception):
                    raise got
                return got
            with patch.object(ac, "api", api):
                self.assertIsNone(ac.work_sync(CFG, state))
                self.assertIsNone(ac.work_verify(CFG))
        self.assertEqual(state["work"], [{"id": "a", "key": "a", "state": "queued"}])

    def test_a_crash_after_the_page_was_read_is_taken_up_again_once(self):
        self.v = Vin(car(1), great=[car(1)])
        state = {}
        ac.work_sync(CFG, state)
        self.v.fail = {car(1): Crash()}
        with self.assertRaises(Crash):
            self.deep(state)
        left = self.disk()["work"][0]
        self.assertEqual((left["state"], left["runs"]), ("running", 1))
        self.assertGreater(ac.iso_seconds(left["lease"]), time.time() + 14 * 60)
        # The next run, from the disk alone: before its search pages.
        self.v.fail, self.v.sent = {}, []
        state = ac.load(ac.STATE, {})
        ac.work_first(CFG, state, set(), self.gather, self.send)
        self.assertEqual(self.v.ops(), ["work+starting", "deep", "listed", "deep+page"])
        ac.work_sync(CFG, state)
        self.deep(state)
        x = self.disk()["work"][0]
        self.assertEqual((x["state"], x["runs"], x["started"]), ("done", 2, left["started"]))
        self.assertEqual(self.v.ops().count("deep+page"), 1)
        self.assertEqual([t["event"] for t in self.trace()], ["queued", "started", "page read", "queued", "started", "page read", "finished", "done"])

    def test_a_run_starts_with_at_most_two_potential_great_deals(self):
        self.v = Vin(*[car(i) for i in range(6)], great=[car(1), car(2), car(3)])
        ac.work_first(CFG, {}, set(), self.gather, self.send)
        self.assertEqual(self.read, [car(1), car(2)])
        self.v = Vin(car(7))
        ac.work_first(CFG, {}, set(), self.gather, self.send)
        self.assertEqual(self.v.ops(), ["work+starting"])

    def test_the_check_reads_the_disk_and_a_lost_offer_is_loud(self):
        self.v = Vin(car(1), car(2))
        state = {}
        ac.work_sync(CFG, state)
        self.assertEqual(ac.work_verify(CFG)["unaccounted"], [])
        self.assertIn("0 unaccounted, 0 overdue", self.said.getvalue())
        self.assertIn("2 promising (0 potential Great): 2 in line, 0 deep-checked, 2 blocked (No VIN 2)", self.said.getvalue())
        self.assertNotIn("WARNING", self.said.getvalue())
        ac.save(ac.STATE, {"work": state["work"][:1]})  # what's on disk, whatever the run holds in memory
        ac.work_verify(CFG)
        self.assertIn("WARNING: 1 PROMISING OFFER(S) UNACCOUNTED FOR", self.said.getvalue())
        self.assertTrue(ac.NOTE.search("WARNING: 1 PROMISING") and ac.NOTE.search("Offers: 2 promising"))

    def test_the_trace_stays_small_and_has_no_key(self):
        with patch.object(ac, "WORK_TRACE_MAX", 4000):
            for i in range(60):
                ac.work_trace("queued", [{"id": f"1|k{i}|r", "key": f"k{i}", "state": "queued", "why": "Not checked yet", "vin": "4T1BD1FK0GU100000"}])
            self.assertLess(ac.WORK_TRACE.stat().st_size, 4200)
        rows = self.trace()  # whole lines only
        self.assertEqual((rows[-1]["key"], set(rows[-1])), ("k59", {"at", "event", "id", "key", "state", "why"}))
        self.assertNotIn("vvc_", ac.WORK_TRACE.read_text(encoding="utf-8"))

    def test_the_run_report_carries_it_and_keeps_whats_told(self):
        self.v = Vin(car(1))
        state = {}
        ac.work_sync(CFG, state)
        row = {"search": "S", "searchId": 1, "where": "Web", "url": None, "read": 1, "fit": 0, "new": 0, "kept": []}
        ac.send_run(CFG, [row], {}, CFG["base"], "2026-12-26T00:00:00Z", [], state)
        sent = self.v.sent[-1]
        self.assertEqual((len(sent["work"]), sent["report"]["workCounts"]["new"]["offers"]), (1, 1))
        self.assertNotIn("kind", sent["report"])
        self.assertTrue(self.disk()["work"][0]["told"])


class Saving(Base):
    def test_a_write_that_stops_halfway_leaves_the_last_good_copy(self):
        ac.save(ac.STATE, {"work": [1]})
        with patch.object(ac.os, "replace", side_effect=Crash()), self.assertRaises(Crash):
            ac.save(ac.STATE, {"work": [2]})
        self.assertEqual(self.disk(), {"work": [1]})

    def test_a_file_being_read_that_moment_is_waited_for(self):
        real, tries = ac.os.replace, []

        def busy(a, b):
            tries.append(1)
            if len(tries) < 3:
                raise PermissionError("in use")
            real(a, b)
        with patch.object(ac.os, "replace", busy), patch.object(ac.time, "sleep", lambda s: None):
            ac.save(ac.STATE, {"a": 1})
        self.assertEqual((self.disk(), len(tries)), ({"a": 1}, 3))

    def test_resting_pages_are_sent_even_with_many_gone(self):
        at = ac.iso_now()
        state = {"listed": {str(i): {"url": str(i), "at": at, "state": "gone"} for i in range(900)}}
        state["listed"]["x"] = {"url": "x", "at": at, "state": "unknown"}
        out = ac.ledger_out(state)
        self.assertEqual((len(out), out[-1]["url"]), (600, "x"))


@contextlib.contextmanager
def browser(page=None):
    """No Playwright and no window: `Window` is the stand-in page."""
    opened = []

    class Play:
        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False
    mods = {"playwright": types.ModuleType("playwright"), "playwright.sync_api": types.SimpleNamespace(sync_playwright=Play)}
    with patch.dict(sys.modules, mods), patch.object(ac, "Window", lambda p, view, status: opened.append(view) or Win(page or Page())), patch.object(ac, "bot_wall", lambda p: False):
        yield opened


class BetweenRuns(Base):
    def setUp(self):
        super().setUp()
        ac.save(ac.CONFIG, CFG)

    def main(self, *args):
        out, err = sys.stdout, sys.stderr
        try:
            with patch.object(sys, "argv", ["auto_collect.py", *args]):
                return ac.main()
        finally:
            for x in {sys.stdout, sys.stderr}:
                if isinstance(x, ac.RunLog):
                    x.file.close()
            sys.stdout, sys.stderr = out, err

    def test_checks_whats_in_line_with_no_search_pages(self):
        self.v = Vin(car(1), car(2))
        with browser() as opened:
            self.assertEqual(self.main("--work"), 0)
        self.assertEqual(opened, ["hidden"])
        ops = self.v.ops()
        self.assertEqual([o for o in ops if o not in ("listed", "add")],
                         ["work+starting", "listed_plan", "work", "deep", "deep+page", "deep", "deep+page", "work", "run", "work", "work+verify"])
        report = next(p for p in self.v.sent if p["op"] == "run")["report"]
        self.assertEqual((report["kind"], report["pages"], len(report["deep"])), ("work", [{"search": "Between runs", "searchId": None, "where": "Deep checks only", "url": None, "read": 0, "fit": 0, "new": 0}], 2))
        self.assertEqual([x["state"] for x in self.disk()["work"]], ["done", "done"])
        self.assertFalse(ac.LOCK.exists())
        self.assertFalse(ac.LOG.exists())  # the last search run's log is left alone
        self.assertIn("0 unaccounted", ac.WORK_LOG.read_text(encoding="utf-8"))

    def test_nothing_in_line_opens_no_browser(self):
        with browser() as opened:
            self.assertEqual(self.main("--work"), 0)
        self.assertEqual((opened, self.v.ops()), ([], ["work+starting", "work+verify"]))

    def test_a_search_waits_for_it_instead_of_stopping(self):
        import os
        ac.WORKING.write_text(str(os.getpid()), encoding="utf-8")
        self.addCleanup(lambda: ac.WORKING.unlink(missing_ok=True))
        tries = [False, False, True]
        with patch.object(ac, "take_lock", lambda: tries.pop(0)), patch.object(ac.time, "sleep", lambda s: None):
            self.assertTrue(ac.lock_after_read())
        ac.WORKING.unlink()
        with patch.object(ac, "take_lock", lambda: False), patch.object(ac.time, "sleep", lambda s: None):
            self.assertFalse(ac.lock_after_read())

    def test_waits_for_nobody_while_another_run_is_going(self):
        with patch.object(ac, "lock_after_read", lambda: False):
            self.assertEqual(self.main("--work"), 0)
        self.assertEqual(self.v.sent, [])

    def test_an_older_server_is_left_alone(self):
        self.v = Vin(car(1))
        self.v.knows_work = False
        with browser() as opened:
            self.assertEqual(self.main("--work"), 0)
        self.assertEqual((opened, self.v.ops()), ([], ["work+starting"]))


class WholeRun(Base):
    """run() itself, with one search and no search pages to read."""

    def go(self):
        ac.save(ac.CONFIG, CFG)
        s = {"id": 1, "name": "Camry", "zip": "08540"}
        self.v.op_searches = lambda p: {"searches": [s]}
        self.v.op_script = lambda p: {"script": "x"}
        self.v.op_dealers = lambda p: {"searches": [{"name": "Camry", "search": 1, "ran": True, "note": "1 read", "checked": 1, "kept": []}]}
        with browser(), patch.object(ac, "reach", lambda cfg: {"searches": [s]}), patch.object(ac, "CL_SITES", []), patch.object(ac, "CL_MORE", []), patch.object(ac, "SITES", []), patch.object(ac, "FB_HUBS", []), \
                patch.object(ac, "market_queue", lambda z: []), patch.object(ac, "train_weekly", lambda s: None), patch.object(ac, "notify", lambda *a: None):
            return ac.run("hidden")

    def order(self):
        return [o for o in self.v.ops() if o not in ("searches", "script", "dealers", "listed_plan", "listed", "add")]

    def test_leftovers_first_then_every_offer_then_the_check_of_the_disk(self):
        self.v = Vin(car(1), car(2), great=[car(2)])
        self.assertEqual(self.go(), 0)
        self.assertEqual(self.order(), ["work+starting", "deep", "deep+page", "work", "deep", "deep+page", "work", "run", "work", "work+verify"])
        self.assertEqual([d["key"] for d in next(p for p in self.v.sent if p["op"] == "run")["report"]["deep"]], [ac.listing_key(car(1)), ac.listing_key(car(2))])
        disk = self.disk()["work"]
        self.assertEqual(([x["state"] for x in disk], [x["runs"] for x in disk], self.v.sent[-1]["work"]), (["done", "done"], [1, 1], disk))

    def test_an_older_server_gets_the_run_it_knows(self):
        self.v = Vin()
        self.v.knows_work = False
        self.assertEqual(self.go(), 0)
        report = next(p for p in self.v.sent if p["op"] == "run")
        self.assertNotIn("work", report)
        self.assertNotIn("workCounts", report["report"])
        self.assertNotIn("Offers:", self.said.getvalue())
        self.assertFalse(ac.WORK_TRACE.exists())

    def test_a_work_list_that_fails_never_stops_the_report(self):
        self.v = Vin(car(1))

        def broken(p):
            raise TimeoutError("timed out")
        self.v.op_work = broken
        self.assertEqual(self.go(), 0)
        self.assertIn("run", self.v.ops())
        self.assertIn("NOT verified", self.said.getvalue())


if __name__ == "__main__":
    unittest.main()
