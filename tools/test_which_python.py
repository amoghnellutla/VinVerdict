"""The scheduled run's Python: never one without Playwright (the 7 AM run of 2026-12-31 stopped on Windows' own)."""
import io
import sys
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parent))
import offline  # noqa: E402,F401  (no test reaches the internet)
import auto_collect as ac  # noqa: E402

VENV = Path("C:/VinVerdict/.venv/Scripts/python.exe")


class WhichPython(unittest.TestCase):
    def test_a_python_without_playwright_gives_way_to_the_projects_own(self):
        with mock.patch.object(ac, "has_playwright", lambda: False), mock.patch.object(ac, "own_python", lambda: VENV), mock.patch.object(Path, "exists", lambda p: True):
            self.assertEqual(Path(ac.windowless_python()), VENV.with_name("pythonw.exe"))

    def test_a_python_that_has_it_is_kept(self):
        with mock.patch.object(ac, "has_playwright", lambda: True), mock.patch.object(ac, "own_python", lambda: VENV):
            self.assertEqual(Path(ac.windowless_python()).parent, Path(sys.executable).parent)

    def test_nothing_is_scheduled_on_a_python_that_cannot_search(self):
        out = io.StringIO()
        with mock.patch.object(ac, "has_playwright", lambda: False), mock.patch.object(ac, "own_python", lambda: None), mock.patch.object(ac.os, "name", "nt"), \
                mock.patch.object(ac.subprocess, "run", side_effect=AssertionError("scheduled")), redirect_stdout(out):
            self.assertEqual(ac.schedule(True), 1)
        self.assertIn("no Playwright", out.getvalue())

    def test_a_run_on_the_wrong_python_goes_on_with_the_right_one_once(self):
        with mock.patch.object(ac, "has_playwright", lambda: False), mock.patch.object(ac, "own_python", lambda: VENV), mock.patch.object(sys, "argv", ["auto_collect.py", "--ask"]), \
                mock.patch.object(ac.subprocess, "call", return_value=0) as call, mock.patch.object(ac, "lock_after_read", side_effect=AssertionError("ran here")):
            self.assertEqual(ac.main(), 0)
        self.assertEqual(call.call_args.args[0][-1], "--ask")
        self.assertEqual(call.call_count, 1)


if __name__ == "__main__":
    unittest.main()
