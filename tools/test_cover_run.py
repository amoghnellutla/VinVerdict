"""
The collector keeps a coverage report of each search (tools/coverage.py through auto_collect.py): from every answer VinVerdict
gives, for a finished, crashed or unanswered run, and never for anything else. Offline: no browser, no network.

Run: .venv\\Scripts\\python -I tools/test_cover_run.py
"""
import io
import json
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

CFG = {"key": "vvc_secret", "base": "https://example.test"}
CAMRY = {"id": 14, "make": "Toyota", "model": "Camry", "name": "Camry"}


class CoverRun(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.home = home = Path(tmp.name)
        self.asked, self.answers = [], {"searches": {"nationwide": "off", "searches": [CAMRY]}, "add": {"ends": ["new"], "added": 1, "kept": ["https://www.cars.com/v/1"]}, "run": {"saved": True, "fitEnds": ["compared"], "onBoard": []}}
        for name, value in {
            "HOME": home, "CONFIG": home / "c.json", "LOG": home / "last-run.log", "REPORT": home / "last-run.html", "RUNS": home / "runs", "STATE": home / "state.json", "LOCK": home / "lock",
            "RUN_MARK": home / "run-going.json", "STOPPED": home / "run-stopped.json", "READING": home / "reading", "WORKING": home / "working", "AUDIT": home / "audit.json", "WORK_LOG": home / "work.log",
            "notify": lambda *a: None, "phone_send": lambda *a: True, "has_playwright": lambda: True, "audit_due": lambda *a: False, "collector_version": lambda: "81221d8", "_api": self.ask, "COVER": None,
        }.items():
            p = mock.patch.object(ac, name, value)
            p.start()
            self.addCleanup(p.stop)
        ac.save(ac.CONFIG, CFG)

    def ask(self, cfg, payload, timeout):
        self.asked.append(payload)
        got = self.answers.get(payload["op"], {})
        if isinstance(got, Exception):
            raise got
        return got

    def main(self, run, *argv):
        out, streams = io.StringIO(), (sys.stdout, sys.stderr)
        try:
            with mock.patch.object(ac, "run", run), mock.patch.object(ac, "run_work", lambda: run("work")), mock.patch.object(sys, "argv", ["auto_collect.py", *argv]), redirect_stdout(out), redirect_stderr(out):
                return ac.main()
        finally:
            log = getattr(sys.stdout, "file", None)
            sys.stdout, sys.stderr = streams
            if log:
                log.close()

    def report(self):
        files = list((self.home / "runs").glob("coverage-*.json"))
        return json.loads(files[-1].read_text(encoding="utf-8")) if files else None

    def a_search(self, view):
        ac.reach(CFG)
        ac.api(CFG, {"op": "add", "search": 14, "items": [{"u": "https://www.cars.com/v/1", "t": "x"}]})
        row = {"search": "Camry", "searchId": 14, "where": "Web truecar", "url": None, "read": 1, "fit": 1, "new": 1, "kept": [{"url": "https://www.cars.com/v/1", "label": "x"}]}
        ac.send_run(CFG, [row], {}, CFG["base"], "2027-01-01T00:00:00Z", [], {})
        return 0

    def test_a_page_record_goes_to_the_report_and_the_live_auditor(self):
        told = mock.MagicMock()
        ac.cover_begin(time.time())
        with mock.patch.object(ac, "LIVE", told):
            ac.cover_log({"kind": "offers", "lane": "camry", "stage": "opened", "n": 2, "reasons": {}})
        self.assertEqual((told.record.call_count, ac.COVER.records[-1]["n"]), (1, 2))
        ac.cover_end()

    def test_a_whole_run_with_the_nationwide_search_after_his_own(self):
        import test_profile_jobs as tp
        w = tp.WholeRun("go")
        w.setUp()
        self.addCleanup(w.doCleanups)
        ac.cover_begin(time.time())
        real = w.api

        def api(cfg, b, **k):
            got = real(cfg, b, **k)
            ac.COVER.answered(b, got)
            return got

        with mock.patch.object(ac, "api", api):
            w.go()
        ac.cover_end()
        r = self.report()
        low, rest = (next(x for x in r["lanes"] if x["lane"] == k) for k in ("budget", "nationwide"))
        self.assertEqual((r["nationwide"], r["nation"]["worker"], r["nation"]["reach"], low["state"], rest["state"]), ("on", "finished", "partial", "partial", "partial"))  # its pages now leave records: they say how far each search got
        self.assertEqual(low["planned"]["planned"] + rest["planned"]["planned"], 60)
        self.assertTrue(low["offers"]["submitted"] and rest["offers"]["submitted"])
        cl = next(x for x in r["nation"]["waits"] if x["id"] == "craigslist")["regions"]
        self.assertEqual(len(cl["last"]), cl["total"])
        sent = w.of("run")[-1]["report"]["lanes"]["lanes"]
        self.assertEqual([x["lane"] for x in sent if x["lane"] in ("camry", "budget", "nationwide", "market")], ["camry", "budget", "nationwide", "market"])

    def test_a_search_leaves_its_report_and_tells_vinverdict_what_each_search_covered(self):
        self.assertEqual(self.main(self.a_search), 0)
        r = self.report()
        camry = next(x for x in r["lanes"] if x["lane"] == "camry")
        self.assertEqual((r["finished"], r["version"], r["nationwide"], camry["offers"]["new"], camry["comparison"]["compared"]), (True, "81221d8", "off", 1, 1))
        sent = next(p for p in self.asked if p["op"] == "run")["report"]["lanes"]
        self.assertEqual((sent["slot"], sent["nationwide"], sent["lanes"][0]["fit"]), (r["slot"], "off", 1))
        for p in (self.home / "runs").glob("coverage-*"):
            self.assertNotIn("vvc_", p.read_text(encoding="utf-8"))
        self.assertIsNone(ac.COVER)
        log = next(self.home.glob("runs/????-??-??_????.log")).read_text(encoding="utf-8")
        self.assertIn("Coverage report: coverage-", log)

    def test_a_crash_and_no_internet_still_leave_one_that_says_why(self):
        def crash(view):
            ac.reach(CFG)
            raise ValueError("secret words")
        self.assertEqual(self.main(crash), 1)
        self.assertEqual(self.report()["finished"], False)
        self.assertEqual(next(d for d in self.report()["defects"] if d["cause"] == "run-stopped")["actual"], "it crashed (ValueError)")

    def test_vinverdict_not_answering_is_a_failed_save_and_still_raises(self):
        self.answers["add"] = TimeoutError("timed out")

        def run(view):
            ac.reach(CFG)
            with self.assertRaises(OSError):
                ac.api(CFG, {"op": "add", "search": 14, "items": [{"u": "https://www.cars.com/v/1"}]})
            return 0
        self.main(run)
        self.assertEqual(next(x for x in self.report()["lanes"] if x["lane"] == "camry")["offers"]["reasons"], {"failed": {"not-saved": 1}})

    def test_the_deep_checks_between_searches_leave_none(self):
        self.main(self.a_search, "--work")
        self.assertIsNone(self.report())

    def test_cover_log_outside_a_search_does_nothing(self):
        ac.cover_log({"kind": "page"})

    def test_a_report_that_cannot_start_never_stops_the_search(self):
        with mock.patch.object(ac.coverage, "RunCoverage", side_effect=OSError("disk full")):
            self.assertEqual(self.main(self.a_search), 0)
        self.assertNotIn("lanes", next(p for p in self.asked if p["op"] == "run")["report"])


if __name__ == "__main__":
    unittest.main()
