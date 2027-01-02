"""
What the archived run logs on his PC say each search really did. Read-only: no network, and no settings or state file is opened.

  python tools/audit_search_logs.py > coverage-before.md        the collector's own folder, found by itself
  python tools/audit_search_logs.py "<folder>"                  another one (the folder that holds runs\\)

It reads the lines tools/auto_collect.py and tools/profile_jobs.py print (format of 81221d8 and later). A line that isn't there is
unknown, never zero. Names and links from the listings are never printed, only counts.
"""
import os
import re
import sys
import time
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

NEWEST = 28
SITES = r"truecar|craigslist|facebook|autolist|autotrader|autotempest|carvana|offerup|carmax"
SEARCH_LINE = re.compile(r": (\d+) read, (\d+) fit, (\d+) new")
MARKET_LINE = re.compile(r"Market sampler: (Web|Facebook|Craigslist) (\S+) .*?\((\d+) kept, (\d+) new\): (\d+) read")
DEALER_LINE = re.compile(r"dealers and private sellers: (\d+) of the cheapest (\d+) fit \((\d+) new\)")
# Any line that speaks of a refusal: one page can have two (when it's refused, and when it's tried again).
REFUSAL = re.compile(r"refused|bot check|asked to log in|HTTP (?:403|429)|blocked", re.I)
# A search page that stayed refused at the end of its run, once per page.
STILL_REFUSED = re.compile(r"blocked by the site's bot check; (?:still blocked when tried again|skipping)")
SKIPPED_PAGE = re.compile(r"(?<!private sellers): skipped \(")


def spots(env=os.environ) -> list[Path]:
    """Where the collector's folder can be. Python from the Microsoft Store keeps its own copy of %LOCALAPPDATA%, which
    another Python doesn't see (on_disk in auto_collect.py)."""
    if env.get("VV_COLLECTOR_HOME"):
        return [Path(env["VV_COLLECTOR_HOME"])]
    local = Path(env.get("LOCALAPPDATA") or Path.home())
    return [local / "VinVerdict", *sorted((local / "Packages").glob("PythonSoftwareFoundation.Python.*/LocalCache/Local/VinVerdict"))]


def logs_in(home: Path) -> list[Path]:
    return sorted((home / "runs").glob("????-??-??_????.log"))


def find_home(places: list[Path]) -> Path | None:
    """The folder with the newest run log; without any, one that has at least the last run's."""
    best = max((p for p in places if logs_in(p)), key=lambda p: logs_in(p)[-1].name, default=None)
    return best or next((p for p in places if (p / "last-run.log").is_file()), None)


def said(path: Path, env=os.environ) -> str:
    """A folder without his Windows name in it."""
    text = str(path)
    for name in ("LOCALAPPDATA", "USERPROFILE"):
        if env.get(name) and text.lower().startswith(env[name].lower()):
            return f"%{name}%{text[len(env[name]):]}"
    return text


def read_text(path: Path) -> str:
    data = path.read_bytes()
    return data.decode("utf-16" if data.startswith((b"\xff\xfe", b"\xfe\xff")) else "utf-8-sig", errors="replace")


