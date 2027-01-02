"""
Nothing waiting on the PC reaches the phone unless VinVerdict backs it at that moment (Dec 25: "Worth a look: 2014
Accord Hybrid Touring ... clean title (seller says)" was sent hours after the rules had stopped allowing the car).
Offline: the network is refused, the phone is a list, and the state lives in a temporary folder.

Run: .venv\\Scripts\\python -I tools/test_digest_check.py
"""
import io
import json
import os
import sys
import tempfile
import time
import unittest
from contextlib import redirect_stdout
from pathlib import Path

os.environ["VV_COLLECTOR_HOME"] = tempfile.mkdtemp(prefix="vv-collector-test-")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import offline  # noqa: E402,F401  (no test reaches the internet)
import auto_collect as ac  # noqa: E402

NOON = time.mktime((2026, 12, 25, 12, 0, 0, 0, 0, -1))
DAY = "2026-12-25"
CFG = {"phone": "vv-test", "key": "x", "base": "https://vinverdict.example"}
A, B = "https://example.com/a", "https://example.com/b"
OLD_LINE = "Worth a look: 2014 Accord Hybrid Touring, $9,999, 120k mi, clean title (seller says)"


def item(url=A, line=OLD_LINE, hours=4.0):
    return {"line": line, "url": url, "at": NOON - hours * 3600}


def ans(url=A, state="backed", reason="Still recommended", line="Good deal: 2014 Accord Hybrid Touring, $9,900, 120k mi", price=9900):
    return {"url": url, "state": state, "reason": reason, "line": line if state == "backed" else None, "price": price}


class Base(unittest.TestCase):
    def setUp(self):
        self.calls, self.sent, self.steps = [], [], []
        self.answer = {"digest": [ans()]}
        self.ntfy_up = True
        self.real = (ac.api, ac.phone_send, ac.notify, ac.urllib.request.urlopen)

        def api(cfg, payload, timeout=60):
            self.calls.append(payload)
            self.steps.append(payload["op"])
            got = self.answer(payload) if callable(self.answer) else self.answer
            if isinstance(got, Exception):
                raise got
            return got

        def phone(cfg, msg):
            self.steps.append("phone")
            self.sent.append(msg)
            return self.ntfy_up

        def refused(*a, **k):
            raise AssertionError("a test reached for the network")

        ac.api, ac.phone_send, ac.notify, ac.urllib.request.urlopen = api, phone, refused, refused

    def tearDown(self):
        ac.api, ac.phone_send, ac.notify, ac.urllib.request.urlopen = self.real

    def send(self, state, at=NOON + 60):
        return ac.digest_send(CFG, state, CFG["base"], now=at)

    def nothing_sent(self, state, day_done=False):
        self.assertEqual(self.sent, [])
        self.assertEqual(state.get("digest_day") == DAY, day_done)


