"""
Offline tests of the collector's history-section reader, run in a real browser on made-up pages: the reader is
JavaScript kept in a Python string, and until Dec 24, 2026 a backspace character in it (Python's \\b) meant it could
never find a section, while every test of the Python around it passed. The browser tests are skipped where Playwright or
its browser isn't installed; the first test always runs.
Run: .venv\\Scripts\\python -I -m unittest discover -s tools -p "test_*.py"
"""
import ast
import re
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import offline  # noqa: E402,F401  (no test reaches the internet)
import auto_collect as ac  # noqa: E402

URL = "https://www.truecar.com/used-cars-for-sale/listing/4T1BD1FK9GU912345/2016-toyota-camry/"
SECTION = """<section><h2>Vehicle history</h2><ul><li>4 Accidents</li><li>2 Owners</li><li>Personal use</li><li>Clean title</li></ul>
<p>¹Vehicle history data provided by Autocheck on 10/24/2026.</p></section>"""
PAGE = "<main><h1>2016 Toyota Camry Hybrid LE</h1><nav><a href='#'>Overview</a> <a href='#'>History</a></nav><p>$12,495</p>{}</main>"


class Strings(unittest.TestCase):
    def test_no_script_holds_a_control_character(self):
        src = Path(ac.__file__).read_text(encoding="utf-8")
        bad = [n.lineno for n in ast.walk(ast.parse(src)) if isinstance(n, ast.Constant) and isinstance(n.value, str) and re.search("[\x07\x08\x0b\x0c]", n.value)]
        self.assertEqual(bad, [], "a regular expression in a plain string: make it a raw one")


class InABrowser(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        try:
            from playwright.sync_api import sync_playwright
            cls.pw = sync_playwright().start()
        except Exception as e:
            raise unittest.SkipTest(f"Playwright isn't installed: {str(e)[:60]}")
        try:
            cls.browser = cls.pw.chromium.launch()
        except Exception as e:
            cls.pw.stop()
            raise unittest.SkipTest(f"no browser: {str(e)[:60]}")
        cls.page = cls.browser.new_page()

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()

    def read(self, body: str, url: str = URL) -> str:
        self.page.set_content(PAGE.format(body))
        return ac.read_history(self.page, lambda ms: None, url)

    def test_reads_the_section(self):
        got = self.read(SECTION)
        for x in ("4 Accidents", "2 Owners", "Personal use", "Clean title", "Autocheck on 10/24/2026"):
            self.assertIn(x, got)
        self.assertTrue(ac.with_history(got, "page").startswith(ac.HISTORY_START))

    def test_a_section_headed_history(self):
        self.assertIn("4 Accidents", self.read(SECTION.replace("Vehicle history</h2>", "History</h2>")))

    def test_no_section_is_nothing_read(self):
        self.assertEqual(self.read("<p>No accidents! Clean Carfax!</p>"), "")
        self.assertEqual(self.read("<section><h2>Historic downtown dealer</h2><p>Family owned since 1962, no accidents ever.</p></section>"), "")

    def test_only_on_a_site_with_one(self):
        self.assertEqual(self.read(SECTION, "https://www.facebook.com/marketplace/item/1/"), "")


if __name__ == "__main__":
    unittest.main()
