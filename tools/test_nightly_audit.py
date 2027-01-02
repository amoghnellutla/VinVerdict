"""
The night check on the PC (nightly_audit.py): once a day, going on where it stopped, a pause that outlives the request, the
run and a damaged file, pages opened again kept for the next night, and nothing at all without the nationwide search.
Offline: VinVerdict and the pages are stand-ins, and the files are in a temporary folder.

Run: .venv\\Scripts\\python -I tools/test_nightly_audit.py
"""
import contextlib
import io
import json
import os
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

os.environ["VV_COLLECTOR_HOME"] = tempfile.mkdtemp(prefix="vv-collector-test-")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import offline  # noqa: E402,F401  (no test reaches the internet)
import auto_collect as ac  # noqa: E402
import nightly_audit as na  # noqa: E402

CFG = {"key": "vvc_secret", "base": "http://localhost"}
NOW = 1_800_000_000.0
PAUSE = {"id": "a" * 16, "at": "2027-01-15T07:00:00Z", "release": "r1", "trips": [{"id": "b" * 16, "trigger": "false-best", "text": "2016 Toyota Corolla: a title problem is on record", "live": True}]}
AUDIT = {"rev": 1, "day": "2027-01-15", "counts": {"tallies": {"pick": {"planned": 3, "checked": 2, "unaudited": 1, "wrong": 0}}}}
DONE = {"done": True, "audit": AUDIT, "memo": {"picks": []}, "days": {}, "quarantine": [], "guard": None, "settled": [], "open": [{"url": "https://dealer1.example/1", "expect": {"year": 2016}}, {"url": "https://www.cargurus.com/2"}, {"url": "http://plain.example/3"}, {"url": "https://dealer4.example/4"}]}
MORE = {"more": True, "step": {"day": "2027-01-15", "plan": [{}], "next": 1}, "guard": None, "settled": []}


class Base(unittest.TestCase):
    def setUp(self):
        self.night = na.Night(Path(tempfile.mkdtemp(prefix="vv-night-")), ac.save)
        self.asked: list[dict] = []

    def go(self, answers, now=NOW):
        left = list(answers)

        def ask(body):
            self.asked.append(json.loads(json.dumps(body)))
            got = left.pop(0) if left else {"error": "no more"}
            if isinstance(got, Exception):
                raise got
            return got
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            said = self.night.run(ask, now)
        self.out = out.getvalue()
        return said


class OnceADay(Base):
    def test_one_night_a_day(self):
        self.assertTrue(self.go([DONE]))
        self.assertIn("3 looked at, 2 checked, 1 unaudited, 0 wrong", self.out)
        self.assertFalse(self.go([DONE], NOW + 6 * 3600))
        self.assertEqual(len(self.asked), 1)
        self.assertTrue(self.go([DONE], NOW + 24 * 3600))
        self.assertEqual(self.asked[1]["memo"], {"picks": []})

    def test_goes_on_where_it_stopped_even_in_another_run(self):
        self.go([MORE, {"error": "Too many requests."}])
        self.assertIn("not finished", self.out)
        self.assertTrue(self.go([DONE], NOW + 3600))
        self.assertEqual(self.asked[2]["step"], MORE["step"])

    def test_at_most_eight_requests_and_an_old_half_night_starts_over(self):
        self.assertFalse(self.go([MORE] * 20))
        self.assertEqual(len(self.asked), na.ASKS)
        self.go([DONE], NOW + 40 * 3600)
        self.assertNotIn("step", self.asked[-1])

    def test_failures_leave_it_due_and_never_say_checked(self):
        for bad in ({"error": "HTTP 500"}, OSError("down"), None, [], {"done": True}, {"more": True, "guard": None}):
            self.assertFalse(self.go([bad]))
            self.assertNotIn("0 wrong", self.out)
            self.assertTrue(self.night.due(NOW + 1))

    def test_without_the_nationwide_search_nothing_is_written(self):
        self.assertFalse(self.go([{"off": True}]))
        self.assertFalse(self.go([{"error": "Unknown request."}]))
        self.assertEqual(self.out, "")
        self.assertEqual([self.night.carry(), self.night.for_report(), self.night.wanted(set(), lambda u: True, str)], [{}, {}, []])
        self.night.keep_pages([{"url": "https://x.example"}], str, NOW)
        self.assertFalse(self.night.file.exists() or self.night.guard_file.exists())


class ThePause(Base):
    def test_kept_before_the_night_is_over_and_sent_with_everything(self):
        self.assertTrue(self.go([{**MORE, "guard": PAUSE, "settled": ["c" * 16]}, {"error": "HTTP 500"}]))
        self.assertIn("PAUSED: 2016 Toyota Corolla", self.out)
        again = na.Night(self.night.file.parent, ac.save)
        self.assertEqual(again.carry(), {"guard": PAUSE})
        self.go([DONE])
        self.assertEqual((self.asked[-1]["guard"], self.asked[-1]["settled"]), (PAUSE, ["c" * 16]))

    def test_the_pause_that_ended_is_named_until_another_starts(self):
        self.go([{**DONE, "guard": PAUSE}])
        self.go([DONE], NOW + 24 * 3600)
        self.assertEqual(self.night.carry(), {"guard": None, "lifted": PAUSE["id"]})
        self.go([DONE], NOW + 48 * 3600)
        self.assertEqual(self.night.carry()["lifted"], PAUSE["id"])
        self.go([{**DONE, "guard": PAUSE}], NOW + 72 * 3600)
        self.assertEqual(self.night.carry(), {"guard": PAUSE})

    def test_readers_not_to_be_trusted_go_with_every_request_until_a_night_clears_them(self):
        q = [{"source": "cars.com", "field": "history", "since": "2027-01-14T07:00:00Z", "why": "x"}]
        self.go([{**DONE, "quarantine": q}])
        self.assertEqual(self.night.carry(), {"guard": None, "quarantine": q})
        self.go([MORE, {"error": "HTTP 500"}], NOW + 24 * 3600)
        self.assertEqual(self.night.carry()["quarantine"], q)
        self.go([DONE], NOW + 25 * 3600)
        self.assertEqual(self.night.carry(), {"guard": None})

    def test_a_damaged_or_lost_file_is_never_no_pause(self):
        self.go([DONE])
        self.night.guard_file.write_text("{broken", encoding="utf-8")
        self.assertEqual(self.night.carry(), {"guard": na.UNREADABLE})
        self.assertEqual(self.night.for_report()["guard"], na.UNREADABLE)
        self.night.guard_file.unlink()
        self.assertEqual(self.night.carry(), {"guard": na.UNREADABLE})
        # The next night's answer replaces it, and says which one ended.
        self.go([DONE], NOW + 24 * 3600)
        self.assertEqual(self.night.carry(), {"guard": None, "lifted": na.NO_ID})