class DigestSend(Base):
    def test_backed_goes_with_the_servers_words(self):
        state = {"digest": [item()]}
        said = self.send(state)
        self.assertEqual(self.steps, ["digest", "phone"])  # asked first, then sent
        self.assertEqual(self.calls[0]["items"], [{"url": A, "price": 9999, "kind": "recommend"}])
        self.assertEqual(self.sent[0]["message"], "Good deal: 2014 Accord Hybrid Touring, $9,900, 120k mi")
        self.assertNotIn("seller says", json.dumps(self.sent))
        self.assertNotIn("delay", self.sent[0])  # never handed to ntfy ahead of time
        self.assertEqual((state["digest"], state["digest_day"]), ([], DAY))
        self.assertTrue(said.startswith("digest of 1 car sent"))

    def test_not_backed_price_up_and_taken_down_are_dropped_with_why(self):
        for why in ("Not recommended now: accident history unavailable", "The price went up since this note: $9,999 then, $10,900 now", "Its listing was taken down"):
            with self.subTest(why):
                self.answer = {"digest": [ans(state="dropped", reason=why)]}
                state = {"digest": [item()]}
                said = self.send(state)
                self.nothing_sent(state, day_done=True)  # checked, and none is left to tell him about
                self.assertEqual(state["digest"], [])
                self.assertIn(why, said)
                self.assertIn(A, said)

    def test_only_the_backed_ones_go(self):
        self.answer = {"digest": [ans(state="dropped", reason="Its listing was taken down"), ans(url=B, line="To check: 2015 Camry Hybrid LE, $9,000, fees not stated")]}
        state = {"digest": [item(), item(B, "To check: 2015 Camry Hybrid LE, $9,000, 90k mi, no VIN")]}
        self.send(state)
        self.assertEqual([x["kind"] for x in self.calls[0]["items"]], ["recommend", "check"])
        self.assertEqual(self.sent[0]["message"], "To check: 2015 Camry Hybrid LE, $9,000, fees not stated")
        self.assertIn("1 to look at", self.sent[0]["title"])
        self.assertEqual(state["digest"], [])

    def test_server_down_old_or_broken_sends_nothing_and_keeps_the_cars(self):
        cases = {
            "no internet": OSError("getaddrinfo failed"),
            "timed out": TimeoutError("timed out"),
            "not JSON": ValueError("Expecting value"),
            "error 503": {"error": "HTTP 503"},
            "older version": {"error": "Unknown request."},
            "a list": [1],
            "no digest": {"ok": True},
            "digest not a list": {"digest": {"url": A}},
            "empty": {"digest": []},
            "junk rows": {"digest": [None, 3, {"url": 5}, {"url": "https://other.example/x", "state": "backed", "line": "Great deal"}]},
        }
        for name, answer in cases.items():
            with self.subTest(name):
                self.answer = answer
                state = {"digest": [item()]}
                said = self.send(state)
                self.nothing_sent(state)
                self.assertEqual(len(state["digest"]), 1)
                self.assertTrue(said.startswith("digest not sent"), said)
                if name == "older version":
                    self.assertIn("older version", said)

    def test_a_backed_answer_that_makes_no_sense_isnt_one(self):
        for rows in ([{**ans(), "line": None}], [{**ans(), "line": "  "}], [{**ans(), "state": True}], [ans(), ans(state="dropped")], [ans(state="unconfirmed", reason="NHTSA hasn't answered")]):
            with self.subTest(rows):
                self.answer = {"digest": rows}
                state = {"digest": [item()]}
                self.assertIn("could be confirmed", self.send(state))
                self.nothing_sent(state)
                self.assertEqual(len(state["digest"]), 1)

    def test_a_car_not_confirmed_within_24_hours_is_dropped(self):
        self.answer = OSError("down")
        state = {"digest": [item(hours=25), item(B, hours=3)]}
        said = self.send(state)
        self.assertEqual([p["url"] for p in state["digest"]], [B])
        self.assertIn("not confirmed within 24 hours", said)
        self.nothing_sent(state)

    def test_an_old_car_confirmed_now_still_goes(self):
        state = {"digest": [item(hours=25)]}
        self.send(state)
        self.assertEqual(len(self.sent), 1)

    def test_a_line_without_a_price_cant_be_checked(self):
        state = {"digest": [item(line="Good deal: 2014 Accord Hybrid")]}
        self.send(state)
        self.assertEqual(self.steps, [])
        self.nothing_sent(state)

    def test_before_noon_nothing_is_asked_sent_or_marked(self):
        state = {"digest": [item()]}
        self.assertIsNone(self.send(state, at=NOON - 4.2 * 3600))
        self.assertEqual(self.steps, [])
        self.nothing_sent(state)

    def test_down_at_noon_then_sent_by_the_next_run_once(self):
        self.answer = OSError("down")
        state = {"digest": [item()]}
        self.send(state)
        self.answer = {"digest": [ans()]}
        self.send(state, at=NOON + 2 * 3600)
        self.send(state, at=NOON + 8 * 3600)
        self.assertEqual(len(self.sent), 1)

    def test_ntfy_down_keeps_the_car_and_checks_it_again(self):
        self.ntfy_up = False
        state = {"digest": [item()]}
        self.assertIn("ntfy unreachable", self.send(state))
        self.assertNotEqual(state.get("digest_day"), DAY)
        self.assertEqual(len(state["digest"]), 1)
        self.ntfy_up = True
        self.answer = {"digest": [ans(state="dropped", reason="Taken down")]}
        self.send(state, at=NOON + 7200)
        self.assertEqual(len(self.sent), 1)  # only the failed try

    def test_found_after_noon_waits_for_tomorrow(self):
        state = {"digest": [item(hours=-1)]}
        self.assertIn("nothing waiting", self.send(state, at=NOON + 2 * 3600))
        self.assertEqual((len(state["digest"]), self.steps), (1, []))


