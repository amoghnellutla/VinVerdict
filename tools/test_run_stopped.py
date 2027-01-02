"""A search that never finished is told once, on the PC and the phone (the 7 AM run of 2026-12-31 failed in silence)."""
import io
import os
import sys
import tempfile
import time
import unittest
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path
from unittest import mock

os.environ["VV_COLLECTOR_HOME"] = tempfile.mkdtemp(prefix="vv-collector-test-")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import offline  # noqa: E402,F401  (no test reaches the internet)
import auto_collect as ac  # noqa: E402

CFG = {"key": "k", "phone": "topic", "base": "https://example.test"}


class RunStopped(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        home = Path(tmp.name)
        self.pc, self.phone, self.reached = [], [], True
        for name, value in {
            "HOME": home, "CONFIG": home / "c.json", "LOG": home / "last-run.log", "REPORT": home / "last-run.html", "RUNS": home / "runs",
            "LOCK": home / "lock", "RUN_MARK": home / "run-going.json", "STOPPED": home / "run-stopped.json",
            "READING": home / "reading", "WORKING": home / "working", "AUDIT": home / "audit.json",
            "notify": self.pc.append, "phone_send": lambda cfg, m: self.phone.append(m) or self.reached,
            "has_playwright": lambda: True, "running": lambda pid: pid == os.getpid(), "audit_due": lambda *a: False,
        }.items():
            p = mock.patch.object(ac, name, value)
            p.start()
            self.addCleanup(p.stop)
        ac.save(ac.CONFIG, CFG)

    def main(self, run, *argv):
        out, streams = io.StringIO(), (sys.stdout, sys.stderr)
        try:
            with mock.patch.object(ac, "run", run), mock.patch.object(sys, "argv", ["auto_collect.py", *argv]), redirect_stdout(out), redirect_stderr(out):
                return ac.main()
        finally:
            log = getattr(sys.stdout, "file", None)
            sys.stdout, sys.stderr = streams
            if log:
                log.close()

    def test_a_search_still_going_keeps_its_lock_past_three_hours(self):
        """It may open pages for three hours and then do its last checks: a second one must not start beside it, nor say it crashed."""
        now = time.time()
        for hours, pid, taken in ((3.5, os.getpid(), False), (5, os.getpid(), False), (13, os.getpid(), True), (0.1, 999_999, True)):
            ac.LOCK.write_text(str(pid))
            os.utime(ac.LOCK, (now - hours * 3600,) * 2)
            self.assertEqual(ac.take_lock(), taken, hours)
        ac.save(ac.RUN_MARK, {"at": now - 4 * 3600, "pid": os.getpid()})
        ac.run_stopped()
        self.assertTrue(ac.RUN_MARK.exists())
        self.assertFalse(ac.STOPPED.exists())

    def test_a_wrong_address_is_told_apart_from_a_slow_page(self):
        seen = []
        u = ac.cl_url({"model": "Camry", "minYear": 2013, "maxYear": 2020}, "nowhere")
        gone = ac.urllib.error.HTTPError(u, 404, "Not Found", {}, None)
        with mock.patch.object(ac.LIVE, "visit", lambda *a: seen.append(a[2])), mock.patch.object(ac.urllib.request, "urlopen", side_effect=gone), self.assertRaises(ac.urllib.error.HTTPError):
            ac.cl_read(u)
        self.assertEqual(seen, [404])

    def test_a_wide_page_must_say_how_far_it_reaches(self):
        u = ac.cl_url({"model": "Camry", "minYear": 2013, "maxYear": 2020}, "widewest")
        self.assertIn("postal=89501&search_distance=1000", u)
        for landed, there in (("https://www.craigslist.org/search/city/reno-nv?radius=1000&sort=date", True), ("https://www.craigslist.org/search/area/reno?sort=date", False)):
            r = mock.MagicMock()
            r.__enter__.return_value = r
            r.read.return_value = b'<ol class="cl-static-search-results"></ol>'
            r.geturl.return_value = landed
            with mock.patch.object(ac.urllib.request, "urlopen", return_value=r):
                self.assertEqual(ac.cl_read(u)[1], there)

    def test_the_area_pages_check_the_wide_ones(self):
        all_six = set(ac.pj.WIDE)
        self.assertEqual(ac.wide_reach({"wide": set("abcd"), "area": set("abe"), "pages": all_six})[1], 0)
        said, missed = ac.wide_reach({"wide": set("ab"), "area": set("abefg"), "pages": all_six})
        self.assertEqual(missed, 3)
        self.assertEqual(ac.wide_reach({"wide": set("ab"), "area": set("abefg"), "pages": all_six, "cut": True})[1], 0)
        self.assertIn("the area pages had 3 the wide ones didn't", said)
        self.assertEqual(ac.wide_reach({"wide": set(), "area": set("abef"), "pages": {"widewest"}})[1], 0)

    def test_a_car_on_four_pages_takes_one_place_in_the_report(self):
        nation = mock.MagicMock()
        nation.coverage.return_value = {"sources": []}
        page = lambda n: {"nation": "craigslist", "where": "w", "kept": [{"url": f"https://www.craigslist.org/view/d/car/{i}", "label": "c", "share": i / 1000 + n / 100_000} for i in range(400)]}  # noqa: E731
        rows = [page(n) for n in range(4)]
        with redirect_stdout(io.StringIO()):
            ac.nation_end(nation, {}, rows)
        got = [k["url"] for r in rows for k in r["kept"]]
        self.assertEqual((len(got), len(set(got))), (min(400, ac.RUN_FITS_READ),) * 2)

    def test_a_long_report_keeps_what_went_wrong(self):
        cl = [{"url": f"https://a{n}.craigslist.org/search"} for n in range(400)]
        web = [{"url": f"https://www.autotrader.com/{n}"} for n in range(60)]
        bad = {"url": "https://z.craigslist.org/search", "error": "HTTP 403"}
        got = ac.rows_to_send([*cl, *web, bad])
        self.assertEqual(len(got), ac.ROWS_SENT)
        self.assertTrue(all(w in got for w in web) and got[-1] is bad)
        self.assertEqual(ac.rows_to_send(cl[:5]), cl[:5])

    def tell(self, now=None):
        with redirect_stdout(io.StringIO()):
            return ac.tell_stopped(CFG, now)

    def test_a_finished_search_says_nothing(self):
        self.assertEqual(self.main(lambda view: 0), 0)
        self.assertEqual((self.pc, self.phone), ([], []))
        self.assertFalse(ac.RUN_MARK.exists() or ac.STOPPED.exists())

    def test_a_crash_is_told_once_and_its_reason_is_in_the_kept_log(self):
        def crash(view):
            raise ValueError("secret words")
        self.assertEqual(self.main(crash), 1)
        self.assertEqual((len(self.pc), len(self.phone)), (1, 1))
        self.assertIn("it crashed (ValueError)", self.phone[0]["message"])
        self.assertNotIn("secret words", self.phone[0]["message"])
        kept = "".join(f.read_text(encoding="utf-8") for f in ac.RUNS.glob("*.log"))
        self.assertIn("ValueError: secret words", kept)
        self.assertFalse(self.tell())
        self.assertFalse(ac.LOCK.exists())

    def test_a_search_that_got_no_searches_is_told(self):
        self.assertEqual(self.main(lambda view: 1), 1)
        self.assertIn("couldn't get your searches", self.phone[0]["message"])

    def test_a_python_that_cannot_search_is_told(self):
        with mock.patch.object(ac, "has_playwright", lambda: False), mock.patch.object(ac, "own_python", lambda: None):
            self.assertEqual(self.main(lambda view: 0, "--ask"), 1)
        self.assertIn("can't open pages", self.phone[0]["message"])

    def test_a_killed_search_is_told_by_the_next_one(self):
        ac.save(ac.RUN_MARK, {"at": time.time() - 3600, "pid": 1})
        self.assertEqual(self.main(lambda view: 0), 0)
        self.assertEqual(len(self.phone), 1)
        self.assertIn("the PC was turned off or restarted", self.phone[0]["message"])

    def test_a_killed_search_is_told_by_the_delivery(self):
        ac.save(ac.RUN_MARK, {"at": time.time() - 3600, "pid": 1})
        with mock.patch.object(ac, "api", lambda *a, **k: {}), mock.patch.object(ac, "flush_body", lambda: {}), mock.patch.object(ac, "flush_digest", lambda cfg: None), redirect_stdout(io.StringIO()):
            ac.flush()
        self.assertEqual(len(self.phone), 1)

    def test_a_search_still_going_is_left_alone(self):
        ac.save(ac.RUN_MARK, {"at": time.time() - 3600, "pid": os.getpid()})
        ac.run_stopped()
        self.assertFalse(self.tell())
        self.assertTrue(ac.RUN_MARK.exists())

    def test_one_stopped_by_hand_says_nothing(self):
        def by_hand(view):
            raise KeyboardInterrupt
        with self.assertRaises(KeyboardInterrupt):
            self.main(by_hand)
        ac.run_stopped()
        self.assertFalse(self.tell())

    def test_a_phone_out_of_reach_is_tried_again_and_the_pc_is_told_once(self):
        self.reached = False
        self.main(lambda view: 1)
        self.assertTrue(self.tell())
        self.reached = True
        self.assertTrue(self.tell())
        self.assertFalse(self.tell())
        self.assertEqual((len(self.pc), len(self.phone)), (1, 3))

    def test_one_from_days_ago_is_not_news(self):
        ac.save(ac.STOPPED, {"at": time.time() - 25 * 3600, "why": None})
        self.assertFalse(self.tell())
        self.assertEqual((self.pc, self.phone), ([], []))


if __name__ == "__main__":
    unittest.main()
