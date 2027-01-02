"""
The log audit counts the lines the collector really prints. The sample lines are made up in the collector's own format
(tools/auto_collect.py, tools/profile_jobs.py). Offline.

Run: .venv\\Scripts\\python -I tools/test_audit_search_logs.py
"""
import io
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import audit_search_logs as al  # noqa: E402
import profile_jobs as pj  # noqa: E402

LOG = """\
Camry Hybrid 2013–2020, up to $15,000 (My rules): dealers and private sellers: skipped (searched in the last 20 hours)
Accord Hybrid 2014 and newer, up to $15,000 (My rules): dealers and private sellers: 101 of the cheapest 150 fit (4 new). Left out: 48 not stated as a hybrid.
Nationwide search for the 2027-01-02T00Z slot: 93 pages of 891 searches, the ones that waited longest first.
  Craigslist denver: 120 on the page, 3 name the Camry
Camry Hybrid 2013–2020, up to $15,000 (My rules): Craigslist denver: 3 read, 2 fit, 1 new
Camry Hybrid 2013–2020, up to $15,000 (My rules): Web truecar: blocked by the site's bot check; trying it again at the end of the run
Accord Hybrid 2014 and newer, up to $15,000 (My rules): Facebook miami: 24 read, 1 fit, 0 new (Facebook is logged out)
Accord Hybrid 2014 and newer, up to $15,000 (My rules): miami: skipped (Page.goto: Timeout 45000ms exceeded.
Nationwide search: Craigslist denver sedan-low: 40 read, 12 fit, 9 new, 2 over this run's room
Nationwide search: Autolist us sedan-hybrid-low: 20 read, 4 fit, 1 new
Nationwide search: Craigslist denver toyota-camry: 8 read, 8 fit, 8 new
Market: Accord Hybrid: Market sampler: Web autotempest $10k-$14k (57 kept, 5 new): 69 read
Market: Camry Hybrid: Market sampler: Facebook seattle $18k-up (2 kept, 1 new): 24 read
Camry Hybrid 2013–2020, up to $15,000 (My rules): Web truecar: blocked by the site's bot check; still blocked when tried again
1 refused page(s) not opened: Lens isn't loaded in Chrome on this PC (extension/README.md, Install), so opening them would add nothing to Auto search.
  Couldn't check: https://www.cars.com/vehicledetail/1/ (a bot check); the car stays
Done: 12 new listings, 0 new good or great deals, 6 new cars in the market table.
"""


class Lines(unittest.TestCase):
    def setUp(self):
        self.sites = {}
        self.r = al.read_log(LOG, self.sites)

    def test_each_kind_of_page_line_goes_to_its_lane(self):
        self.assertEqual(self.sites, {
            ("dealers", "marketcheck"): [1, 150, 101, 4], ("Camry", "craigslist"): [1, 3, 2, 1], ("Accord", "facebook"): [1, 24, 1, 0], ("low band", "craigslist"): [1, 40, 12, 9], ("low band", "autolist"): [1, 20, 4, 1],
            ("other national", "craigslist"): [1, 8, 8, 8], ("market table", "autotempest"): [1, 69, 57, 5], ("market table", "facebook"): [1, 24, 2, 1]})

    def test_a_page_refused_twice_is_one_page(self):
        self.assertEqual((self.r["n"]["refused"], self.r["n"]["refusal lines"], self.r["n"]["skipped"]), (1, 4, 1))

    def test_slot_and_end(self):
        self.assertEqual((self.r["nation"], self.r["pages"], self.r["ended"]), ("2027-01-02T00Z", "?", True))
        self.assertFalse(al.read_log("Traceback (most recent call last):", {})["ended"])

    def test_the_nationwide_line_profile_jobs_really_writes(self):
        t = pj.Turns({}, {"queries": [], "regions": []}, 1798761600, 30, "2027-01-01T00Z")
        self.assertEqual(al.read_log(t.finish(1798761700), {})["pages"], "0/0")


class Folder(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.local = Path(tmp.name)
        self.store = self.local / "Packages" / "PythonSoftwareFoundation.Python.3.11_x" / "LocalCache" / "Local" / "VinVerdict"
        self.env = {"LOCALAPPDATA": str(self.local)}

    def put(self, home, *names, text=LOG, **how):
        (home / "runs").mkdir(parents=True, exist_ok=True)
        for n in names:
            (home / "runs" / f"{n}.log").write_bytes(text.encode(how.get("encoding", "utf-8")))

    def test_the_store_copy_is_found_when_the_plain_folder_has_no_runs(self):
        (self.local / "VinVerdict").mkdir()
        self.put(self.store, "2027-01-01_1900")
        self.assertEqual(al.find_home(al.spots(self.env)), self.store)

    def test_the_folder_with_the_newest_run_wins(self):
        self.put(self.store, "2026-12-01_1900")
        self.put(self.local / "VinVerdict", "2027-01-01_1900")
        self.assertEqual(al.find_home(al.spots(self.env)), self.local / "VinVerdict")

    def test_nothing_found_says_where_it_looked_and_claims_nothing(self):
        places = al.spots(self.env)
        text = al.report(al.find_home(places), places)
        self.assertIn("No matching logs. Looked in:", text)
        self.assertIn("(0 run logs)", text)
        self.assertIn("says nothing about whether searches ran", text)

    def test_only_a_last_run_log(self):
        (self.local / "VinVerdict").mkdir()
        (self.local / "VinVerdict" / "last-run.log").write_text(LOG, encoding="utf-8")
        places = al.spots(self.env)
        self.assertIn("Only the last run's log", al.report(al.find_home(places), places))

    def test_slots_with_no_run_are_named_and_utf16_reads(self):
        self.put(self.store, "2027-01-01_0101", "2027-01-01_1900", encoding="utf-16")
        text = al.report(self.store, [self.store])
        self.assertIn("With a run: 2. With no run log: 2", text)
        self.assertEqual(text.count("|yes|"), 2)
        self.assertNotIn("$15,000", text)
        self.assertNotIn("vehicledetail", text)

    def test_his_windows_name_is_left_out(self):
        self.assertEqual(al.said(self.store, self.env)[:14], "%LOCALAPPDATA%")

    def test_the_command(self):
        self.put(self.store, "2027-01-01_1900")
        out = io.StringIO()
        with redirect_stdout(out):
            self.assertEqual(al.main([str(self.store)]), 0)
        self.assertIn("|low band|craigslist|1|40|12|9|", out.getvalue())


if __name__ == "__main__":
    unittest.main()