class Pages(Base):
    def test_a_few_a_run_never_on_a_site_that_refused(self):
        self.go([DONE])
        ok = lambda u: "cargurus" not in u  # noqa: E731
        self.assertEqual([x["url"] for x in self.night.wanted(set(), ok, str)], ["https://dealer1.example/1", "https://dealer4.example/4"])
        self.assertEqual([x["url"] for x in self.night.wanted({"https://dealer1.example/1"}, ok, str, 1)], ["https://dealer4.example/4"])

    def test_what_a_page_showed_waits_for_the_next_night(self):
        self.go([DONE])
        self.night.keep_pages([{"url": "https://dealer1.example/1", "status": 200, "main": "x"}, {"url": "https://dealer4.example/4", "error": "a bot check"}], str, NOW + 3600)
        self.assertEqual([x["url"] for x in self.night.wanted(set(), lambda u: True, str)], ["https://www.cargurus.com/2"])
        self.go([DONE], NOW + 24 * 3600)
        self.assertEqual([(p["url"], p["at"]) for p in self.asked[-1]["pages"]], [("https://dealer1.example/1", na.iso(NOW + 3600))])
        # Two days on it says nothing about now.
        self.night.keep_pages([{"url": "https://other.example/9"}], str, NOW + 60 * 3600)
        self.assertEqual([p["url"] for p in self.night._memory()["pages"]], ["https://other.example/9"])


class InTheCollector(unittest.TestCase):
    """The hooks in auto_collect.py: every request, the run report, the pages opened again and the one call."""

    def setUp(self):
        self.night = na.Night(Path(tempfile.mkdtemp(prefix="vv-night-")), ac.save)
        self.sent: list[dict] = []
        self.answers: dict = {}
        for p in (patch.object(ac, "NIGHT", self.night), patch.object(ac.urllib.request, "urlopen", self.open)):
            p.start()
            self.addCleanup(p.stop)

    def open(self, req, timeout=0):
        body = json.loads(req.data)
        self.sent.append(body)
        return io.BytesIO(json.dumps(self.answers.get(body["op"], {})).encode())

    def quiet(self, f, *a, **k):
        with contextlib.redirect_stdout(io.StringIO()):
            return f(*a, **k)

    def test_before_the_first_night_every_request_is_as_it_was(self):
        ac.api(CFG, {"op": "searches"})
        self.assertEqual(self.sent, [{"key": "vvc_secret", "op": "searches"}])

    def test_the_night_its_report_and_the_pause_after_it(self):
        self.answers = {"audit": {**DONE, "guard": PAUSE}, "run": {"notDeals": [], "deals": []}}
        state = {"profile": {"states": {"NJ": NOW}, "sources": {"craigslist": {"lastSuccess": NOW}}}}
        self.quiet(ac.night_check, CFG, state, set(), CFG["base"], "2027-01-15T07:00:00Z")
        ask, run = self.sent
        self.assertEqual((ask["op"], ask["states"], ask["sources"][0]["id"], ask["deep"]), ("audit", {"NJ": ac.pj.iso(NOW)}, "craigslist", []))
        self.assertEqual((run["op"], run["report"]["kind"], run["report"]["guard"], run["report"]["audit"], run["guard"]), ("run", "work", PAUSE, AUDIT, PAUSE))
        # The same day: nothing more is asked, and every request says it's paused.
        self.quiet(ac.night_check, CFG, state, set(), CFG["base"], "x")
        self.assertEqual(len(self.sent), 2)
        ac.api(CFG, {"op": "flush"})
        self.assertEqual(self.sent[-1]["guard"], PAUSE)

    def test_its_pages_stay_inside_the_runs_number_and_are_kept(self):
        self.answers = {"audit": DONE, "listed_plan": {"items": [{"url": f"https://car{k}.example/{k}"} for k in range(9)]}, "listed": {"entries": []}}
        self.night.run(lambda body: DONE, time.time())
        got = self.quiet(ac.recheck_plan, CFG, {}, {ac.listing_site("https://www.cargurus.com/2")}, 6)
        self.assertEqual(len(got), 6)
        self.assertEqual([x["url"] for x in got[-2:]], ["https://dealer1.example/1", "https://dealer4.example/4"])
        self.quiet(ac.send_checks, CFG, {}, [{"url": "https://dealer1.example/1", "status": 200}])
        self.assertEqual(self.night._memory()["pages"][0]["url"], "https://dealer1.example/1")

    def test_a_site_that_does_not_answer_never_stops_the_run(self):
        with patch.object(ac, "api", side_effect=OSError("down")):
            self.quiet(ac.night_check, CFG, {}, set(), CFG["base"], "x")


if __name__ == "__main__":
    unittest.main()
