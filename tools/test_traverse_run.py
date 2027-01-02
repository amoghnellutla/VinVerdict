"""
A whole run of the collector with its pages read to the end (auto_collect.run with traverse.py): a real Chromium on made-up
pages at 127.0.0.1, and a made-up VinVerdict. The wiring, not the sites.

Run: .venv\\Scripts\\python -I tools/test_traverse_run.py
"""
import contextlib
import io
import json
import sys
import time
import unittest
import urllib.parse
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import test_traverse as tt  # noqa: E402  (sets VV_COLLECTOR_HOME to a folder of its own)

ac, pj, tv, Site = tt.ac, tt.pj, tt.tv, tt.Site


class Run(tt.Base):
    def setUp(self):
        super().setUp()
        self.asked, self.sites, self.mode = [], {}, "on"
        # Autotrader has three pages; the others one each (TrueCar three too, but one a turn).
        for i, name in enumerate(("autotrader", "truecar", "autotempest", "carvana", "offerup", "autolist", "facebook")):
            self.sites[name] = Site(list(range(1000 * i, 1000 * i + (67 if name in ("autotrader", "truecar") else 12))))
        type(self).site = self
        win = mock.MagicMock()
        win.alive.return_value = win.page = self.page
        win.wait = lambda ms: self.page.wait_for_timeout(min(ms, 80))
        fake = mock.MagicMock()
        local = lambda site: f"{self.home}/list?" + urllib.parse.urlencode({"site": site, "max_price": 20000})  # noqa: E731
        self.camry = {"id": 1, "name": "Civic", "make": "Honda", "model": "Civic", "zip": "66952", "minYear": 2014, "maxYear": 2018, "maxPrice": 20000}
        for k, v in {"api": self.api, "Window": lambda *a: win, "Status": mock.MagicMock(), "PhotoMemory": mock.MagicMock(), "pause": lambda: None, "market_queue": lambda z: [], "CL_SITES": [], "CL_MORE": [], "FB_HUBS": ["nyc"],
                     "site_url": lambda s, site: local(site), "fb_url": lambda s, hub: local("facebook"), "read_history": lambda *a: None, "map_point": lambda *a: None, "expand_fb": lambda *a: None, "best_opens": lambda *a: [], "SITE_HOME": {},
                     "deep_checks": lambda *a, **k: [], "work_first": lambda *a: None, "work_sync": lambda *a: None, "work_verify": lambda *a: None, "recheck_plan": lambda *a: [], "recheck_listings": lambda *a, **k: [], "send_checks": lambda *a: None,
                     "digest_send": lambda *a: "", "train_weekly": lambda *a: "", "write_report": lambda *a: None, "notify": lambda *a: None, "mark_on_page": lambda *a: None, "fb_logged_in": lambda *a: False, "PAGE_LOG": self.log.append}.items():
            p = mock.patch.object(ac, k, v)
            p.start()
            self.addCleanup(p.stop)
        for p in (mock.patch.dict(sys.modules, {"playwright": fake, "playwright.sync_api": fake}), mock.patch.object(ac.time, "sleep")):
            p.start()
            self.addCleanup(p.stop)
        ac.HOME.mkdir(exist_ok=True)
        for f in (ac.STATE, ac.PAGE_TURNS):
            f.unlink(missing_ok=True)

    # the made-up sites
    def page_of(self, path):
        return dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(path).query)).get("site")

    def api(self, cfg, b, **_):
        self.asked.append(json.loads(json.dumps(b)))
        if b["op"] == "searches":
            return {"searches": [dict(self.camry)]}
        if b["op"] == "script":
            return {"script": tt.SCRIPT}
        if b["op"] == "add":
            us = [x["u"] for x in b["items"]]
            return {"read": len(us), "matched": len(us), "added": len(us), "kept": us, "opens": []}
        return {"saved": True, "notDeals": []}

    def go_run(self):
        self.asked.clear()
        self.log.clear()
        for s in self.sites.values():
            s.asked.clear()
        ac.CONFIG.write_text(json.dumps({"key": "k", "base": "https://example.invalid", "traverse": self.mode}), encoding="utf-8")
        with contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(ac.run(), 0)
        self.out = out.getvalue()
        return next(b for b in self.asked if b["op"] == "run")["report"]

    def sent(self, name):
        i = list(self.sites).index(name)
        return sorted({n for b in self.asked if b["op"] == "add" for x in b["items"] if (n := int(x["u"].rstrip("/").split("-")[-1])) // 1000 == i})

    def page(self):  # replaced in setUp by Base with the browser's page
        raise NotImplementedError


def serve(self, path):
    return self.sites[self.page_of(path)].page(path)


class Whole(Run):
    def setUp(self):
        super().setUp()
        host = mock.MagicMock()
        host.page = lambda path: serve(self, path)
        type(self).site = host

    def test_every_page_of_a_list_reaches_vinverdict_in_one_line_of_the_report(self):
        rep = self.go_run()
        self.assertEqual((self.sites["autotrader"].asked, len(self.sent("autotrader"))), ([1, 2, 3], 67))
        self.assertEqual((self.sites["truecar"].asked, len(self.sent("truecar"))), ([1], 30))
        rows = [r for r in rep["pages"] if "autotrader" in r["where"]] if "pages" in rep else []
        self.assertLessEqual(len(rows), 1, rows)
        ends = {r["source"]: (r["state"], r["distinct"]) for r in self.log if r["kind"] == "job"}
        self.assertEqual(ends["autotrader"], ("complete", 67))
        self.assertEqual(ends["truecar"], ("partial", 30))
        # The next run: TrueCar's page 2, and only that.
        self.go_run()
        self.assertEqual((self.sites["truecar"].asked, len(self.sent("truecar"))), ([2], 30))

    def test_off_is_the_old_run(self):
        self.mode = "off"
        self.go_run()
        self.assertEqual((self.sites["autotrader"].asked, len(self.sent("autotrader")), self.log), ([1], 30, []))

    def test_watch_reads_the_old_way_and_says_how_much_of_it_that_was(self):
        self.mode = "watch"
        self.go_run()
        self.assertEqual((self.sites["autotrader"].asked, len(self.sent("autotrader"))), ([1], 30))
        end = next(r for r in self.log if r["kind"] == "job" and r["source"] == "autotrader")
        self.assertEqual((end["state"], end["stop"], end["distinct"], end["total"]["n"], end["pagesExpected"]), ("partial", "budget", 30, 67, 3))

    def test_refused_on_page_2_with_a_time_to_come_back(self):
        self.sites["autotrader"].fail[2] = (429, "slow down", {"Retry-After": "7200"})
        self.go_run()
        self.assertEqual((self.sites["autotrader"].asked, len(self.sent("autotrader"))), ([1, 2], 30))
        end = next(r for r in self.log if r["kind"] == "job" and r["source"] == "autotrader")
        self.assertEqual((end["state"], end["stop"], bool(end["nextRetry"])), ("partial", "http-429", True))
        self.go_run()
        self.assertEqual(len(self.sent("autotrader")), 67)

    def test_truecar_refusing_its_page_2_is_not_asked_again_this_run(self):
        self.go_run()
        self.sites["truecar"].fail[2] = (403, "no", {})
        self.go_run()
        self.assertEqual((self.sites["truecar"].asked, self.sent("truecar")), ([2], []))
        self.assertEqual(json.loads(ac.STATE.read_text(encoding="utf-8"))["truecar_most"], 1)

    def test_the_coverage_report_and_the_live_auditor_take_every_record_whole(self):
        got = []
        kept = ac.coverage.RunCoverage.log
        with mock.patch.object(ac, "PAGE_LOG", None), mock.patch.object(ac.coverage.RunCoverage, "log", lambda c, r: (got.append(r), kept(c, r))[1]):
            ac.cover_begin(time.time())
            ac.live_start(time.time())
            try:
                self.go_run()
                troubles = {k: v["detail"] for k, v in ac.LIVE.found.items()}
            finally:
                ac.cover_end()
                ac.live_end()
        self.assertGreater(len(got), 8)
        self.assertFalse([k for k in troubles if k[0] in ("count-mismatch", "out-of-order", "not-saved")], troubles)
        bad = {(r["kind"], r["source"], *b) for r in got if (b := ac.coverage.clean(r)[1])}
        self.assertEqual(bad, set())
        self.assertNotIn("Coverage report:", self.out)
        u = "https://www.autotrader.com/cars-for-sale/vehicle/712345678?x=1"
        self.assertEqual(ac.coverage.offer_id(ac.listing_key(u)), tv.offer_id(u))

    def open_these(self, *paths):
        """A run that opens these listing pages of made-up sites, by the name before the first "/": its requests to each."""
        asked = []
        real = self.page.goto

        def goto(url, **k):
            path = url.removeprefix("https://opens.example/")
            if path == url:
                return real(url, **k)
            asked.append(path)
            code = self.answers.get(path, 200)
            if code == "down":
                raise TimeoutError("timed out")
            real("about:blank")
            return mock.MagicMock(status=code)

        sent = lambda: [x["u"].removeprefix("https://opens.example/") for b in self.asked if b["op"] == "add" for x in b["items"] if "opens.example" in x["u"]]  # noqa: E731
        with mock.patch.object(self.page, "goto", goto), mock.patch.object(ac, "best_opens", lambda c, st, n: [(self.camry, "https://opens.example/" + p) for p in paths if "https://opens.example/" + p not in st["seen"].get("1", [])]), \
                mock.patch.object(ac, "listing_site", lambda u: u.removeprefix("https://opens.example/").split("/")[0]):
            self.go_run()
        return asked, sent()

    def test_a_listing_page_that_is_refused_isnt_sent_as_the_car_and_its_site_isnt_asked_again(self):
        # 2027-01-02: eBay answered 403 to twelve listing pages in a row, and each refusal page was sent as the car's.
        self.answers = {"ebay/1": 403, "ebay/2": 403, "ebay/3": 403}
        asked, sent = self.open_these("ebay/1", "ebay/2", "cars/1", "ebay/3")
        self.assertEqual((asked, sent), (["ebay/1", "cars/1"], ["cars/1"]))
        self.assertIn("Opened 1 of the 4 listings picked to open.", self.out)
        self.answers = {}  # the next run: what was refused or left is still in line
        self.assertEqual(self.open_these("ebay/1", "ebay/2", "cars/1", "ebay/3")[1], ["ebay/1", "ebay/2", "ebay/3"])

    def test_a_listing_page_that_didnt_load_is_tried_in_two_more_runs(self):
        self.answers = {"cars/1": "down", "cars/2": 503}
        for n in (2, 2, 2, 0):
            asked, sent = self.open_these("cars/1", "cars/2")
            self.assertEqual((len(asked), sent), (n, []))

    def test_a_reader_that_breaks_leaves_the_old_way(self):
        with mock.patch.object(tv.Reader, "_walk", side_effect=RuntimeError("x")):
            self.go_run()
        self.assertEqual(len(self.sent("autotrader")), 30)


del tt.Base, Run
if __name__ == "__main__":
    unittest.main()
