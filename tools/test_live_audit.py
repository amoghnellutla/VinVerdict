"""The live auditor: every rule has a planted fault it must name, and a clean run must name nothing.
Run: .venv\\Scripts\\python tools/test_live_audit.py (its browser pages are made up here: no site is opened)."""
import json
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import live_audit as la  # noqa: E402

TC, CG, AL = "https://www.truecar.com/used-cars-for-sale/listings/toyota/camry/", "https://www.cargurus.com/search?maxPrice=15000", "https://www.autolist.com/listings"


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.home = Path(self.tmp.name)
        self.now = 1_798_880_400.0

    def audit(self, **k):
        a = la.LiveAudit(self.home, self.now, closed=lambda u: "/listing/" in u, clock=lambda: self.now, **k)
        self.addCleanup(lambda: self.assertEqual(dict(a.errors), {}))
        return a

    def codes(self, a):
        return {c for c, _ in a.found}

    def record(self, source="truecar", got=30, **k):
        return {"kind": "page", "source": source, "lane": "camry", "page": 1, "method": "first", "status": "ok", "cards": got, "extracted": got, "skipped": {}, "parseFailed": 0, "filters": "ok", "saved": "ok", "query": "abc", **k}

    def clean_run(self, pages=(TC, CG), got=30):
        a = self.audit()
        a.planned([("yours", u) for u in pages])
        for u in pages:
            a.step("Camry", "TrueCar")
            a.visit(u, u, 200, 900)
            a.record(self.record(la.site_name(u), got))
            a.sent({"op": "add", "search": 14, "items": [{"u": u}] * got}, {"matched": 1, "added": 1}, 400)
        return a


