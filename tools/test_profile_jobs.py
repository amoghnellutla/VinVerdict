"""
The nationwide search's turns, slots and pages (tools/profile_jobs.py and the nation_* parts of auto_collect.py), played
with made-up pages and a made-up VinVerdict: no site, no server, no scheduled task.

Run: .venv\\Scripts\\python -I tools/test_profile_jobs.py
"""
import contextlib
import io
import json
import os
import random
import sys
import tempfile
import unittest
from unittest.mock import patch
import urllib.error
import urllib.parse
from datetime import datetime, timezone
from email.message import Message
from pathlib import Path
from unittest import mock

HOME = tempfile.TemporaryDirectory()
os.environ["VV_COLLECTOR_HOME"] = HOME.name
# These tests count pages by hand: a run of 30 and 20, whatever the collector's own numbers are.
os.environ.update(VV_PROFILE_PAGES="30", VV_PROFILE_LISTINGS="20")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import offline  # noqa: E402,F401  (no test reaches the internet)
import auto_collect as ac  # noqa: E402
import live_audit as la  # noqa: E402
import profile_jobs as pj  # noqa: E402

HOUR = 3600
NOW = datetime(2026, 12, 28, 0, 10, tzinfo=timezone.utc).timestamp()
STATES = "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split()


def query(i, kind="model", **k):
    return {"id": i, "kind": kind, "hybrid": None, "minYear": 2010, "maxYear": 2027, "minPrice": None, "maxPrice": None, **k}


def plan(models=20, room=400):
    """The shape VinVerdict sends (src/lib/profile/queries.ts): models, body searches, words, and each state's areas."""
    qs = [query(f"m{i}", make="Honda", model=f"Civic {i}") for i in range(models)]
    qs += [query("sedan-low", "body", maxPrice=4000), query("sedan-mid", "body", minPrice=4000, maxPrice=15000), query("hybrid-mid", "body", hybrid=True, minPrice=4000, maxPrice=15000)]
    qs += [query("words-1", "words", words=["accord", "yaris ia"]), query("words-2", "words", words=["camry"])]
    hub = lambda s: "a" + s.lower()  # noqa: E731
    regions = [{"states": [s], "kind": "cl", "hub": hub(s)} for s in STATES]
    regions += [{"states": STATES[i:i + 5], "kind": "fb", "hub": f"fb{chr(97 + i // 5)}"} for i in range(0, 51, 5)]
    return {"rev": 1, "queries": qs, "regions": regions, "stored": 0, "room": room, "asks": {"honda|civic": 10000}}


def play(state, now, profile=None, act=None, pages=30, stop=None):
    """One run: every planned job is read, unless `act(job)` says "refused", "failed" or None (never got to it)."""
    t = pj.Turns(state, profile or plan(), now, pages, pj.slot_of(now))
    for n, job in enumerate(list(t.todo)):
        if stop is not None and n >= stop:
            return t  # the PC went off: nothing is closed
        if t.resting(job["site"], now):
            continue
        how = act(job) if act else "read"
        if how == "read":
            t.read(job, now, 20, {"added": 2, "opens": []})
        elif how == "refused":
            t.refused(job, now, "HTTP 429")
        elif how == "failed":
            t.failed(job, now, "timed out")
    t.coverage(now)
    t.finish(now)
    return t


class Slots(unittest.TestCase):
    def test_a_slot_is_utc_through_new_yorks_clock_changes(self):
        at = lambda s: pj.slot_of(datetime.fromisoformat(s).timestamp())  # noqa: E731
        # 1 AM twice in New York on 2026-11-01 (EDT, then EST): two moments, one UTC slot each, none skipped or doubled.
        self.assertEqual(at("2026-11-01T01:30:00-04:00"), "2026-11-01T00Z")
        self.assertEqual(at("2026-11-01T01:30:00-05:00"), "2026-11-01T06Z")
        # Spring: 2 AM doesn't exist; four slots all the same.
        day = datetime(2026, 3, 8, tzinfo=timezone.utc).timestamp()
        self.assertEqual([pj.slot_of(day + h * HOUR) for h in (0, 5.99, 6, 12, 18, 23.99)],
                         ["2026-03-08T00Z", "2026-03-08T00Z", "2026-03-08T06Z", "2026-03-08T12Z", "2026-03-08T18Z", "2026-03-08T18Z"])

    def test_the_task_starts_at_the_next_slot_in_utc(self):
        self.assertEqual(pj.start_boundary(NOW), "2026-12-28T06:00:00Z")
        self.assertEqual(pj.start_boundary(datetime(2026, 12, 28, 18, 0, tzinfo=timezone.utc).timestamp()), "2026-12-29T00:00:00Z")
        fix = ac.schedule_fix(pj.start_boundary(NOW))
        self.assertIn("StartBoundary = '2026-12-28T06:00:00Z'", fix)
        self.assertIn("StartWhenAvailable = $true", fix)  # a run missed while asleep still runs once on waking

    def test_the_start_windows_kept_is_read_by_its_moment(self):
        start = "2026-12-31T12:00:00Z"
        for said in ("2026-12-31T12:00:00Z", "2026-12-31T07:00:00-05:00", "2026-12-31T17:30:00+05:30\n"):
            self.assertTrue(ac.start_kept(said, start), said)
        for said in ("2026-12-31T07:00:00", "2026-12-31T12:00:00", "2026-12-31T07:00:00-04:00", "", "nothing"):
            self.assertFalse(ac.start_kept(said, start), said)

    def test_retry_after(self):
        self.assertEqual(pj.retry_after("120", NOW), NOW + 120)
        self.assertEqual(pj.retry_after("Mon, 28 Dec 2026 02:10:00 GMT", NOW), NOW + 2 * HOUR)
        self.assertEqual(pj.retry_after("99999999", NOW), NOW + 7 * 24 * HOUR)
        for bad in (None, "", "soon", "-5", "0", "Mon, 28 Dec 2020 02:10:00 GMT"):
            self.assertIsNone(pj.retry_after(bad, NOW), bad)