class Flush(Base):
    def setUp(self):
        super().setUp()
        ac.save(ac.CONFIG, CFG)
        ac.save(ac.STATE, {"digest": [item()], "seen": {"1": ["x"]}})
        self.answer = lambda p: {"sent": 0} if p["op"] == "flush" else {"digest": [ans()]}

    def flush_digest(self, at=NOON + 5):
        return ac.flush_digest(CFG, now=at, wait=0)

    def test_noon_task_checks_sends_and_keeps_the_rest_of_the_state(self):
        self.assertIn("digest of 1 car sent", self.flush_digest())
        self.assertEqual(self.steps, ["digest", "phone"])
        kept = ac.load(ac.STATE, None)
        self.assertEqual((kept["digest"], kept["digest_day"], kept["seen"]), ([], DAY, {"1": ["x"]}))
        self.assertFalse(ac.LOCK.exists() or ac.READING.exists())
        self.assertIn("digest of 1 car sent", ac.DIGEST_LOG.read_text(encoding="utf-8"))
        self.flush_digest(NOON + 3600)
        self.assertEqual(len(self.sent), 1)

    def test_7_am_sends_no_digest(self):
        self.assertIsNone(self.flush_digest(NOON - 5 * 3600))
        self.assertEqual(self.steps, [])

    def test_a_run_going_keeps_the_digest_to_itself(self):
        self.assertTrue(ac.take_lock())
        try:
            self.assertIn("a search run is going", self.flush_digest())
        finally:
            ac.drop_lock()
        self.assertEqual(self.steps, [])

    def test_an_unreadable_state_is_never_overwritten(self):
        ac.STATE.write_text("{broken", encoding="utf-8")
        self.assertIsNone(self.flush_digest())
        self.assertEqual(ac.STATE.read_text(encoding="utf-8"), "{broken")

    def test_the_task_itself(self):
        real, ac.flush_digest = ac.flush_digest, lambda cfg: "digest not sent: x"
        try:
            out = io.StringIO()
            with redirect_stdout(out):
                self.assertEqual(ac.flush(), 0)
        finally:
            ac.flush_digest = real
        self.assertIn("Phone: digest not sent: x", out.getvalue())


class RunNotes(Base):
    """The notes sent at the end of a run come only from that run's own answer."""

    ROW = {"search": "S", "searchId": 1, "where": "Web truecar", "url": None, "read": 1, "fit": 1, "new": 1, "kept": [{"url": A, "label": "car"}]}
    NOTE = {"title": "Great deal: 2016 Camry Hybrid XLE", "lines": ["Title: Clean (Carfax)", "Price: $12,900"], "url": A}

    def run_report(self, answer, deals=None, rows=None):
        self.answer = answer
        state = {}
        with redirect_stdout(io.StringIO()):
            out = ac.send_run(CFG, [self.ROW] if rows is None else rows, deals or {}, CFG["base"], "2026-12-25T00:00:00Z", [], state)
        return out, state

    def test_urgent_goes_now_and_the_rest_waits(self):
        out, state = self.run_report({"notDeals": [], "phone": {"urgent": [self.NOTE], "digest": [{"line": OLD_LINE, "url": B}]}})
        self.assertEqual(self.steps, ["run", "phone"])
        self.assertEqual([p["url"] for p in state["digest"]], [B])
        self.assertEqual(out, set())

    def test_no_answer_no_note(self):
        out, state = self.run_report({"error": "HTTP 503"})
        self.assertIsNone(out)
        self.assertEqual((self.sent, state), ([], {}))

    def test_an_old_servers_summary_isnt_sent(self):
        out, _ = self.run_report({"summary": "1 new car worth a look: 2014 Accord", "phone": None})
        self.assertEqual(self.sent, [])
        self.assertIsNone(out)  # and none of its "good deals" is announced on the PC

    def test_a_good_deal_the_review_didnt_read_is_held_back(self):
        deals = {A: {"url": A, "price": 9999}, B: {"url": B, "price": 9000}}
        out, _ = self.run_report({"notDeals": [], "phone": {}}, deals)
        self.assertEqual(out, {ac.listing_key(B)})
        self.assertIsNone(self.run_report({}, deals, rows=[])[0])

    def test_only_what_the_review_names_is_a_deal(self):
        # Dec 26: the cars found mid-run are leads. The review's own list replaces them, empty or not.
        deals = {A: {"url": A, "price": 9999, "tier": "great"}}
        self.run_report({"notDeals": [], "phone": {}, "deals": []}, deals)
        self.assertEqual(deals, {})
        cleared = {"url": B, "price": 9000, "tier": "good", "title": "2016 Camry"}
        deals = {A: {"url": A, "price": 9999, "tier": "great"}}
        self.run_report({"notDeals": [], "phone": {}, "deals": [cleared, {"url": 3}]}, deals)
        self.assertEqual(deals, {B: cleared})

    def test_leads_are_opened_first_from_either_version(self):
        self.assertEqual((ac.leads({"leads": [1], "deals": []}), ac.leads({"deals": [2]}), ac.leads({})), ([1], [2], []))


if __name__ == "__main__":
    unittest.main()