class Rules(Base):
    def test_a_clean_run_names_nothing(self):
        a = self.clean_run()
        a.end()
        self.assertEqual(a.found, {})
        self.assertEqual(a.counts(), {"yours": [2, 2]})
        self.assertEqual({k: a.n[k] for k in ("pages", "cars", "saved", "refused")}, {"pages": 2, "cars": 60, "saved": 2, "refused": 0})

    def test_a_lost_car_is_told_and_one_read_beside_the_boxes_isnt(self):
        for cards, told in ((24, False), (25, False), (26, True)):
            a = self.audit()
            a.record(self.record(got=25, cards=cards))
            self.assertEqual("count-mismatch" in self.codes(a), told, cards)

    def test_a_wrong_address_isnt_a_slow_page(self):
        a = self.audit()
        u = "https://www.craigslist.org/search/area/nowhere?cat=cta"
        a.planned([("yours", u)])
        a.visit(u, u, 404, 200, "read", "HTTPError")
        self.assertEqual(self.codes(a), {"page-error"})

    def test_every_rule_names_its_planted_fault(self):
        def usual(a, n):
            a.book["usual"]["truecar|camry||abc"] = [30, 28, 33, 30]
            a.record(self.record(got=n))

        def again(a):
            [a.visit(f"{CG}&p={i}", CG, 403, 50) for i in range(4)]

        def order(a):
            a.planned([("yours", TC), ("nationwide", CG)])
            a.visit(CG, CG, 200, 50)

        def unrecorded(a):
            a.planned([("yours", TC), ("yours", CG), ("yours", AL)])
            a.record(self.record())
            a.visit(TC, TC, 200, 50)
            a.visit(CG, CG, 200, 50)

        def quiet(a):
            self.now += la.QUIET + 1
            a.tick()

        def long(a):
            self.now += la.LONG + 1
            a.tick()

        faults = {
            "closed-page": lambda a: a.visit("https://www.truecar.com/used-cars-for-sale/listing/1/", "", 200, 50),
            "asked-again": again,
            "out-of-order": order,
            "refused": lambda a: a.visit(CG, CG, 429, 50),
            "login": lambda a: a.visit("https://www.facebook.com/marketplace", "https://www.facebook.com/login/?next=x", 200, 50),
            "sent-elsewhere": lambda a: a.visit(CG, "https://ads.example.com/", 200, 50),
            "page-error": lambda a: (a.planned([("yours", CG)]), a.visit(CG, CG, 404, 50)),
            "wide-missed": lambda a: a.issue("wide-missed", "craigslist", "3 of 20 cars the area pages had"),
            "load-failed": lambda a: a.visit(CG, "", None, 45000, error="TimeoutError"),
            "no-cars": lambda a: usual(a, 0),
            "fewer-cars": lambda a: usual(a, 6),
            "cars-not-read": lambda a: a.record(self.record(cards=40, parseFailed=10)),
            "count-mismatch": lambda a: a.record(self.record(cards=40)),
            "filters-changed": lambda a: a.record(self.record(filters="mismatch:price")),
            "no-towns": lambda a: a.issue("no-towns", "craigslist", "30 of 30 cards"),
            "nothing-fits": lambda a: a.sent({"op": "add", "search": 14, "items": [{"u": CG}] * 20}, {"matched": 0, "over": 0, "added": 0}, 50),
            "model-missed": lambda a: a.models({"autotempest": {"honda-civic": [300, 290], "scion-ia": [40, 0]}}),
            "not-saved": lambda a: a.sent({"op": "add", "search": 14, "items": [{"u": CG}]}, {"error": "HTTP 500"}, 50),
            "server-error": lambda a: a.sent({"op": "deep"}, {"error": "HTTP 504"}, 50),
            "slow-answer": lambda a: a.sent({"op": "deep"}, {}, 50_000),
            "not-recorded": unrecorded,
            "not-reached": lambda a: (a.planned([("yours", CG)]), a.end()),
            "listings-gone": lambda a: [a.visit(f"{CG}&id={i}", CG, 404 if i % 3 else 200, 50) for i in range(7)],
            "opened-twice": lambda a: [a.visit(CG, CG, 200, 50) for _ in range(4)],
            "stuck": quiet,
            "too-long": long,
            "browser-closed": lambda a: a.closed_browser(),
            "cut-short": lambda a: a.end("it crashed (ValueError)"),
        }
        self.assertEqual(set(faults), set(la.ISSUES), "a rule without a planted fault")
        for code, plant in faults.items():
            with self.subTest(code):
                a = self.audit()
                plant(a)
                self.assertIn(code, self.codes(a))
                a.end()

    def test_a_site_that_let_the_browser_back_in_isnt_being_pestered(self):
        a = self.audit()
        a.visit(CG, CG, 200, 50)
        a.wall(CG)
        a.record(self.record("cargurus", status="blocked", stop="blocked"))  # the same refusal, told twice
        for i in range(9):
            a.visit(f"{CG}&p={i}", CG, 200, 50)
            a.passed(CG)
        self.assertNotIn("asked-again", self.codes(a))
        self.assertIn("refused", self.codes(a))  # the page it refused stays told
        for i in range(3):
            a.visit(f"{CG}&q={i}", CG, 403, 50)
        self.assertIn("asked-again", self.codes(a))

    def test_searches_that_differ_only_after_the_hash_are_different_pages(self):
        a = self.audit()
        for m in ("Accord", "Camry", "Civic", "Corolla", "Prius"):
            a.visit(f"https://www.autolist.com/listings#make=x&model={m}&page=1", "", 200, 50)
        self.assertNotIn("opened-twice", self.codes(a))

    def test_what_is_no_trouble_isnt_named(self):
        a = self.audit()
        a.planned([("yours", TC), ("nationwide", CG), ("market", AL)])
        a.visit(TC, TC, 200, 50)
        a.wall(TC)  # a check that clears by itself on the same visit
        a.passed(TC)
        a.record(self.record())
        a.visit(CG, CG, 200, 50)  # his own are done: in order
        a.record(self.record("cargurus"))
        a.left(AL, "its site is left alone for now")  # left with a reason
        self.now += la.QUIET - 1  # one slow step
        a.tick()
        a.end()
        self.assertEqual(a.found, {})
        self.assertEqual(a.n["refused"], 0)

    def test_a_site_that_refused_isnt_also_blamed_for_its_unread_pages(self):
        a = self.audit()
        a.planned([("yours", CG), ("yours", CG + "&p=2")])
        a.visit(CG, CG, 403, 50)
        a.end()
        self.assertEqual(self.codes(a), {"refused"})

    def test_odd_input_never_reaches_the_search(self):
        a = la.LiveAudit(self.home, self.now, clock=lambda: self.now)
        for f in (lambda: a.record({"kind": "page", "skipped": 5, "cards": "x"}), lambda: a.record(None), lambda: a.sent({}, None, 5), lambda: a.visit("http://[bad", "", 200, 5), lambda: a.planned([(1,)]), lambda: a.knows(5)):
            f()
        a.end()
        self.assertTrue(a.errors)
        off = la.Off()
        self.assertIsNone(off.visit(1, 2, x=3))