class Rotation(unittest.TestCase):
    def test_every_search_and_state_is_read_in_a_round_and_nothing_is_starved(self):
        state, last, worst, runs = {}, {}, 0, 14
        for r in range(runs):
            now = NOW + r * 6 * HOUR
            t = play(state, now)
            state = json.loads(json.dumps(state))  # what a file keeps
            for k, how in t.run["end"].items():
                self.assertEqual(how, "read")
                worst = max(worst, r - last.get(k, -1))
                last[k] = r
            self.assertLessEqual(len([k for k in t.run["plan"] if not k.startswith("craigslist")]), 30)
            self.assertEqual({j["hub"] for j in t.all if j["kind"] == "cl"}, {k.split("|")[1] for k in t.run["plan"] if k.startswith("craigslist")})
        keys = {j["key"] for j in pj.jobs_of(plan())}
        self.assertEqual(set(last), keys)
        self.assertEqual(sorted(state["profile"]["states"]), sorted(STATES))
        web = len([k for k in keys if not k.startswith("craigslist")])
        # By need alone the longest wait would be web/20 runs (a third of the pages may go to the promising ones).
        self.assertLessEqual(worst, web // 20 + 3)
        self.assertGreaterEqual(state["profile"].get("rounds", 0), 1)

    def test_promising_searches_get_a_third_of_the_pages_and_never_the_rest(self):
        state = {"profile": {"done": {}, "yield": {}}}
        keys = [j["key"] for j in pj.jobs_of(plan()) if j["kind"] == "web"]
        for i, k in enumerate(keys):
            state["profile"]["done"][k] = NOW - (30 if i < 25 else 90) * HOUR
            if i < 25:
                state["profile"]["yield"][k] = 9
        t = pj.Turns(state, plan(), NOW, 30, "s")
        good = [k for k in t.run["plan"] if k in keys[:25]]
        self.assertEqual(len(good), 10)
        # And one read an hour ago isn't read again so soon, however much it gave.
        state["profile"]["done"].update({k: NOW - HOUR for k in keys[:25]})
        self.assertEqual([k for k in pj.Turns(state, plan(), NOW, 30, "s2").run["plan"] if k in keys[:25]], [])

    def test_a_page_that_always_fails_takes_only_its_turn(self):
        state, tried = {}, {}
        bad = {"autolist|m1", "autotempest|m2"}
        for r in range(10):
            t = play(state, NOW + r * 6 * HOUR, act=lambda j: "failed" if j["key"] in bad else "read")
            for k in t.run["plan"]:
                tried[k] = tried.get(k, 0) + 1
        # Two tries each time its turn comes, so one timeout doesn't cost a search the round: never a place in every run.
        self.assertLessEqual(max(tried[k] for k in bad), 6)
        self.assertEqual(state["profile"].get("rounds", 0), 0)  # a round with a search never read isn't said to be done
        self.assertNotIn("autolist|m1", state["profile"]["done"])

    def test_one_truecar_page_a_run(self):
        t = pj.Turns({}, plan(), NOW, 200, "s")
        self.assertEqual(len([k for k in t.run["plan"] if k.startswith("truecar")]), 1)

    def test_a_hubs_models_take_turns(self):
        t = pj.Turns({}, plan(models=3), NOW, 90, "s")
        job = next(j for j in t.all if j["key"].endswith("|models"))
        got = []
        for _ in range(4):
            got.append(t.query(job)["q"]["id"])
            t.read(job, NOW, 5, {})
        self.assertEqual(got, ["m0", "m1", "m2", "m0"])

    def test_a_list_the_site_cut_short_is_split_by_year(self):
        state = {}
        t = pj.Turns(state, plan(), NOW, 90, "s")
        job = next(j for j in t.all if j["key"] == "autotrader|m0")
        t.read(job, NOW, 100, {})
        self.assertEqual(t.cars["cut"], 1)
        parts = [j for j in pj.jobs_of(plan(), state["profile"]["split"]) if j["base"] == "autotrader|m0"]
        self.assertEqual([(j["q"]["minYear"], j["q"]["maxYear"]) for j in parts], [(2010, 2018), (2019, 2027)])
        self.assertIn("startYear=2019&endYear=2027", pj.url_of(parts[1]))
        newer = plan()
        for q in newer["queries"]:
            q["maxYear"] = 2028  # a new model year joins the newest part
        self.assertEqual([j["q"]["maxYear"] for j in pj.jobs_of(newer, state["profile"]["split"]) if j["base"] == "autotrader|m0"], [2018, 2028])


class Refusals(unittest.TestCase):
    def test_a_site_is_left_alone_as_long_as_it_asks_then_longer_each_time(self):
        state = {}
        t = pj.Turns(state, plan(), NOW, 30, "a")
        job = next(j for j in t.todo if j["site"] == "craigslist")
        t.refused(job, NOW, "HTTP 429", NOW + 9 * HOUR)
        self.assertTrue(t.resting("craigslist", NOW + 8 * HOUR))
        self.assertFalse(t.resting("craigslist", NOW + 9 * HOUR))
        self.assertFalse(any(k.startswith("craigslist") for k in pj.Turns(state, plan(), NOW + 6 * HOUR, 30, "b").run["plan"]))
        waits = []
        for _ in range(5):
            t.rest("craigslist", NOW)
            waits.append((state["profile"]["sources"]["craigslist"]["nextRetry"] - NOW) / HOUR)
        self.assertEqual(waits, [12, 24, 48, 48, 48])
        t.read(job, NOW, 10, {})
        self.assertFalse(t.resting("craigslist", NOW))
        t.rest("craigslist", NOW)
        self.assertEqual(state["profile"]["sources"]["craigslist"]["nextRetry"], NOW + 6 * HOUR)

    def test_a_refusal_touches_only_its_site_and_is_said(self):
        state = {}
        t = play(state, NOW, act=lambda j: "refused" if j["site"] == "craigslist" else "read")
        c = t.coverage(NOW)
        self.assertEqual(c["state"], "partial")
        self.assertEqual(c["jobs"]["planned"], c["jobs"]["read"] + c["jobs"]["failed"] + c["jobs"]["refused"] + c["jobs"]["left"])
        self.assertEqual((c["jobs"]["read"], c["jobs"]["refused"], c["jobs"]["left"]), (30, 1, 50))
        cl = next(s for s in c["sources"] if s["id"] == "craigslist")
        self.assertEqual((cl["tried"], cl["read"], cl["why"]), (1, 0, "HTTP 429"))
        self.assertEqual(cl["nextRetry"], "2026-12-28T06:10:00Z")
        self.assertIsNone(cl["lastSuccess"])
        # Next run, still resting: its line stays in the report, not a silent hole.
        self.assertIn("craigslist", [s["id"] for s in play(state, NOW + 5 * HOUR).coverage(NOW + 5 * HOUR)["sources"]])

    def test_a_state_is_dated_only_by_a_page_that_was_read(self):
        state = {}
        play(state, NOW, act=lambda j: "failed" if j["states"] else "read")
        self.assertEqual(state["profile"]["states"], {})


class Crash(unittest.TestCase):
    def test_the_same_slot_goes_on_with_what_was_left(self):
        state = {}
        first = play(state, NOW, stop=40)
        state = json.loads(json.dumps(state))
        again = pj.Turns(state, plan(), NOW + HOUR, 30, pj.slot_of(NOW))
        self.assertEqual([j["key"] for j in again.todo], first.run["plan"][40:])
        self.assertEqual(again.cars["read"], 40 * 20)

    def test_a_new_slot_starts_with_what_was_left(self):
        state = {}
        first = play(state, NOW, stop=60)  # Craigslist's 51 areas and 9 browser pages
        left = first.run["plan"][60:]
        nxt = pj.Turns(state, plan(), NOW + 6 * HOUR, 30, pj.slot_of(NOW + 6 * HOUR))
        self.assertFalse(set(first.run["plan"][51:60]) & set(nxt.run["plan"]))
        self.assertTrue(set(left) & set(nxt.run["plan"]))

    def test_a_broken_memory_starts_over(self):
        for bad in ({"profile": "x"}, {"profile": {"done": [], "run": 4, "round": "?"}}, {"profile": {"done": {"gone|job": 5, "autolist|m1": "x"}}}):
            t = pj.Turns(bad, plan(), NOW, 30, "s")
            self.assertEqual(len(t.todo), 81)
            self.assertEqual(t.m["done"], {})

    def test_junk_from_the_server_makes_no_job(self):
        self.assertEqual(pj.jobs_of({"queries": [None, {"id": 1}, query("x", "model"), query("y", "words", words=[]), query("z", "body", maxYear=2000)], "regions": [{"hub": "../x", "kind": "cl"}, 7]}), [])


class Line(unittest.TestCase):
    def job(self, t, kind="cl"):
        return next(j for j in t.all if j["kind"] == kind)

    def test_two_in_three_best_priced_and_the_rest_longest_waiting(self):
        t = pj.Turns({}, plan(), NOW, 30, "s")
        for i in range(30):
            t.offer(self.job(t), [{"u": f"u{i:02d}", "price": 10000 - i * 100, "k": "honda|civic"}], NOW + i)
        got = t.to_open(NOW + 60, 12, {"u29"}, lambda u: u)
        self.assertEqual(got[:8], [f"u{i}" for i in range(28, 20, -1)])
        self.assertEqual(got[8:], ["u00", "u01", "u02", "u03"])
        self.assertEqual(len(t.m["line"]), 29)  # nothing leaves the line before it was opened
        t.was_opened("u00")
        self.assertNotIn("u00", t.to_open(NOW + 60, 12, set(), lambda u: u))

    def test_a_price_far_too_low_goes_last_and_an_unknown_model_isnt_called_a_bargain(self):
        t = pj.Turns({}, plan(), NOW, 30, "s")
        good = t.offer(self.job(t), [{"u": "down", "price": 500, "k": "honda|civic"}, {"u": "fair", "price": 9500, "k": "honda|civic"}, {"u": "who", "price": 3000, "k": "x|y"}, {"u": "bad"}, "junk"], NOW)
        self.assertEqual(good, 1)
        self.assertEqual(t.to_open(NOW, 3, set(), lambda u: u)[:2], ["who", "fair"])

    def test_what_leaves_the_line_unopened_is_counted(self):
        t = pj.Turns({}, plan(), NOW, 30, "s")
        t.offer(self.job(t), [{"u": "old", "price": 9000}], NOW - 11 * 24 * HOUR)
        t.offer(self.job(t), [{"u": "new", "price": 9000}], NOW)
        self.assertEqual(t.to_open(NOW, 5, set(), lambda u: u), ["new"])
        self.assertIn("1 dropped", t.finish(NOW))

    def test_a_refused_sites_listings_keep_their_place(self):
        t = pj.Turns({}, plan(), NOW, 30, "s")
        t.offer(self.job(t), [{"u": "fb/1", "price": 9000}, {"u": "cl/1", "price": 9000}], NOW)
        self.assertEqual(t.to_open(NOW, 5, set(), lambda u: u, skip=lambda u: u.startswith("fb")), ["cl/1"])
        self.assertIn("fb/1", t.m["line"])

    def test_a_big_sites_card_without_a_vin_waits_to_be_opened_like_the_others(self):
        t = pj.Turns({}, plan(), NOW, 30, "s")
        web = self.job(t, "web")
        t.offer(web, [{"u": "https://www.cars.com/vehicledetail/1/", "price": 9000, "n": 1}, {"u": "https://www.cars.com/vehicledetail/2/", "price": 8000}], NOW)
        self.assertEqual(t.to_open(NOW, 5, set(), lambda u: u), ["https://www.cars.com/vehicledetail/1/"])  # the other's card named its VIN

    def test_no_site_takes_every_place(self):
        t = pj.Turns({}, plan(), NOW, 30, "s")
        site = lambda u: u.split("/")[0]  # noqa: E731
        t.offer(self.job(t), [{"u": f"facebook/{i:02d}", "price": 3000 + i, "n": 1} for i in range(40)], NOW)
        t.offer(self.job(t), [{"u": f"{s}/{i}", "price": 9000 + i, "n": 1} for s in ("cars", "cargurus", "autotrader") for i in range(9)], NOW)
        few = patch.object(pj, "SITE_PAGES", 4)
        few.start()
        self.addCleanup(few.stop)
        got = t.to_open(NOW, 20, set(), lambda u: u, site_of=site)
        # Here four a site, and the places left go to Facebook's plain pages, never to a burst on a big site.
        self.assertEqual({s: sum(site(u) == s for u in got) for s in ("facebook", "cars", "cargurus", "autotrader")}, {"facebook": 8, "cars": 4, "cargurus": 4, "autotrader": 4})
        self.assertEqual(len(set(got)), 20)
        self.assertEqual(len(t.to_open(NOW, 20, {u for u in t.m["line"] if site(u) != "cars"}, lambda u: u, site_of=site)), 4)

    def test_a_site_that_refuses_its_listing_pages_is_left_alone_longer_each_time(self):
        t = pj.Turns({}, plan(), NOW, 30, "s")
        site = lambda u: u.split("/")[0]  # noqa: E731
        t.offer(self.job(t), [{"u": "cargurus/1", "price": 9000, "n": 1}, {"u": "cars/1", "price": 9500, "n": 1}], NOW)
        go = lambda at: t.to_open(at, 5, set(), lambda u: u, site_of=site)  # noqa: E731
        t.put_back("cargurus/1", NOW, "cargurus")
        self.assertEqual(go(NOW + 5 * HOUR), ["cars/1"])
        self.assertIn("cargurus/1", go(NOW + 7 * HOUR))
        t.put_back("cargurus/1", NOW + 7 * HOUR, "cargurus")
        self.assertNotIn("cargurus/1", go(NOW + 15 * HOUR))
        self.assertFalse(t.resting("cargurus", NOW + 8 * HOUR))  # its searches aren't held for it
        t.page_read("cargurus")
        self.assertIn("cargurus/1", go(NOW + 15 * HOUR))

    def test_the_first_pages_cant_use_all_the_room(self):
        t = pj.Turns({}, plan(room=300), NOW, 30, "s")
        low = next(j for j in t.todo if j["lane"] == "budget")
        shares = sum(3 if j["lane"] == "budget" else 1 for j in t.todo)  # a budget page's share is three times as big
        self.assertEqual((t.room_now(), t.room_now(low)), (300 // shares, 900 // shares))
        for job in t.todo:
            t.read(job, NOW, 50, {"added": t.room_now(job), "over": 1})
        self.assertGreaterEqual(t.room, 0)
        self.assertEqual(t.cars["noRoom"], 81)
        t.cars["unread"] = 0
        t.read(t.todo[0], NOW, 50, {"added": 0, "unread": 3})
        self.assertIn("3 cards couldn't be read", t.finish(NOW))
        self.assertIn("81 not saved for lack of room", t.finish(NOW))
        self.assertEqual(pj.Turns({}, plan(room=0), NOW, 30, "s").room_now(), 0)


class Server:
    """VinVerdict's slots, as supabase/migrations/20261228_slots.sql has them (src/lib/profile/slots.model.ts is the full one)."""

    def __init__(self):
        self.now, self.n, self.rows, self.up, self.setup = NOW, 0, {}, True, True

    def __call__(self, b):
        if not self.up:
            raise OSError("no route")
        if not self.setup:
            return {"ok": False, "why": "not-set-up", "note": "The slots aren't set up yet."}
        slot = pj.slot_of(self.now)
        if b["do"] == "claim":
            r = self.rows.get(slot)
            if r and (r["done"] or (r["done"] is False and b["worker"] == "cloud")):
                return {"ok": False, "why": "done" if r["done"] else "partial", "slot": slot}
            if r and r["done"] is None and r["until"] > self.now and b.get("token") != r["token"] and not (b["worker"] == "pc" and r["worker"] == "cloud"):
                return {"ok": False, "why": "busy", "slot": slot, "note": f"The {r['worker']} has this slot."}
            self.n += 1
            self.rows[slot] = {"token": self.n, "worker": b["worker"], "until": self.now + 900, "done": None}
            return {"ok": True, "token": self.n, "slot": slot, "watermark": {}}
        row = next((r for r in self.rows.values() if r["token"] == b["token"] == self.n and r["done"] is None), None)
        if not row:
            return {"ok": False}
        if b["do"] == "renew":
            row["until"] = self.now + 900
        else:
            row["done"] = b["done"] and row["worker"] == "pc"
            row["until"] = 0
        return {"ok": True}


class Claims(unittest.TestCase):
    def worker(self, srv, who="pc", state=None):
        return pj.Slot(srv, {} if state is None else state, who, lambda: srv.now)

    def test_not_set_up_the_pc_works_alone_and_the_cloud_doesnt(self):
        srv = Server()
        srv.setup = False
        pc, cloud = self.worker(srv), self.worker(srv, "cloud")
        self.assertTrue(pc.claim())
        self.assertEqual((pc.token, pc.stamp()), (None, {}))
        self.assertTrue(pc.tick())
        self.assertFalse(cloud.claim())
        self.assertEqual(cloud.why, "not-set-up")

    def test_a_partition_before_the_claim(self):
        srv = Server()
        srv.up = False
        self.assertTrue(self.worker(srv).claim())
        self.assertFalse(self.worker(srv, "cloud").claim())

    def test_one_machine_a_slot(self):
        srv = Server()
        pc, cloud = self.worker(srv), self.worker(srv, "cloud")
        self.assertTrue(pc.claim())
        self.assertFalse(cloud.claim())
        self.assertEqual(cloud.why, "busy")
        self.assertTrue(pc.finish(True, {}))
        self.assertFalse(cloud.claim())
        self.assertEqual(cloud.why, "done")

    def test_the_pc_sleeps_the_cloud_takes_over_then_the_pc_wakes(self):
        srv = Server()
        pc, cloud = self.worker(srv), self.worker(srv, "cloud")
        self.assertTrue(pc.claim())
        srv.now += 2000  # asleep past its claim
        self.assertTrue(cloud.claim())
        self.assertTrue(pc.tick())  # late: its old claim is refused, and it takes the slot back with a new one
        self.assertEqual((pc.token, cloud.token), (3, 2))
        srv.now += 300
        self.assertFalse(cloud.tick())  # now the cloud is the late one: it stops
        self.assertEqual((cloud.token, cloud.why, cloud.stamp()), (None, "lost", {}))
        self.assertFalse(cloud.finish(True, {}))
        self.assertTrue(pc.finish(True, {}))

    def test_what_the_cloud_ended_the_pc_may_still_do(self):
        srv = Server()
        cloud = self.worker(srv, "cloud")
        self.assertTrue(cloud.claim())
        self.assertTrue(cloud.finish(True, {}))
        self.assertIs(srv.rows[cloud.id]["done"], False)  # the cloud never makes a slot done
        self.assertFalse(self.worker(srv, "cloud").claim())
        self.assertTrue(self.worker(srv).claim())

    def test_a_pc_that_slept_into_a_later_slot_leaves_its_old_one(self):
        srv = Server()
        pc = self.worker(srv)
        self.assertTrue(pc.claim())
        srv.now += 7 * HOUR
        other = self.worker(srv)
        self.assertTrue(other.claim())
        self.assertFalse(pc.tick())
        self.assertEqual(pc.why, "lost")

    def test_a_crash_takes_its_own_slot_back_at_once(self):
        srv, state = Server(), {}
        self.assertTrue(self.worker(srv, state=state).claim())
        self.assertFalse(self.worker(srv).claim())  # another one, without the first one's token
        srv.now += 60
        again = self.worker(srv, state=json.loads(json.dumps(state)))
        self.assertTrue(again.claim())
        self.assertEqual(again.token, 2)

    def test_a_partition_while_working_isnt_a_loss(self):
        srv = Server()
        pc = self.worker(srv)
        pc.claim()
        srv.now += 300
        srv.up = False
        self.assertTrue(pc.tick())
        srv.up = True
        srv.now += 300
        self.assertTrue(pc.tick())
        self.assertEqual(srv.rows[pc.id]["until"], srv.now + 900)


class Pages(unittest.TestCase):
    """The parts of the run around a page, with a made-up VinVerdict."""

    def setUp(self):
        self.asked = []
        self.answers = []
        self.enter(mock.patch.object(ac, "api", side_effect=self.api))
        self.enter(mock.patch.object(ac, "save"))
        self.out = io.StringIO()
        self.enter(contextlib.redirect_stdout(self.out))
        self.marker = {"id": 7, "name": "Nationwide sedan", "make": "Any", "model": "Nationwide sedan", "zip": "66952", "profile": plan()}
        self.state = {"done": {}, "seen": {}}

    def enter(self, cm):
        cm.__enter__()
        self.addCleanup(cm.__exit__, None, None, None)

    def api(self, cfg, body, **_):
        self.asked.append(body)
        if body["op"] == "slot":
            return {"ok": True, "token": 5, "slot": "2026-12-28T00Z"}
        return self.answers.pop(0) if self.answers else {"read": 1, "added": 1, "kept": [body["items"][0]["u"]], "over": 0, "out": {}, "opens": []}

    def cards(self, n):
        return [{"u": f"https://bham.craigslist.org/cto/d/x/{7000000000 + i}.html", "t": f"2015 Honda Civic ${9000 - i * 10:,}"} for i in range(n)]

    def test_the_marker_names_no_car(self):
        self.assertTrue(ac.no_car(self.marker))
        self.assertTrue(ac.no_car({"make": "ANY", "model": "nationwide Sedan"}))
        self.assertFalse(ac.no_car({"make": "Honda", "model": "Civic"}))

    def test_without_a_marker_nothing_is_asked_or_kept(self):
        nation, slot = ac.nation_start({}, self.state, None)
        self.assertEqual((nation, self.asked, self.state), (None, [], {"done": {}, "seen": {}}))
        self.assertEqual((ac.nation_pages(None, None), ac.nation_opens(None, None, self.state, set(), set()), ac.nation_end(None, self.state, [])), ([], [], None))
        self.assertEqual(slot.stamp(False), {})

    def test_a_page_goes_in_cheapest_first_with_its_room_and_token(self):
        nation, slot = ac.nation_start({}, self.state, self.marker)
        pages = ac.nation_pages(nation, self.marker)
        self.assertEqual(len(pages), 81)
        self.assertTrue(all(p[3].startswith("https://") for p in pages))
        self.state["seen"]["7"] = [self.cards(3)[2]["u"]]
        report = []
        s, kind, hub, url = next(p for p in pages if p[0]["job"]["lane"] == "nationwide")
        ac.nation_take({}, self.state, self.marker, nation, slot, s["job"], self.cards(100), report)
        adds = [b for b in self.asked if b["op"] == "add"]
        self.assertEqual([len(b["items"]) for b in adds], [80, 20])
        self.assertEqual(adds[0]["token"], 5)
        self.assertIn("$8,010", adds[0]["items"][0]["t"])
        self.assertEqual([adds[0]["room"], adds[1]["room"]], [3, 2])
        self.assertEqual([c["u"] for b in adds for c in b["items"] if c.get("o")], [self.cards(3)[2]["u"]])
        self.assertEqual((report[0]["read"], report[0]["fit"], report[0]["new"]), (100, 2, 2))
        self.assertEqual(nation.run["end"][s["job"]["key"]], "read")

    def test_a_down_payment_keeps_no_place_and_a_car_with_no_price_gets_its_page_opened(self):
        nation, slot = ac.nation_start({}, self.state, self.marker)
        u = lambda n: f"https://bham.craigslist.org/cto/d/x/710000000{n}.html"  # noqa: E731
        cards = [{"u": u(1), "t": "2013 Kia Rio\n$1,500 down"}, {"u": u(2), "t": "2013 Kia Rio\n$3,500"}, {"u": u(3), "t": "2013 Kia Rio\n$1"}]
        opens = [{"u": u(1), "price": 1500, "k": "kia|rio||2013"}, {"u": u(2), "price": 3500, "k": "kia|rio||2013"}]
        self.answers = [{"read": 3, "added": 2, "kept": [u(1), u(2)], "over": 0, "out": {}, "opens": opens, "unread": 1}]
        ac.nation_take({}, self.state, self.marker, nation, slot, nation.todo[0], cards, [])
        line = nation.m["line"]
        self.assertEqual([line[u(n)].get("b") for n in (1, 2, 3)], [None, 1, None])
        self.assertEqual((line[u(1)]["s"], line[u(3)]["np"]), (1.5, 1))
        self.assertEqual([x[1] for x in ac.nation_opens(nation, self.marker, self.state, set(), set())][:2], [u(2), u(3)])

    def test_the_room_goes_to_the_best_of_every_car_read_not_to_the_first_ones(self):
        # 2027-01-02: one run read 7,847 cards, saved three or four of each page and dropped 5,109 that fit.
        self.marker["profile"] = {**self.marker["profile"], "overs": True, "room": 8, "asks": {}}
        self.enter(mock.patch.object(ac, "POOL", Path("no-such-folder") / "pool.json"))  # never the PC's own
        nation, slot = ac.nation_start({}, self.state, self.marker)
        self.assertEqual((nation.room, nation.pool_room), (4, 4))  # half waits for the run's end
        u = lambda n: f"https://bham.craigslist.org/cto/d/x/{7100000000 + n}.html"  # noqa: E731
        # Forty Civics around $10,000. 7 is a real bargain, 8 has half the miles, 9 is a down payment, 10 no price a wreck wouldn't have.
        price = {n: 10000 + n for n in range(40)} | {7: 7000, 9: 1500, 10: 2000}
        miles = {n: 100000 for n in range(40)} | {8: 50000}
        cards = [{"u": u(n), "t": f"2015 Honda Civic\n${price[n]:,}" + (" down" if n == 9 else "")} for n in range(40)]
        overs = [{"u": u(n), "price": price[n], "k": "honda|civic||2015", "m": miles[n]} for n in range(40)]
        self.answers = [{"read": 40, "added": 4, "kept": [], "over": 40, "overs": overs, "out": {}, "opens": []}]
        ac.nation_take({}, self.state, self.marker, nation, slot, nation.todo[0], cards, [])
        self.assertEqual((nation.room, len(nation.pool.cars)), (0, 40))
        self.asked.clear()
        self.answers = [{"read": 4, "added": 4, "kept": [], "over": 0, "opens": []}]
        self.assertEqual(ac.nation_best({}, self.state, self.marker, nation, slot), 4)
        sent = [x["u"] for b in self.asked if b["op"] == "add" for x in b["items"]]
        self.assertEqual((len(sent), sent[:2]), (4, [u(7), u(8)]))
        self.assertFalse({u(9), u(10)} & set(sent))
        # The rest wait on the PC for the next run, which has room again; what was sent doesn't.
        kept = next(c.args[1] for c in ac.save.call_args_list if c.args[0] == ac.POOL)
        again = pj.Pool(json.loads(json.dumps(kept)))
        self.assertEqual(len(again.cars), 36)
        self.assertEqual(nation.cars["noRoom"], 36)
        now = max(x["at"] for x in again.cars.values())
        self.assertEqual(len(again.best({}, now + 60)), 36)
        self.assertEqual(again.best({}, now + 9 * HOUR), [])  # an old card would look seen today
        again.best({}, now + 73 * HOUR)
        self.assertEqual(again.cars, {})

    def test_a_server_that_doesnt_say_which_cars_found_no_room_gets_the_whole_room_page_by_page(self):
        nation, slot = ac.nation_start({}, self.state, self.marker)
        self.assertEqual((nation.pool, nation.pool_room, nation.room), (None, 0, self.marker["profile"]["room"]))
        self.assertEqual(ac.nation_best({}, self.state, self.marker, nation, slot), 0)

    def test_a_private_seller_s_title_with_no_year_gets_its_page_opened(self):
        nation, slot = ac.nation_start({}, self.state, self.marker)
        for j in nation.all:
            if j["q"].get("kind") == "model":
                j["q"]["model"] = {"Civic 1": "Civic", "Civic 2": "Corolla", "Civic 3": "Civic Hybrid"}.get(j["q"]["model"], "Accord")
        u = lambda n: f"https://portland.craigslist.org/mlt/cto/d/x/720000000{n}.html"  # noqa: E731
        said = ["HONDA CIVIC\n$4,200", "Toyota Corolla\n$3,900", "Honda Civic Hybrid\n$5,000", "Honda Civic  Toyota Corolla\n$100", "Car For Sale\n$3,000", "'09 Honda Civic\n$3,000", "2008 Honda Civic\n$3,000",
                "Honda Civic wheels and tires and a set of seats too\n$300"]
        nation.unpriced([{"u": u(i), "t": t} for i, t in enumerate(said)], NOW)
        self.assertEqual(set(nation.m["line"]), {u(0), u(1), u(2)})

    def test_a_page_vinverdict_didnt_take_isnt_read(self):
        nation, slot = ac.nation_start({}, self.state, self.marker)
        self.answers = [{"error": "busy"}]
        job = nation.todo[0]
        ac.nation_take({}, self.state, self.marker, nation, slot, job, self.cards(3), [])
        self.assertEqual(nation.run["end"][job["key"]], "failed")
        self.assertEqual(nation.m["states"], {})

    def test_the_run_report_says_every_site_and_every_page(self):
        nation, slot = ac.nation_start({}, self.state, self.marker)
        report = [{"search": "Camry", "searchId": 1, "where": "x", "url": "u", "read": 1, "fit": 1, "new": 1, "kept": [{"url": "https://a.com/1", "label": "a"}]}]
        for job in nation.todo[:3]:
            ac.nation_take({}, self.state, self.marker, nation, slot, job, self.cards(2), report)
        fb = next(j for j in nation.todo if j["site"] == "facebook")
        nation.refused(fb, NOW, "asked to log in")
        c = ac.nation_end(nation, self.state, report)
        self.assertEqual((c["jobs"]["read"], c["jobs"]["refused"], c["jobs"]["left"]), (3, 1, 77))
        self.assertEqual([r["where"] for r in report[1:]], ["Craigslist (3 of 3 pages)", "Facebook (0 of 1 pages)"])
        self.assertEqual(report[2]["error"], "asked to log in")
        self.assertIn("77 left for the next run", self.out.getvalue())
        self.assertTrue(all(set(k) == {"url", "label"} for r in report[1:] for k in r["kept"]))

    def test_a_late_run_reports_only_his_own_searches(self):
        self.answers = [{"stale": True, "error": "late"}, {"saved": True, "alerts": []}]
        rows = [{"search": "Camry", "searchId": 1, "where": "x", "url": "u", "read": 1, "fit": 0, "new": 0, "kept": []}]
        with mock.patch.object(ac, "mark_on_page"):
            ac.send_run({}, rows, {}, "https://x", "2026-12-28", [], {}, coverage={"rev": 1}, token=5)
        a, b = [x for x in self.asked if x["op"] == "run"]
        self.assertEqual((a["token"], "coverage" in a["report"]), (5, True))
        self.assertEqual(("token" in b, "coverage" in b["report"]), (False, False))


class WholeRun(unittest.TestCase):
    """run() from end to end with a made-up browser, sites and VinVerdict: the wiring, not the sites."""

    def setUp(self):
        self.asked, self.opened, self.slot_ok, self.refuse, self.cl_error = [], [], True, set(), None
        self.marker = {"id": 7, "name": "Nationwide sedan", "make": "Any", "model": "Nationwide sedan", "zip": "66952", "profile": plan(models=3)}
        self.camry = {"id": 1, "name": "Camry", "make": "Toyota", "model": "Camry", "zip": "66952", "minYear": 2015, "maxYear": 2020, "maxPrice": 15000}
        self.searches = [self.camry, self.marker]
        page = mock.MagicMock()
        page.url = "about:blank"

        def goto(url, **_):
            self.opened.append(url)
            page.url = url
            r = mock.MagicMock()
            r.status, r.headers = (429, {"retry-after": "7200"}) if any(x in url for x in self.refuse) else (200, {})
            return r

        page.goto.side_effect = goto
        page.evaluate.return_value = "2015 Honda Civic $5,000 clean title"
        win = mock.MagicMock()
        win.alive.return_value = page
        fake = mock.MagicMock()
        for k, v in {"api": self.api, "Window": lambda *a: win, "Status": mock.MagicMock(), "PhotoMemory": mock.MagicMock(), "load_all": mock.MagicMock(), "pause": lambda: None, "bot_wall": lambda p: False,
                     "collect_page": lambda p, s: [{"u": f"https://www.facebook.com/marketplace/item/{len(self.opened)}001/", "t": "2015 Honda Civic $5,000"}], "cl_read": self.cl, "read_history": lambda *a: None, "map_point": lambda *a: None, "expand_fb": lambda *a: None,
                     "deep_checks": lambda *a, **k: [], "work_first": lambda *a: None, "work_sync": lambda *a: None, "work_verify": lambda *a: None, "recheck_plan": lambda *a: [], "recheck_listings": lambda *a, **k: [], "send_checks": lambda *a: None,
                     "digest_send": lambda *a: "", "train_weekly": lambda *a: "", "write_report": lambda *a: None, "notify": lambda *a: None, "mark_on_page": lambda *a: None, "fb_logged_in": lambda *a: False}.items():
            p = mock.patch.object(ac, k, v)
            p.start()
            self.addCleanup(p.stop)
        for p in (mock.patch.dict(sys.modules, {"playwright": fake, "playwright.sync_api": fake}), mock.patch.object(ac.time, "sleep"), mock.patch.object(ac, "NATION_PAGES", 9)):
            p.start()
            self.addCleanup(p.stop)
        ac.HOME.mkdir(exist_ok=True)
        ac.STATE.unlink(missing_ok=True)
        ac.CONFIG.write_text(json.dumps({"key": "k", "base": "https://example.invalid"}), encoding="utf-8")

    def cl(self, url):
        if self.cl_error:
            raise self.cl_error
        return [{"u": "https://bham.craigslist.org/cto/d/x/70000000%02d.html" % (len(self.asked) % 90), "t": "2015 Honda Civic $5,000"}], True

    def api(self, cfg, b, **_):
        self.asked.append(b)
        if b["op"] == "searches":
            return {"searches": json.loads(json.dumps(self.searches if b.get("profile") else [s for s in self.searches if s is not self.marker]))}
        if b["op"] == "script":
            return {"script": "x"}
        if b["op"] == "slot":
            return {"ok": True, "token": 5, "slot": pj.slot_of(ac.time.time())} if self.slot_ok else {"ok": False, "why": "done", "note": "This slot is done."}
        if b["op"] == "add":
            us = [x["u"] for x in b["items"]]
            return {"read": len(us), "matched": len(us), "added": len(us), "kept": us, "open": us, "opens": [{"u": u, "score": 0.9, "price": 5000, "k": "honda|civic"} for u in us], "over": 0, "out": {}}
        return {"saved": True, "notDeals": []}

    def go(self):
        with contextlib.redirect_stdout(io.StringIO()) as out:
            self.assertEqual(ac.run(), 0)
        return out.getvalue(), json.loads(ac.STATE.read_text(encoding="utf-8"))

    def of(self, op, search=None):
        return [b for b in self.asked if b["op"] == op and (search is None or b.get("search") == search)]

    def test_both_kinds_of_search_in_one_run(self):
        out, state = self.go()
        self.assertEqual({b["search"] for b in self.of("dealers")}, {1})  # never a metered search for the marker
        mine = self.of("add", 7)
        self.assertTrue(mine and all(b["token"] == 5 for b in mine))
        self.assertTrue(all("token" not in b for b in self.of("add", 1)))
        run = self.of("run")[-1]
        c = run["report"]["coverage"]
        self.assertEqual((run["token"], c["state"], c["jobs"]), (5, "done", {"planned": 60, "read": 60, "failed": 0, "refused": 0, "left": 0, "toEnd": 0}), out)
        # Every page was read, but nobody proved that a list was read to its end.
        self.assertEqual((c["worker"], c["reach"], c["budget"]["state"]), ("finished", "partial", "read"))
        self.assertEqual(len(c["states"]), 51)
        self.assertEqual(sum(1 for b in mine if b["items"][0].get("p")), 20)
        self.assertEqual([b["do"] for b in self.of("slot")], ["claim", "finish"])
        self.assertNotIn("Any", " ".join(self.opened))

    def test_without_the_marker_the_run_is_the_old_one(self):
        self.searches = [self.camry]
        out, state = self.go()
        self.assertNotIn("profile", state)
        self.assertNotIn("slot", state)
        self.assertEqual(self.of("slot"), [])
        self.assertNotIn("coverage", self.of("run")[-1]["report"])
        self.assertNotIn("Nationwide", out)

    def test_another_machine_has_the_slot(self):
        self.slot_ok = False
        out, state = self.go()
        self.assertEqual(self.of("add", 7), [])
        self.assertTrue(self.of("add", 1))
        self.assertNotIn("coverage", self.of("run")[-1]["report"])
        self.assertIn("not this run. This slot is done.", out)

    def test_refusals_are_waited_out_and_never_got_around(self):
        self.refuse = {"facebook.com"}
        self.cl_error = ac.ClLimited("HTTP 429", "3600")
        out, state = self.go()
        c = self.of("run")[-1]["report"]["coverage"]
        self.assertEqual(c["state"], "partial")
        self.assertEqual(c["jobs"]["planned"], sum(c["jobs"][k] for k in ("read", "failed", "refused", "left")))
        cl = next(s for s in c["sources"] if s["id"] == "craigslist")
        self.assertTrue(cl["nextRetry"])
        self.assertFalse([u for u in self.opened if "craigslist" in u])  # not through the browser either
        # Refused (and told when to come back) on his own search's page: not asked again by either search.
        self.assertEqual(sum("facebook.com/marketplace/" in u for u in self.opened), 1)
        self.assertEqual({b["op"] for b in self.asked if "sold" in json.dumps(b) or "gone" in json.dumps(b)}, set())
        self.assertGreater(state["profile"]["sources"]["craigslist"]["nextRetry"], ac.time.time() + 3000)
        # The budget lane's Craigslist and Facebook pages were turned away: it still got a page from a source that answers.
        self.assertEqual((c["worker"], c["budget"]["state"]), ("finished", "partial"))
        self.assertTrue(any(x["read"] for s, x in c["budget"]["bySource"].items() if s not in ("craigslist", "facebook")), c["budget"])

    def test_a_page_whose_cards_werent_saved_isnt_done(self):
        self.searches = [self.camry]
        real = self.api
        with mock.patch.object(ac, "api", lambda cfg, b, **k: {"error": "busy"} if b["op"] in ("add", "market") else real(cfg, b, **k)):
            _, state = self.go()
        self.assertFalse([k for k in state["done"] if "|cl|" not in k])  # Craigslist's pages named no Camry: nothing to save
        self.assertTrue(state["tried"] and all(x["n"] == 1 and x["at"] for x in state["tried"].values()))
        _, state = self.go()
        self.assertTrue(state["done"])
        self.assertFalse(set(state["done"]) & set(state["tried"]))

    def test_a_page_that_isnt_kept_is_first_again_once_then_takes_its_turn(self):
        state = {"done": {"a": 5, "b": 9}}
        ac.page_tried(state, "a", False)
        self.assertEqual((state["done"]["a"], ac.page_turn(state, "a")), (5, 5))
        ac.page_tried(state, "a", False)
        self.assertGreater(ac.page_turn(state, "a"), 9)
        ac.page_tried(state, "a", True)
        self.assertEqual((state["tried"], ac.page_turn(state, "a")), ({}, state["done"]["a"]))


class Answers(unittest.TestCase):
    def test_a_late_write_is_told_apart_from_other_errors(self):
        def said(code, body):
            e = urllib.error.HTTPError("https://x", code, "no", Message(), io.BytesIO(json.dumps(body).encode()))
            with mock.patch.object(ac.urllib.request, "urlopen", side_effect=e):
                return ac.api({"key": "k", "base": "https://x"}, {"op": "run"})
        self.assertEqual(said(409, {"error": "late", "stale": True}), {"error": "late", "stale": True})
        self.assertEqual(said(503, {"error": "busy"}), {"error": "busy"})


class Craigslist(unittest.TestCase):
    URL = "https://www.craigslist.org/search/area/bham?cat=cta"

    def test_a_refusal_says_how_long(self):
        h = Message()
        h["Retry-After"] = "600"
        with mock.patch.object(ac.urllib.request, "urlopen", side_effect=urllib.error.HTTPError(self.URL, 429, "no", h, None)):
            with self.assertRaises(ac.ClLimited) as e:
                ac.cl_read(self.URL)
        self.assertEqual((str(e.exception), e.exception.after), ("HTTP 429", "600"))

    def test_an_area_with_no_such_car_isnt_a_page_that_isnt_there(self):
        for html, url, there in (('<ol class="cl-static-search-results"></ol>', self.URL, True), ("<html>choose a city</html>", self.URL, False), ('<ol class="cl-static-search-results"></ol>', "https://www.craigslist.org/about/sites", False)):
            r = mock.MagicMock()
            r.__enter__.return_value = r
            r.read.return_value, r.geturl.return_value = html.encode(), url
            with mock.patch.object(ac.urllib.request, "urlopen", return_value=r):
                self.assertEqual(ac.cl_read(self.URL), ([], there))


class CraigslistTowns(unittest.TestCase):
    """The town and state Craigslist knows, not what the seller typed (2027-01-02: a car in Coquitlam, Canada, fit his search)."""
    def page(self, rows):
        li = "".join(f'<li class="cl-static-search-result" title="x"><a href="https://www.craigslist.org/view/d/a/{i}"><div class="title">{t}</div><div class="details"><div class="price">{p}</div><div class="location">{said}</div></div></a></li>' for i, (t, p, said, _, _) in enumerate(rows))
        ld = ac.json.dumps({"itemListElement": [{"item": {"name": t.replace("&amp;", "&"), "offers": {"price": p.replace("$", "").replace(",", "").replace(" ", "") + ".00", "availableAtOrFrom": {"address": {"addressLocality": town, "addressRegion": reg, "addressCountry": ""}}}}} for t, p, _, town, reg in rows]})
        return f'<script type="application/ld+json" id="ld_searchpage_results">{ld}</script>{li}'

    def test_each_card_says_its_town_and_state(self):
        got = [c["t"].split("\n") for c in ac.cl_cards(self.page([
            ("2014 Toyota Camry XLE Hybrid", "$13,888", "333 North Road", "Coquitlam", "BC"), ("2013 Camry SE", "$13,070", "Call 510-256-3207", "Pleasanton", "CA"),
            ("Camry &amp; more", "$6 490", "Montreal", "Roxboro", "QC"), ("2015 Camry", "$9,000", "", "Coeur d'Alene", "ID")]))]
        self.assertEqual([g[2] for g in got], ["Coquitlam, BC", "Pleasanton, CA", "Roxboro, QC", "Coeur d'Alene, ID"])
        self.assertEqual(got[1][3], "Call 510-256-3207")

    def test_a_full_page_without_its_towns_is_told(self):
        rows = [(f"201{i % 9} Camry {i}", "$9,000", "here", "Reno", "NV") for i in range(30)]
        self.assertEqual(ac.cl_cards(self.page(rows)).without_town(), 0)
        gone = self.page(rows).replace("itemListElement", "items")
        self.assertEqual((ac.cl_cards(gone).without_town(), len(ac.cl_cards(gone))), (30, 30))
        self.assertEqual(ac.cl_cards(self.page(rows[:5]).replace("itemListElement", "items")).without_town(), 0)
        self.assertIn("no-towns", la.ISSUES)

    def test_a_town_is_never_guessed(self):
        alike = ac.cl_cards(self.page([("2014 Camry", "$9,000", "", "Vancouver", "WA"), ("2014 Camry", "$9,000", "", "Vancouver", "BC"), ("2016 Camry", "$8,000", "here", "", "")]))
        self.assertEqual([c["t"] for c in alike], ["2014 Camry\n$9,000", "2014 Camry\n$9,000", "2016 Camry\n$8,000\nhere"])
        for bad in ("", "{", "[]", '{"itemListElement":[{"item":null}]}'):
            self.assertEqual(ac.cl_places(f'<script type="application/ld+json">{bad}</script>'), {})


class CraigslistWhole(unittest.TestCase):
    """A page that may be cut short is read on by model year (2027-01-02: 267 of 537 around Reno, and nothing on it said so)."""
    URL = "https://www.craigslist.org/search/area/reno?cat=cta&query=Camry+hybrid&min_auto_year=2013&max_auto_year=2020&postal=89501&search_distance=1000"

    def site(self, per_year, cut=267, fail=None):
        asked = []

        def read(url):
            q = dict(ac.urllib.parse.parse_qsl(ac.urllib.parse.urlsplit(url).query))
            a, b = int(q["min_auto_year"]), int(q["max_auto_year"])
            asked.append((a, b))
            if fail and (a, b) in fail:
                raise fail[(a, b)]
            self.assertEqual((q["postal"], q["search_distance"], q["query"]), ("89501", "1000", "Camry hybrid"))
            every = [{"u": f"https://x.craigslist.org/{y}/{i}.html", "t": "a"} for y in range(a, b + 1) for i in range(per_year)]
            out = ac.ClCards(every[:cut])
            out.boxes = len(out)
            return out, True
        return read, asked

    def whole(self, *a, **k):
        read, asked = self.site(*a, **k)
        with contextlib.redirect_stdout(io.StringIO()):
            return (*ac.cl_whole(self.URL, read, lambda: None), asked)

    def test_a_short_page_is_asked_for_once(self):
        items, there, asked = self.whole(20)
        self.assertEqual((len(items), there, asked), (160, True, [(2013, 2020)]))

    def test_a_cut_page_is_read_to_its_end_each_car_once(self):
        items, _, asked = self.whole(67)
        self.assertEqual(len({c["u"] for c in items}), 8 * 67)
        self.assertEqual(len(items), 8 * 67)
        self.assertLess(items.boxes, ac.CL_FULL)
        self.assertEqual(asked[0], (2013, 2020))

    def test_one_year_that_stays_too_full_is_still_called_cut(self):
        items, _, _ = self.whole(500)
        self.assertGreaterEqual(items.boxes, ac.CL_FULL)

    def test_a_refusal_in_between_ends_it_and_keeps_what_was_read(self):
        no = ac.ClLimited("HTTP 403")
        items, _, asked = self.whole(67, fail={(2017, 2020): no})
        self.assertIs(items.refused, no)
        self.assertEqual(asked[-1], (2017, 2020))
        self.assertGreaterEqual(len(items), 267)
        self.assertGreaterEqual(items.boxes, ac.CL_FULL)


class FacebookOrder(unittest.TestCase):
    def test_no_search_asks_for_an_order(self):
        s = {"make": "Honda", "model": "Accord", "hybrid": True, "minYear": 2014, "maxYear": 2027, "maxPrice": 15000, "floor": 7500}
        self.assertNotIn("sortBy", ac.fb_url(s, "chicago"))
        self.assertIn("query=Honda+Accord+hybrid", ac.fb_url(s, "chicago"))


class Addresses(unittest.TestCase):
    def test_each_sites_page(self):
        by = {}
        for j in pj.jobs_of(plan()):
            by.setdefault((j["site"], j["q"]["id"]), pj.url_of(j))
        q = lambda k: dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(by[k]).query))  # noqa: E731
        self.assertEqual(q(("craigslist", "words-1"))["query"], 'accord|"yaris ia"')
        self.assertNotIn("min_price", q(("craigslist", "sedan-low")))
        self.assertEqual((q(("facebook", "sedan-mid"))["minPrice"], q(("facebook", "sedan-mid"))["maxPrice"]), ("4000", "15000"))
        self.assertEqual(q(("autotempest", "hybrid-mid"))["keywords"], "hybrid")
        self.assertNotIn(("craigslist", "hybrid-mid"), by)

    def test_a_cards_price(self):
        self.assertEqual([pj.price_of(t) for t in ("2015 Civic $9,500 90k mi", "$850", "no price", "")], [9500, 850, float("inf"), float("inf")])


PLAN = json.loads((Path(__file__).resolve().parent.parent / "src/lib/profile/fixtures/plan-2027-01-01.json").read_text(encoding="utf-8"))
START = datetime(2027, 1, 1, tzinfo=timezone.utc).timestamp()
SLOT = 6 * HOUR
SOURCES = ("craigslist", "facebook", "autotempest", "autotrader", "autolist", "truecar")


def slot_run(state, now, pages=30, down=None, profile=PLAN):
    """One slot as auto_collect plays it: `down` maps a source to "refused" (a 429) or "failed" (timeouts). Returns the run and its coverage."""
    t, down, closed = pj.Turns(state, profile, now, pages, pj.slot_of(now)), down or {}, set()
    for job in t.todo:  # grows while it's read, like the run's own list
        site = job["site"]
        if site not in closed and not t.resting(site, now):
            how = down.get(site)
            if how == "refused":
                closed.add(site)
                t.refused(job, now, "HTTP 429")
            elif how == "failed":
                t.failed(job, now, "timed out")
            else:
                t.read(job, now, 25)
        t.spare(now, closed)
    c = t.coverage(now)
    t.finish(now)
    return t, c


class Budget(unittest.TestCase):
    def test_the_plan_before_the_lane(self):
        old = {k: v for k, v in PLAN.items() if k != "budget"}
        count = lambda p: {s: sum(j["site"] == s for j in pj.jobs_of(p)) for s in SOURCES}  # noqa: E731
        self.assertEqual(count(old), {"craigslist": 567, "facebook": 105, "autotempest": 71, "autotrader": 71, "autolist": 71, "truecar": 6})
        self.assertEqual(count(PLAN), {**count(old), "craigslist": 630, "facebook": 120})
        # An older VinVerdict sends no lane: its own low-price searches still get their turn in every run.
        t, c = slot_run({}, START, profile=old)
        self.assertEqual((c["budget"]["state"], c["budget"]["max"]), ("read", 4000))

    def test_every_run_has_budget_pages_and_all_of_them_come_round(self):
        state, lane, rest, each = {}, {}, {}, []
        for r in range(28):
            t, c = slot_run(state, START + r * SLOT)
            self.assertEqual(c["budget"]["state"], "read")
            self.assertGreaterEqual(c["budget"]["bySource"]["craigslist"]["read"], 8)
            self.assertGreaterEqual(c["budget"]["jobs"]["read"], 12)
            each.append(t)
            for k in t.run["plan"]:
                (lane if next(j for j in t.all if j["key"] == k)["lane"] == "budget" else rest).setdefault(k, r + 1)
        self.assertEqual(len(lane) + len(rest), 969)
        self.assertLessEqual(max(rest.values()), 16)  # before the lane the whole round took 16 runs
        self.assertLessEqual(max(lane.values()), 14)
        # Every source, area and kind of budget search, and nothing waiting much longer than the rest.
        self.assertEqual({k.split("|")[0] for k in lane}, set(SOURCES))
        self.assertEqual({k.split("|")[1] for k in lane if k.startswith("craigslist")}, {r["hub"] for r in PLAN["regions"] if r["kind"] == "cl"})
        b = c["budget"]
        self.assertTrue(b["general"] and b["hybrid"] and b["others"])
        for w in b["waits"]:
            self.assertEqual(w["never"], 0, w)
            self.assertLessEqual(w["worst"], 14 * 6, w)
        # No named search of the lane is for an Accord or a Camry.
        asked = [m for t in each for j in t.todo if j.get("lane") == "budget" for m in j.get("models") or []]
        self.assertFalse([m for m in asked if "accord" in json.dumps(m).lower() or "camry" in json.dumps(m).lower()])

    def test_28_slots_and_more_with_changing_budgets_and_outages(self):
        rnd, state, other, cold, lean, spent = random.Random(7), {}, {}, 0, 0, 0
        every = {j["key"] for j in pj.jobs_of(PLAN) if j["lane"] != "budget"}
        for r in range(100):
            if r >= 32 and set(other) == every:
                break
            now = START + r * SLOT
            pages = (30, 12, 30, 6, 45, 30, 3, 30)[r % 8]
            down = {s: rnd.choice(("refused", "failed")) for s in SOURCES if rnd.random() < 0.35}
            if r in (10, 11, 30):
                down = dict.fromkeys(SOURCES, "refused")
            before = json.loads(json.dumps(state)).get("profile", {}).get("sources", {})
            up = [s for s in SOURCES if s not in down and not (before.get(s) or {}).get("nextRetry", 0) > now]
            t, c = slot_run(state, now, pages, down)
            # TrueCar gets one page a run. When another search took it and no other source answers, its limit is kept.
            if up == ["truecar"] and any(k.startswith("truecar") and how == "read" for k, how in t.run["end"].items()) and not c["budget"]["jobs"]["read"]:
                spent += 1
                continue
            state = json.loads(json.dumps(state))
            b = c["budget"]
            if up:
                self.assertGreaterEqual(b["jobs"]["read"], 1, (r, pages, up, b))
                lean += len(up) == 1
            else:
                self.assertEqual(b["jobs"]["read"], 0)
                self.assertIn(b["state"], ("cooling-down", "failed"))
                self.assertEqual(c["reach"], "none")
                self.assertEqual(c["state"], "partial")
                if b["state"] == "cooling-down":
                    cold += 1
                    self.assertGreater(b["nextRetry"], pj.iso(now))
            self.assertEqual(c["jobs"]["planned"], sum(c["jobs"][k] for k in ("read", "failed", "refused", "left")))
            self.assertLessEqual(len([k for k in t.run["plan"] if not k.startswith("craigslist")]), pages + pj.LANE_SPARE)
            self.assertLessEqual(sum(k.startswith("truecar") for k in t.run["plan"]), 1)
            for j in t.all:
                if j["lane"] != "budget" and t.run["end"].get(j["key"]) == "read":
                    other.setdefault(j["key"], r + 1)
        self.assertGreater(cold, 0)
        self.assertGreater(lean, 0)
        self.assertLessEqual(spent, 2)
        # The other searches all got their turn too, with a third of the source visits failing.
        self.assertEqual(set(other), every)
        self.assertGreaterEqual(r, 32)

    def test_every_source_cooling_down_is_said_with_its_next_try(self):
        state = {}
        slot_run(state, START, down=dict.fromkeys(SOURCES, "refused"))
        t, c = slot_run(state, START + HOUR)  # a new slot id isn't needed: the run before ended
        b = c["budget"]
        self.assertEqual((c["jobs"]["planned"], c["worker"], c["reach"], c["state"]), (0, "finished", "none", "partial"))
        self.assertEqual((b["state"], b["nextRetry"], b["next"], b["lastSuccess"]), ("cooling-down", "2027-01-01T06:00:00Z", "2027-01-01T06:00:00Z", None))
        self.assertIn("nothing read: every source of it asked to be left alone, the first one until 2027-01-01 06:00 UTC", t.finish(START + HOUR))

    def test_one_page_read_of_93_isnt_coverage(self):
        t = pj.Turns({}, PLAN, START, 30, "s")
        for n, job in enumerate(t.todo):
            t.read(job, START, 25) if n == 0 else t.failed(job, START, "timed out")
        c = t.coverage(START)
        self.assertEqual((len(t.todo), c["state"], c["worker"], c["reach"]), (93, "partial", "finished", "partial"))
        t = pj.Turns({}, PLAN, START, 30, "s")
        for job in t.todo[:50]:
            t.read(job, START, 25)
        self.assertEqual(t.coverage(START)["worker"], "stopped")  # 43 pages nobody came to

    def test_only_lists_read_to_their_end_are_complete(self):
        for last, want in (("end-unknown-total", "complete"), ("partial", "partial"), (None, "partial")):
            t = pj.Turns({}, PLAN, START, 30, "s")
            for n, job in enumerate(t.todo):
                t.read(job, START, 25, end="complete" if n else last)
            self.assertEqual((t.coverage(START)["state"], t.coverage(START)["reach"]), ("done", want))

    def test_a_try_is_kept_apart_from_a_success(self):
        state = {}
        t = pj.Turns(state, PLAN, START, 30, "s")
        ok, bad, no = t.todo[0], t.todo[1], next(j for j in t.todo if j["site"] == "facebook")
        t.read(ok, START, 5)
        t.failed(bad, START, "VinVerdict didn't save it")
        t.refused(no, START, "HTTP 429")
        m = state["profile"]
        self.assertEqual([j["key"] in m["done"] for j in (ok, bad, no)], [True, False, False])
        self.assertEqual([m["attempted"][j["key"]] for j in (ok, bad, no)], [START] * 3)
        self.assertEqual(next(s for s in t.sources() if s["id"] == "facebook")["lastSuccess"], None)

    def test_the_forecast_is_when_the_last_one_really_comes(self):
        for down in ({}, {"facebook": "refused"}):
            state = {}
            _, c = slot_run(state, START, down=down)
            said, rounds, r = c["round"]["next"], 0, 0
            while not rounds:
                r += 1
                t, c = slot_run(state, START + r * SLOT)
                rounds = t.m.get("rounds", 0)
                self.assertLess(r, 40)
            late = (START + r * SLOT - datetime.fromisoformat(said).timestamp()) / SLOT
            self.assertLessEqual(abs(late), 1 if down else 0, (said, r))
        self.assertEqual(c["round"]["full"], pj.iso(START + r * SLOT))

    def test_a_slow_source_is_forecast_by_its_own_pace(self):
        state = {}
        for r in range(4):
            _, c = slot_run(state, START + r * SLOT, down={"autotrader": "failed"})
        by = {w["id"]: w for w in c["waits"]}
        self.assertEqual((by["autotrader"]["never"], by["autotrader"]["typical"]), (71, None))
        self.assertTrue(by["autotrader"]["next"] is None or by["autotrader"]["next"] > by["truecar"]["next"])
        self.assertEqual(by["craigslist"]["regions"]["never"], 0)
        self.assertEqual(len(pj.Turns(state, PLAN, START + 4 * SLOT, 30, "z").waits(START, all_regions=True)[3]["regions"]["last"]), 63)

    def test_part_of_a_price_is_never_the_price(self):
        for t, want in (("2012 Civic\n$500 down", None), ("2012 Civic $1,500 Down Payment $7,900", 7900), ("Deposit: $300\n2013 Elantra\n$3,200", 3200), ("$199/mo\n$8,995", 8995), ("$250 a month", None),
                        ("2011 Corolla\n$3,900\n$500 down from last week", 3900), ("Price: $3,500 cash", 3500), ("down to $2,900", 2900), ("2014 Sentra $1", None), ("enganche $1000\n$6500", 6500), ("Save $700 $3,400", 3400)):
            self.assertEqual(pj.price_of(t), want if want else float("inf"), t)
        self.assertTrue(pj.part_price("2012 Civic\n$1,500 down", 1500))
        self.assertFalse(pj.part_price("2012 Civic\n$3,900", 3900))
        self.assertFalse(pj.part_price("", 3900))

    def test_cheap_cars_have_places_of_their_own_to_be_opened(self):
        t = pj.Turns({}, PLAN, START, 30, "s")
        t.asks = {"kia|rio||2013": 9000, "honda|civic||2018": 15000, "toyota|camry||2012": 9000}
        job = next(j for j in t.all if j["kind"] == "cl")
        opens = [{"u": f"dear{i:02d}", "price": 9000 + i, "k": "honda|civic||2018"} for i in range(30)]
        opens += [{"u": f"rio{i}", "price": 3500 + i, "k": "kia|rio||2013"} for i in range(5)] + [{"u": "camry", "price": 2500, "k": "toyota|camry||2012"}]
        opens += [{"u": "deposit", "price": 1500, "k": "kia|rio||2013", "part": 1}, {"u": "tiny", "price": 500, "k": "kia|rio||2013"}]
        t.offer(job, opens, START)
        self.assertEqual(t.unpriced([{"u": "none", "t": "2014 Kia Forte\nAlbany"}, {"u": "one", "t": "2014 Kia Forte\n$1"}, {"u": "old", "t": "1999 Kia\n"}, {"u": "rio1", "t": "2013 Kia Rio"}], START), 2)
        got = t.to_open(START, 20, set(), lambda u: u)
        self.assertEqual(len(got), 20)
        self.assertEqual(set(got[:4]), {f"rio{i}" for i in range(4)})  # a fifth of the places, other models than his first
        self.assertIn(got[4], ("none", "one"))
        self.assertEqual(sum(u.startswith("dear") for u in got), 14)  # dearer bargains keep the rest
        self.assertFalse({"deposit", "tiny"} & set(got))
        t.was_opened("rio0")
        self.assertEqual(t.lane(START)["cars"]["opened"], 1)
        self.assertEqual([t.again("rio1", START) for _ in range(3)], [True, True, False])

    def test_its_addresses_and_the_way_without_a_price(self):
        jobs = {j["key"]: j for j in pj.jobs_of(PLAN)}
        t = pj.Turns({}, PLAN, START, 30, "s")
        cl, fb = pj.url_of(t.query(jobs["craigslist|bham|budget"])), pj.url_of(t.query(jobs["facebook|dallas|budget"]))
        self.assertIn("cat=cto", cl)
        self.assertIn("max_price=4000", cl)
        self.assertIn("maxPrice=4000", fb)
        self.assertNotIn("min", "".join(x for x in (cl + fb).lower().split("&") if "price" in x))
        # Hubs start at different models, so one run asks for many.
        self.assertGreater(len({t.query(j)["q"]["id"] for j in jobs.values() if j["key"].startswith("facebook") and j["key"].endswith("budget")}), 10)
        # With no price asked, a car without one is still on the page: every area and every model has such a search.
        free = [j for j in jobs.values() if j["lane"] == "nationwide" and not j["q"].get("minPrice") and not j["q"].get("maxPrice")]
        self.assertEqual(len({j["hub"] for j in free if j["kind"] == "cl"}), 63)
        self.assertTrue(all("price=" not in pj.url_of(t.query(j)).lower() for j in free))

    def test_the_price_it_looks_up_to_can_be_changed(self):
        p = json.loads(json.dumps(PLAN))
        p["budget"]["maxPrice"] = 6000
        for q in p["queries"]:
            if q["id"].endswith("-low"):
                q["maxPrice"] = 6000
        t = pj.Turns({}, p, START, 30, "s")
        self.assertEqual(t.budget["max"], 6000)
        self.assertTrue(all("6000" in pj.url_of(t.query(j)) for j in t.all if j["lane"] == "budget"))
        for bad in ("x", {"maxPrice": "4000"}, {"maxPrice": 4000, "words": "x", "models": [3]}, {"maxPrice": True}):
            self.assertEqual(len(pj.jobs_of({**PLAN, "budget": bad})), 891)


# What VinVerdict sends since 2027-01-02: the owner's own models and nothing else.
HIS = json.loads((Path(__file__).resolve().parent.parent / "src/lib/profile/fixtures/plan-2027-01-02.json").read_text(encoding="utf-8"))
MINE = {"scion ia", "toyota yaris ia", "mazda mazda3", "honda accord", "toyota camry", "honda civic", "toyota corolla", "honda insight", "lexus es"}


class HisCars(unittest.TestCase):
    def test_nothing_but_his_cars_is_asked_for(self):
        for j in pj.jobs_of(HIS):
            for q in j.get("models") or [j["q"]]:
                self.assertIn(q["kind"], ("model", "words"))
                if q["kind"] == "model":
                    self.assertIn(f"{q['make']} {q['model']}".lower(), MINE)
            self.assertNotRegex(pj.url_of(j).lower(), "sedan|audi|bmw|dodge|chevrolet|nissan|hyundai")

    def test_every_one_of_them_on_every_big_site_in_the_first_two_runs(self):
        state, first = {}, set()
        for r in range(2):
            t, c = slot_run(state, START + r * SLOT, pages=1000, profile=HIS)
            first |= {k for k, how in t.run["end"].items() if how == "read"}
            self.assertEqual(c["budget"]["state"], "read")
            if not r:
                # Facebook's first pages are of different models, not one town's whole list.
                face = [j["q"]["id"] for j in t.todo if j["site"] == "facebook" and j["lane"] == "nationwide"]
                self.assertGreater(len(face), 3)
                self.assertEqual(len(set(face)), len(face))
        web = {j["key"] for j in pj.jobs_of(HIS) if j["kind"] == "web"}
        self.assertEqual(len(web), 33)
        self.assertEqual(web - first, set())
        self.assertEqual({r["hub"] for r in HIS["regions"] if r["kind"] == "cl"} - {k.split("|")[1] for k in first if k.startswith("craigslist") and "cars-1" in k}, set())

    def test_every_search_gets_its_turn(self):
        state, seen = {}, set()
        for r in range(8):
            t, _ = slot_run(state, START + r * SLOT, pages=1000, profile=HIS)
            seen |= {k for k, how in t.run["end"].items() if how == "read"}
        self.assertEqual({j["key"] for j in pj.jobs_of(HIS)} - seen, set())

    def test_the_old_line_of_listings_to_open_is_dropped_once(self):
        state = {}
        pj.Turns(state, PLAN, START, 30, "a").m["line"]["https://x/dart"] = {"s": 1, "at": START}
        self.assertIn("https://x/dart", pj.Turns(state, PLAN, START, 30, "b").m["line"])
        t = pj.Turns(state, HIS, START, 30, "c")
        self.assertEqual(t.m["line"], {})
        t.m["line"]["https://x/civic"] = {"s": 1, "at": START}
        self.assertIn("https://x/civic", pj.Turns(state, HIS, START, 30, "d").m["line"])

    def test_a_page_is_opened_for_its_price_only_when_it_names_one_of_them(self):
        t = pj.Turns({}, HIS, START, 30, "s")
        said = {"civic": "2014 Honda Civic LX\nAlbany", "m3": "2016 Mazda 3 i Touring", "es": "2015 Lexus ES300h", "hyb": "2016 Toyota Camry XLE Hybrid", "bare": "HONDA CIVIC\n$4,200",
                "dart": "2014 Dodge Dart\nAlbany", "gas": "2016 Toyota Camry XLE", "es350": "2015 Lexus ES 350", "barecamry": "Toyota Camry\n$4,000"}
        self.assertEqual(t.unpriced([{"u": u, "t": x} for u, x in said.items()], START), 5)
        self.assertEqual(set(t.m["line"]), {"civic", "m3", "es", "hyb", "bare"})

    def test_a_card_a_hybrid_search_gave_without_the_word_gets_its_page_opened_after_the_bargains(self):
        with mock.patch.object(pj, "WIDE_MAIN", WIDE_MAIN):  # each model's own Craigslist search is the circles'
            t = pj.Turns({}, HIS, START, 30, "s")
        job = lambda site, q: next(j for j in t.all if j["site"] == site and j["q"]["id"] == q)  # noqa: E731
        t.m["line"]["bargain"] = {"s": 0.7, "at": START}
        self.assertEqual(t.unsaid(job("craigslist", "toyota-camry-hybrid"), ["a", "b", "bargain"], START), 2)
        self.assertEqual(t.unsaid(job("craigslist", "honda-civic"), ["c"], START), 0)  # a gas car's search: nothing to settle
        self.assertEqual(t.unsaid(job("facebook", "toyota-camry-hybrid"), ["d"], START), 0)
        self.assertEqual(t.to_open(START, 1, set(), lambda u: u), ["bargain"])
        self.assertEqual(set(t.m["line"]), {"bargain", "a", "b"})

    def test_what_each_model_gave_is_counted_by_site(self):
        t = pj.Turns({}, HIS, START, 30, "s")
        for j in t.all:
            if j["key"] == "autotempest|scion-ia":
                t.found(j, 40, 0), t.found(j, 10, 2)
            if j["site"] == "craigslist" and j["q"]["kind"] == "words":
                t.found(j, 100, 50)
        self.assertEqual(t.run["models"], {"autotempest": {"scion-ia": [50, 2]}})

    def test_the_lexus_is_asked_for_by_each_sites_own_name(self):
        by = {j["site"]: pj.url_of(j) for j in pj.jobs_of(HIS) if j["kind"] == "web" and j["q"]["id"] == "lexus-es-hybrid"}
        self.assertIn("/lexus/es-300h/", by["autotrader"])
        self.assertIn("model=ES%20300h&", by["autolist"])


WIDE_MAIN, pj.WIDE_MAIN = pj.WIDE_MAIN, ()  # the other tests count an area's pages; `Wide` has the circles, and plays whole rounds with them


class Wide(unittest.TestCase):
    """Craigslist's 1,000-mile pages: every model in every town, about once a day."""

    def setUp(self):
        p = patch.object(pj, "WIDE_MAIN", WIDE_MAIN)
        p.start()
        self.addCleanup(p.stop)

    def test_every_search_is_read_within_a_few_runs_and_areas_keep_their_turn(self):
        st, now, seen = {}, NOW, set()
        for r in range(8):
            t = pj.Turns(st, PLAN, now, 100_000, pj.slot_of(now))
            for j in list(t.todo):
                t.read(j, now, 20, {"added": min(t.room_now(j), 1)})
                seen.add(j["key"])
            self.assertTrue(r or t.run["end"])
            t.finish(now)
            now += 6 * 3600
        self.assertEqual({j["key"] for j in pj.jobs_of(PLAN)} - seen, set())
        row = next(w for w in pj.Turns(st, PLAN, now, 100_000, "z").waits(now) if w["id"] == "craigslist")
        self.assertEqual(row["regions"]["total"], len({r["hub"] for r in PLAN["regions"] if r["kind"] == "cl"}))

    def test_more_pages_than_room_still_saves_from_the_first(self):
        t = pj.Turns({}, {**PLAN, "room": 100}, NOW, 100_000, "s")
        self.assertGreater(len(t.todo), 100)
        self.assertEqual(t.room_now(t.todo[0]), 1)
        for j in list(t.todo):
            t.read(j, NOW, 50, {"added": t.room_now(j)})
        self.assertGreaterEqual(t.room, 0)

    def test_little_room_still_reaches_every_kind_of_page(self):
        for room in (40, 100, 350, 400):
            t = pj.Turns({}, {**PLAN, "room": room}, NOW, 100_000, "s")
            got = {}
            for j in list(t.todo):
                n = min(5, t.room_now(j))
                got[t._kind(j)] = got.get(t._kind(j), 0) + n
                t.read(j, NOW, 50, {"added": n})
            self.assertEqual(set(got), {"wide", "budget", "cl", "fb", "web"})
            self.assertGreaterEqual(min(got.values()), min(3, room // 8), (room, got))
            self.assertLessEqual(sum(got.values()), room)

    def test_a_site_that_refused_keeps_no_room(self):
        t = pj.Turns({}, {**PLAN, "room": 100}, NOW, 100_000, "s")
        wide, face = next(j for j in t.todo if j["hub"] in pj.WIDE), next(j for j in t.todo if j["site"] == "facebook" and j["lane"] != "budget")
        t.read(wide, NOW, 50, {"added": 20})
        t.room = 64  # all that's left is what the four other kinds keep
        left = next(j for j in t.todo if j["hub"] in pj.WIDE and j["key"] not in t.run["end"])
        self.assertEqual(t.room_now(left), 0)
        t.refused(face, NOW, "HTTP 403")
        self.assertEqual(t.room_now(left), 1)

    def test_lists_cut_by_years_are_spread_over_the_day(self):
        splits = {j["base"]: [[2010, 2012], [2013, 2015], [2016, 2018], [2019, 2028]] for j in pj.jobs_of(PLAN) if j["hub"] in pj.WIDE}
        t = pj.Turns({}, PLAN, NOW, 100_000, "s")
        t.all = pj.jobs_of(PLAN, splits)
        n = sum(j["hub"] in pj.WIDE for j in t.all)
        mine = [j for j in t.pick(NOW) if j["hub"] in pj.WIDE]
        self.assertGreater(n, 1000)
        self.assertLess(len(mine), n / 2)

    def test_a_refusal_in_the_middle_leaves_the_rest_first_in_line(self):
        st = {}
        t = pj.Turns(st, PLAN, NOW, 100_000, pj.slot_of(NOW))
        for j in t.todo[:10]:
            t.read(j, NOW, 20)
        rest = {j["key"] for j in t.todo[10:] if j["hub"] in pj.WIDE}
        t.refused(t.todo[10], NOW, "HTTP 403")
        t.finish(NOW)
        later = NOW + 48 * 3600
        again = [j["key"] for j in pj.Turns(st, PLAN, later, 100_000, pj.slot_of(later)).todo]
        self.assertLessEqual(rest - {t.todo[10]["key"]}, set(again[:len(rest) + 10]))

    def test_every_model_around_every_circle_and_no_state_called_covered(self):
        jobs = [j for j in pj.jobs_of(PLAN) if j["hub"] in pj.WIDE]
        models = [q for q in pj.queries_of(PLAN) if q["kind"] == "model"]
        self.assertTrue(models)
        for hub in pj.WIDE_MAIN:
            self.assertEqual({j["q"]["id"] for j in jobs if j["hub"] == hub and j["q"]["kind"] == "model"}, {q["id"] for q in models})
        self.assertFalse(any(j["states"] for j in jobs))
        u = urllib.parse.urlsplit(pj.url_of(next(j for j in jobs if j["hub"] == "wideeast" and j["q"]["kind"] == "model")))
        q = dict(urllib.parse.parse_qsl(u.query))
        self.assertEqual((u.path, q["postal"], q["search_distance"]), ("/search/area/philadelphia", "19103", "1000"))
        self.assertTrue(q["query"])

    def test_words_name_the_make_only_where_the_model_says_too_little(self):
        w = lambda make, model, hybrid=None: pj.cl_words({"make": make, "model": model, "hybrid": hybrid})  # noqa: E731
        self.assertEqual([w("Honda", "Civic"), w("Toyota", "Camry", True), w("Audi", "A4"), w("BMW", "3 Series")], ["Civic", "Camry hybrid", "Audi A4", "BMW 3 Series"])

    def test_they_go_first_and_come_back_after_twenty_hours(self):
        st = {}
        t = pj.Turns(st, PLAN, NOW, 100_000, pj.slot_of(NOW))
        n = sum(j["hub"] in pj.WIDE for j in t.all)
        self.assertTrue(all(j["hub"] in pj.WIDE for j in t.todo[:n]))
        areas = sum(j["kind"] == "cl" and j["hub"] not in pj.WIDE for j in t.todo)
        self.assertEqual(areas, len({j["hub"] for j in t.all if j["kind"] == "cl" and j["hub"] not in pj.WIDE}))
        for j in list(t.todo):
            t.read(j, NOW, 20)
        t.finish(NOW)
        again = lambda h: sum(j["hub"] in pj.WIDE for j in pj.Turns(st, PLAN, NOW + h * 3600, 100_000, pj.slot_of(NOW + h * 3600)).todo)  # noqa: E731
        self.assertEqual((again(6), again(24)), (0, n))


class Bears(unittest.TestCase):
    """No fixed number: what a site answers to the end doubles, what it refuses halves, until every search is read."""

    def run_it(self, st, now, refuse=None, after=3):
        t = pj.Turns(st, PLAN, now, 100_000, pj.slot_of(now))
        n = 0
        shut = False
        for j in list(t.todo):
            if j["site"] == refuse:
                n += 1
                if shut:
                    continue
                if n > after:
                    t.refused(j, now, "HTTP 403")
                    shut = True
                    continue
            t.read(j, now, 20)
        t.finish(now)
        return t.todo

    def count(self, todo, site):
        return sum(j["site"] == site for j in todo)

    def test_it_grows_until_a_run_reads_everything_due(self):
        st, now, seen = {}, NOW, set()
        for k in range(8):
            todo = self.run_it(st, now)
            hubs = len({j["hub"] for j in todo if j["site"] == "craigslist"})
            self.assertEqual(len({j["key"] for j in todo}), len(todo))
            if k == 0:
                self.assertEqual(self.count(todo, "craigslist"), hubs)
                self.assertEqual(len({j["hub"] for j in todo[:hubs]}), hubs)
            seen |= {j["key"] for j in todo}
            now += 6 * 3600
            if len(seen) >= len([j for j in pj.jobs_of(PLAN) if j["site"] not in pj.SITE_LIMIT]):
                break
        self.assertLessEqual(k + 1, 5)  # it was 12 runs

    def test_a_run_its_time_cut_short_plans_less_next_time(self):
        """Or the market pages, which come last, would never be read again once the nationwide list fills a run."""
        st = {}
        t = pj.Turns(st, PLAN, NOW, 100_000, pj.slot_of(NOW))
        mine = [j for j in t.todo if j["site"] == "autotrader"]
        for j in mine[:len(mine) // 2]:
            t.read(j, NOW, 20)
        t.finish(NOW)
        self.assertEqual(st["profile"]["bears"]["autotrader"], len(mine) // 2)

    def test_every_search_gets_its_turn_even_at_a_site_with_one_page_a_run(self):
        """With no page limit, two cheap TrueCar searches took turns at its only page and two others were never read."""
        st, now, seen = {}, NOW, set()
        for _ in range(8):
            seen |= {j["key"] for j in self.run_it(st, now)}
            now += 6 * 3600
        self.assertEqual({j["key"] for j in pj.jobs_of(PLAN)} - seen, set())

    def test_a_refusal_halves_that_site_and_no_other(self):
        st, now = {}, NOW
        for _ in range(3):
            self.run_it(st, now)
            now += 6 * 3600
        before = dict(st["profile"]["bears"])
        self.run_it(st, now + 20 * 3600, refuse="autotrader", after=1)
        after = st["profile"]["bears"]
        self.assertEqual(after["autotrader"], max(1, before["autotrader"] // 2))
        self.assertGreaterEqual(after["facebook"], before["facebook"])

    def test_odd_memory_starts_over(self):
        for odd in (None, "9", True):
            t = pj.Turns({"profile": {"bears": {"craigslist": odd, "facebook": odd}}}, PLAN, NOW)
            self.assertEqual((t.cl_each(), t.site_most("facebook"), t.site_most("truecar")), (1, pj.SITE_START, 1))

if __name__ == "__main__":
    unittest.main()
