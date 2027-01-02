"""
The offline audit on the PC (--audit): off unless he turns it on, at most once a day, never called passed when it didn't
run to its end. Offline: nothing is run here, the audit's own command is a stand-in.

Run: .venv\\Scripts\\python -I tools/test_audit_option.py
"""
import io
import os
import subprocess
import sys
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

os.environ["VV_COLLECTOR_HOME"] = tempfile.mkdtemp(prefix="vv-collector-test-")
sys.path.insert(0, str(Path(__file__).resolve().parent))
import offline  # noqa: E402,F401  (no test reaches the internet)
import auto_collect as ac  # noqa: E402

NOW = 1_800_000_000.0


def quiet(f, *a):
    out = io.StringIO()
    with redirect_stdout(out):
        code = f(*a)
    return code, out.getvalue()


class AuditOption(unittest.TestCase):
    def test_off_until_turned_on(self):
        self.assertFalse(ac.audit_due({"key": "x"}, None, NOW))
        self.assertFalse(ac.audit_due(None, None, NOW))
        self.assertFalse(ac.audit_due({"audit_daily": "yes"}, None, NOW))

    def test_once_a_day(self):
        on = {"audit_daily": True}
        self.assertTrue(ac.audit_due(on, None, NOW))
        self.assertFalse(ac.audit_due(on, {"at": NOW - 6 * 3600}, NOW))
        self.assertTrue(ac.audit_due(on, {"at": NOW - 24 * 3600}, NOW))

    def test_on_and_off_keep_the_rest_of_the_settings(self):
        ac.save(ac.CONFIG, {"key": "k", "phone": "p"})
        quiet(ac.audit_setup, "on")
        self.assertEqual(ac.load(ac.CONFIG, None), {"key": "k", "phone": "p", "audit_daily": True})
        quiet(ac.audit_setup, "off")
        self.assertIs(ac.load(ac.CONFIG, None)["audit_daily"], False)

    def said(self, code, out):
        with patch.object(ac.subprocess, "run", return_value=subprocess.CompletedProcess([], code, out, "")), patch.object(Path, "exists", return_value=True):
            return quiet(ac.audit, NOW)

    def test_a_pass_needs_its_own_count(self):
        self.assertEqual(self.said(0, "      Tests  522 passed (522)\n")[0], 0)
        self.assertEqual(ac.load(ac.AUDIT, None)["passed"], 522)
        self.assertEqual(self.said(0, "")[0], 1)
        self.assertFalse(ac.load(ac.AUDIT, None)["ok"])

    def test_a_failure_is_named(self):
        code, text = self.said(1, " FAIL  src/a.test.ts > board > a taxi is no pick\n      Tests  1 failed | 9 passed (10)\n")
        self.assertEqual(code, 1)
        self.assertIn("a taxi is no pick", text)

    def test_not_finishing_is_not_a_result(self):
        with patch.object(ac.subprocess, "run", side_effect=subprocess.TimeoutExpired("x", 1)), patch.object(Path, "exists", return_value=True):
            code, text = quiet(ac.audit, NOW)
        self.assertEqual(code, 2)
        self.assertIn("didn't finish", text)


if __name__ == "__main__":
    unittest.main()