class Kept(Base):
    def test_nothing_that_places_him_and_no_key_is_written(self):
        a = self.audit()
        a.visit("https://www.cargurus.com/search?zip=08540&maxPrice=15000&lat=40.1&location=Princeton", "", 200, 50)
        a.sent({"op": "add", "key": "SECRET", "items": [{"u": CG, "t": "call 555-0100"}]}, {"matched": 1, "added": 1}, 50)
        a.end()
        text = "".join(p.read_text(encoding="utf-8") for p in self.home.rglob("*") if p.is_file())
        self.assertIn("maxPrice=15000", text)
        for secret in ("08540", "40.1", "Princeton", "SECRET", "555-0100"):
            self.assertNotIn(secret, text)

    def run_with(self, *faults, visit=CG):
        a = self.audit()
        a.visit(visit, visit, 200, 50)
        [a.issue(c, w) for c, w in faults]
        before = {(r["code"], r["where"]): r for r in a.troubles()}
        a.end()
        self.now += 6 * 3600
        return before

    BAD, KEY = ("fewer-cars", "cargurus"), "fewer-cars|cargurus"

    def book(self):
        return json.loads((self.home / "live-book.json").read_text(encoding="utf-8"))

    def state(self):
        return la.state_of(self.book()["issues"][self.KEY])

    def fix(self):
        self.assertTrue(la.note_fix(self.home, self.KEY, "waits for the cards", "abc1234", time.strftime("%Y-%m-%d_%H%M", time.localtime(self.now - 3600))))

    def test_a_fix_is_solved_only_when_three_later_runs_prove_it_at_the_same_place(self):
        self.run_with(self.BAD)
        self.assertEqual(self.run_with(self.BAD)[self.BAD]["runs"], 1)
        self.fix()
        self.assertEqual(self.state(), "being proved")
        for _ in range(5):
            self.run_with(visit=TC)  # CarGurus wasn't opened: that proves nothing
        self.assertEqual(self.state(), "being proved")
        self.assertIn("## Solved and proved (0)", la.report(self.book()))
        for _ in range(3):
            self.run_with()
        self.assertEqual(self.state(), "solved")
        self.assertIn("Fix abc1234: waits for the cards. Clean runs since: 3 of 3.", la.report(self.book()))

    def test_a_fix_that_didnt_hold_opens_the_case_again_and_is_kept_as_failed(self):
        self.run_with(self.BAD)
        self.fix()
        self.run_with()
        self.run_with(self.BAD)
        self.assertEqual(self.state(), "open")
        self.assertIn("This fix didn't hold: abc1234", la.report(self.book()))
        self.fix()
        [self.run_with() for _ in range(3)]
        self.assertEqual(self.state(), "solved")
        self.run_with(self.BAD)  # solved, and back
        self.assertEqual(self.state(), "open")
        self.assertIn("came back", la.report(self.book()))

    def test_what_goes_away_by_itself_is_never_called_solved(self):
        self.run_with(self.BAD)
        [self.run_with() for _ in range(3)]
        self.assertEqual(self.state(), "passed")
        self.assertIn("## Solved and proved (0)", la.report(self.book()))

    def test_a_run_on_the_code_before_the_fix_judges_nothing(self):
        self.run_with(self.BAD)
        la.note_fix(self.home, self.KEY, "x", "abc", time.strftime("%Y-%m-%d_%H%M", time.localtime(self.now + 3600)))
        self.run_with(self.BAD)  # started before the PC had the fix
        self.assertEqual(self.state(), "being proved")
        self.assertFalse(la.note_fix(self.home, "no-cars|nowhere", "x", "abc"))

    def test_a_killed_run_is_closed_by_the_next_one(self):
        a = self.audit()
        a.step("Reading listing 4 of 9")
        a.visit(CG, CG, 403, 50)
        with a.file.open("a", encoding="utf-8") as f:
            f.write('{"kind":"vis')  # the line it was writing
        self.now += 6 * 3600
        b = self.audit()
        issues = b.book["issues"]
        self.assertEqual(set(issues), {"refused|cargurus", "cut-short|run"})
        self.assertIn("Reading listing 4 of 9", issues["cut-short|run"]["detail"])