def slot_from(stem: str) -> datetime | None:
    """The 6-hour slot (UTC) a log's name falls in. The name is this PC's clock, so it's right only on a PC in the same time zone."""
    try:
        t = time.mktime(time.strptime(stem, "%Y-%m-%d_%H%M"))
    except (ValueError, OverflowError):
        return None
    return datetime.fromtimestamp(t // 21600 * 21600, timezone.utc)


def name_of(slot: datetime) -> str:
    return f"{slot:%Y-%m-%dT%H}Z"


def lane_of(head: str) -> str:
    if "Nationwide search: " in head:
        return "low band" if re.search(r"\bsedan(?:-hybrid)?-low\b", head) else "other national"
    if re.search(r"\baccord\b", head, re.I):
        return "Accord"
    return "Camry" if re.search(r"\bcamry\b", head, re.I) else "other"


def read_log(text: str, sites: dict) -> dict:
    """One run's counts; `sites` gathers (lane, site) -> [page lines, read, fit, new] over every run."""
    n: Counter = Counter()
    for line in text.splitlines():
        if REFUSAL.search(line):
            n["refusal lines"] += 1
        if STILL_REFUSED.search(line):
            n["refused"] += 1
        if SKIPPED_PAGE.search(line):
            n["skipped"] += 1
        m, market, dealers = SEARCH_LINE.search(line), MARKET_LINE.search(line), DEALER_LINE.search(line)
        if m:
            head = line[:m.start()]
            lane, counts = lane_of(head), [int(x) for x in m.groups()]
            site = re.search(rf"\b({SITES})\b", head, re.I)
            site = site[1].lower() if site else "unknown"
        elif market:
            kind, name, *nums = market.groups()
            lane, site, counts = "market table", (name if kind == "Web" else kind).lower(), [int(nums[2]), int(nums[0]), int(nums[1])]
        elif dealers:
            lane, site, counts = "dealers", "marketcheck", [int(dealers[2]), int(dealers[1]), int(dealers[3])]
        else:
            continue
        n[lane] += 1
        row = sites.setdefault((lane, site), [0] * 4)
        for i, x in enumerate([1, *counts]):
            row[i] += x
    slot = re.search(r"Nationwide search for the (\d{4}-\d\d-\d\dT\d\dZ) slot", text)
    end = re.search(r"Nationwide search: (\d+) of (\d+) pages read", text)
    return {"n": n, "nation": slot[1] if slot else None, "pages": f"{end[1]}/{end[2]}" if end else "?", "ended": bool(re.search(r"Done: \d+ new listings", text))}


def table(rows: list[list]) -> str:
    head, *rest = rows
    return "\n".join("|" + "|".join(str(x) for x in r) + "|" for r in [head, ["---"] * len(head), *rest])


def report(home: Path | None, places: list[Path], newest: int = NEWEST) -> str:
    out = ["# AutoSearch evidence from archived PC logs", ""]
    looked = "; ".join(f"{said(p)} ({len(logs_in(p))} run logs)" for p in places) or "nowhere"
    if home is None:
        return "\n".join([*out, f"No matching logs. Looked in: {looked}.", "Check the scheduled task's user, the collector's folder (VV_COLLECTOR_HOME), and the cloud worker. This says nothing about whether searches ran."])
    paths = logs_in(home)[-newest:]
    kind = f"The newest {len(paths)} archived runs"
    if not paths:
        paths, kind = [home / "last-run.log"], "Only the last run's log: no archived run was found"
    out += [f"{kind}, from {said(home)}. Looked in: {looked}.",
            "Cards can repeat from page to page. \"Fit\" is the collector's word: not a finished comparison or history check. A line that isn't there is unknown, not zero.", ""]
    sites: dict = {}
    nation: Counter = Counter()
    slots: Counter = Counter()
    rows = [["Archive (PC time)", "UTC slot by its start", "Nationwide slot", "Nationwide jobs read/planned", "$4k job lines", "Accord page lines", "Camry page lines", "Market page lines", "Pages still refused", "Pages skipped on an error", "Refusal lines", "Run end seen"]]
    for p in paths:
        at = slot_from(p.stem)
        if at:
            slots[at] += 1
        try:
            r = read_log(read_text(p), sites)
        except OSError:
            rows.append([p.stem, name_of(at) if at else "?", *["unreadable"] * 10])
            continue
        if r["nation"]:
            nation[r["nation"]] += 1
        n = r["n"]
        rows.append([p.stem, name_of(at) if at else "?", r["nation"] or "?", r["pages"], n["low band"], n["Accord"], n["Camry"], n["market table"], n["refused"], n["skipped"], n["refusal lines"], "yes" if r["ended"] else "no"])
    out += [table(rows), "", table([["Lane", "Site", "Page lines", "Read", "Fit", "New"], *[[*k, *v] for k, v in sorted(sites.items())]]), ""]
    out.append(f"Nationwide slots started: {len(nation)}. Started again: {sum(nation.values()) - len(nation)}.")
    if len(slots) > 1:
        first, last = min(slots), max(slots)
        every = [datetime.fromtimestamp(t, timezone.utc) for t in range(int(first.timestamp()), int(last.timestamp()) + 1, 21600)]
        gone = [name_of(s) for s in every if s not in slots]
        out.append(f"6-hour slots from {name_of(first)} to {name_of(last)}: {len(every)}. With a run: {len(slots)}. With no run log: {len(gone)}{' (' + ', '.join(gone) + ')' if gone else ''}. More than one run: {sum(1 for c in slots.values() if c > 1)}.")
    out += ["", "How to read it:",
            "- No nationwide line means no evidence of that search in these logs. A search that's switched off prints nothing, so look at the saved searches before saying which it is.",
            "- \"$4k job lines\" are the sedan-low and sedan-hybrid-low searches only. Other searches may return cheap cars too.",
            "- A page refused and tried again prints two refusal lines; \"Pages still refused\" counts it once. Refusal lines also count listings that couldn't be opened and summary lines.",
            "- Craigslist's \"Read\" counts only the cards that name the model; the line above each in the log has the whole page's count.",
            "- A slot with no run log may have been skipped or snoozed by hand (runs\\asked.log) or the PC was off. The logs can't say how many cars a site had, how many different cars were seen, or which were compared."]
    return "\n".join(out)


def main(argv: list[str]) -> int:
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except AttributeError:
        pass
    places = [Path(argv[0])] if argv else spots()
    print(report(find_home(places), places))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
