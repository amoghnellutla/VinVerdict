"""
A well-priced car that lacks only its VIN (Dec 26, 2026): the page the collector re-opens is sent to VinVerdict, never
one the browser was led to instead, and a site that answers with a bot check isn't opened again in the run.
Offline: the browser is a stand-in.

Run: .venv\\Scripts\\python -I tools/test_vin_pages.py
"""
import io
import os
import sys
import tempfile
import time
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

os.environ["VV_COLLECTOR_HOME"] = tempfile.mkdtemp(prefix="vv-collector-test-")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import offline  # noqa: E402,F401  (no test reaches the internet)
import auto_collect as ac  # noqa: E402

A, B = "https://www.cargurus.com/Cars/listing/1", "https://www.cargurus.com/Cars/listing/2"
WORDS = "2016 Toyota Camry Hybrid XLE\nVIN: 4T1BD1FK0GU100000"


class Page:
    def __init__(self, final=None):
        self.final, self.url, self.opened = final, "", []

    def goto(self, u, **_):
        self.opened.append(u)
        self.url = self.final or u

    def evaluate(self, js):
        return {"title": "", "h1": "", "main": WORDS, "n": len(WORDS), "final": self.url} if js == ac.READ_LISTING else WORDS


class Win:
    def __init__(self, page):
        self.page = page

    def alive(self):
        return self.page

    def fit(self, force=False):
        pass

    def wait(self, ms):
        pass


class Status:
    def say(self, *a):
        pass


def run(items, page, wall=False):
    sent = []
    with patch.object(ac, "pause", lambda *a: None), patch.object(ac, "bot_wall", lambda p: wall), redirect_stdout(io.StringIO()):
        out = ac.recheck_listings(Win(page), Status(), items, set(), send=lambda sid, item: sent.append((sid, item)))
    return out, sent


class VinPages(unittest.TestCase):
    def test_the_page_is_sent_for_its_search(self):
        out, sent = run([{"url": A, "search": 7, "read": "page"}], Page())
        self.assertEqual([(sid, {k: v for k, v in it.items() if k != "read_at"}) for sid, it in sent], [(7, {"u": A, "t": WORDS, "p": 1})])
        self.assertLess(abs(time.time() - sent[0][1]["read_at"]), 5)
        self.assertEqual(len(out), 1)

    def test_another_page_instead_is_not_sent(self):
        self.assertEqual(run([{"url": A, "search": 7, "read": "page"}], Page("https://www.cargurus.com/Cars/new/search"))[1], [])

    def test_a_plain_check_sends_nothing(self):
        self.assertEqual(run([{"url": A}], Page())[1], [])

    def test_a_bot_check_stops_that_site_for_the_run(self):
        page = Page()
        out, sent = run([{"url": A, "search": 7, "read": "page"}, {"url": B, "search": 7, "read": "page"}], page, wall=True)
        self.assertEqual((page.opened, sent, out[0]["error"]), ([A], [], "a bot check"))



class Ages(unittest.TestCase):
    """The server gets how long ago a page was read, never this PC's clock."""

    def test_a_reading_is_sent_with_its_age(self):
        got = ac.with_ages({"op": "add", "items": [{"u": A, "t": "x", "read_at": 1000.0}, {"u": B, "t": "y"}, "z"]}, now=1090.4)
        self.assertEqual(got["items"], [{"u": A, "t": "x", "age": 90}, {"u": B, "t": "y"}, "z"])

    def test_a_clock_set_back_meanwhile_is_no_negative_age(self):
        self.assertEqual(ac.with_ages({"items": [{"read_at": 1000}]}, now=400)["items"], [{"age": 0}])

    def test_other_requests_are_unchanged(self):
        self.assertEqual(ac.with_ages({"op": "searches"}), {"op": "searches"})


if __name__ == "__main__":
    unittest.main()