class Told(Base):
    """What reaches whoever fixes it: serious trouble at once, and a case file with the evidence at the end."""

    def inbox(self):
        return [json.loads(x) for x in (self.home / "audit-inbox.jsonl").read_text(encoding="utf-8").splitlines()]

    def test_serious_trouble_is_told_at_once_and_only_once(self):
        a = self.audit()
        for _ in range(5):
            a.sent({"op": "add", "search": 14, "items": [{"u": CG}]}, {"error": "HTTP 500"}, 50)
        a.visit(CG, CG, 403, 50)  # the site's own doing: in the case file, not an alarm
        self.assertEqual([(r["event"], r["code"], r["where"]) for r in self.inbox()], [("trouble", "not-saved", "cargurus")])
        a.end()
        self.assertEqual(self.inbox()[-1]["event"], "case-ready")
        self.assertEqual({k: self.inbox()[-1][k] for k in ("stop", "fix", "watch")}, {"stop": 0, "fix": 1, "watch": 1})

    def test_the_case_file_holds_what_led_to_it(self):
        a = self.audit()
        a.book["usual"]["cargurus|camry||abc"] = [30, 28, 33, 30]
        a.step("Camry Hybrid: CarGurus")
        a.visit(CG, CG, 200, 900)
        a.record(self.record("cargurus", 0))
        a.end()
        text = (self.home / "runs" / f"case-{a.run}.md").read_text(encoding="utf-8")
        for x in ("key `no-cars|cargurus`", "usually about 30", "During: Camry Hybrid: CarGurus", "collect.ts", '"kind": "visit"', "maxPrice=15000"):
            self.assertIn(x, text)

    def test_a_clean_run_says_so_and_raises_no_alarm(self):
        a = self.clean_run()
        a.end()
        self.assertEqual([r["event"] for r in self.inbox()], ["case-ready"])
        self.assertIn("Nothing wrong was found.", (self.home / "runs" / f"case-{a.run}.md").read_text(encoding="utf-8"))

    def test_silence_is_noticed_while_it_lasts(self):
        a = self.audit()
        with patch.object(la, "TICK", 0.02):
            a.begin()
            self.now += la.QUIET + 5
            end = time.time() + 5
            while not (self.home / "audit-inbox.jsonl").exists() and time.time() < end:
                time.sleep(0.02)
            a.end()
        self.assertEqual(self.inbox()[0]["code"], "stuck")


class RealBrowser(Base):
    def test_it_sees_every_load_a_page_makes_and_leaves_the_page_alone(self):
        from playwright.sync_api import sync_playwright
        pages = {"/a": "<a id=n href='/b'>next</a>", "/b": "second", "/refuse": "no", "/jump": "<script>location.href='/b'</script>"}

        def answer(route):
            path = route.request.url.split(".com", 1)[1]
            route.fulfill(status=403 if path == "/refuse" else 200, content_type="text/html", body=f"<title>t</title>{pages.get(path, '')}")

        a = self.audit()
        with sync_playwright() as p:
            b = p.chromium.launch()
            ctx = b.new_context()
            ctx.route("**/*", answer)
            page = ctx.new_page()
            a.watch(page, ctx)
            base = "https://www.cargurus.com"
            self.assertEqual(page.goto(f"{base}/a", wait_until="domcontentloaded").status, 200)
            self.assertEqual(page.evaluate("() => Object.keys(window).filter(k => /vv|audit/i.test(k)).length"), 0)
            page.click("#n")
            page.wait_for_url("**/b")
            page.goto(f"{base}/refuse")
            page.goto(f"{base}/jump")
            page.wait_for_url("**/b")
            b.close()
        a.end()
        rows = [json.loads(x) for x in a.file.with_name(a.file.name + ".done").read_text(encoding="utf-8").splitlines()]
        self.assertEqual([r["url"].rsplit("/", 1)[1] for r in rows if r["kind"] == "visit"], ["a", "refuse", "jump"])
        self.assertEqual(sum(r["kind"] == "moved" and r["url"].endswith("/b") for r in rows), 2)
        self.assertEqual(self.codes(a), {"refused"})


class Wired(Base):
    """The collector's own shared points tell it: nothing can be read, asked or said around it."""

    def test_requests_plain_reads_checks_and_steps_all_arrive(self):
        import io
        import urllib.error
        import auto_collect as ac
        a = self.audit()
        cl = "https://www.craigslist.org/search/area/newyork?query=camry"

        class Page:
            url = CG
            text = "Access denied: verify you are human"

            def evaluate(self, js):
                return len(self.text) if "length : 0" in js else self.text

        def refuse(req, timeout=0):
            raise urllib.error.HTTPError(req.full_url, 429, "no", {}, io.BytesIO(b'{"error": "too many"}'))

        with patch.object(ac, "LIVE", a), patch.object(ac.urllib.request, "urlopen", refuse):
            self.assertEqual(ac.api({"key": "SECRET", "base": "https://x"}, {"op": "deep"}), {"error": "too many"})
            with self.assertRaises(ac.ClLimited):
                ac.cl_read(cl)
            ac.Status(None).say("Reading listing 1 of 2", "its miles")
            self.assertTrue(ac.bot_wall(Page()))
            self.assertEqual(a.now[0], "Reading listing 1 of 2")
        self.assertEqual(set(a.found), {("server-error", "vinverdict"), ("refused", "craigslist"), ("refused", "cargurus")})
        a.end()

    def test_the_search_goes_on_when_the_auditor_cant_start(self):
        import auto_collect as ac
        with patch.object(ac, "load", lambda *a: {"key": "k", "base": "https://x"}), patch.object(ac, "_api", lambda *a: {"error": "off"}), patch.object(ac.live_audit, "LiveAudit", side_effect=OSError("disk full")), patch("builtins.print"):
            ac.live_start(self.now)
            self.assertIsInstance(ac.LIVE, la.Off)
            ac.live_end()

    def test_every_page_the_run_opens_comes_from_the_watched_window(self):
        """A second way to open a page or a site would be a blind spot: whoever adds one has to tell the auditor."""
        import re
        src = (Path(__file__).resolve().parent / "auto_collect.py").read_text(encoding="utf-8")
        self.assertEqual(len(re.findall(r"urlopen\(", src)), 3)  # VinVerdict, Craigslist's plain read, his phone's note
        self.assertEqual(len(re.findall(r"launch_persistent_context\(", src)), 3)  # the run's window; by hand only: --login, --unblock


if __name__ == "__main__":
    unittest.main()
