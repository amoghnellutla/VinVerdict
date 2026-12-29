"""Builds src/lib/profile/epa.json: the official combined MPG of every 2010+ passenger car, by variant.

Source: the free bulk file of FuelEconomy.gov (EPA and the Department of Energy), no key, one download:
https://www.fueleconomy.gov/feg/epadata/vehicles.csv.zip

Run (from the repo root):  python -I tools/build_sedans.py [path to an already downloaded vehicles.csv.zip]

While the site is down, the Internet Archive's copy of that same file can be given as the path (address with "id_", so it's
the bytes EPA served): check its SHA-1 against the archive's own index first. `made` in the output is the day EPA made the file.

Numbers are copied as published (`comb08`, the whole number on the window sticker), never worked out or rounded. Cars
under 30 MPG are kept too, so "29" is a known answer and not a missing one. The size class is EPA's: it doesn't say
whether a car is a sedan or a hatchback, so nothing here does either.
"""
import csv
import io
import json
import os
import sys
import urllib.request
import zipfile

URL = "https://www.fueleconomy.gov/feg/epadata/vehicles.csv.zip"
FIRST_YEAR = 2010
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, "src", "lib", "profile", "epa.json")
CACHE = os.path.join(ROOT, ".tmp", "epa", "vehicles.csv.zip")
CLASSES = [
    "Two Seaters", "Minicompact Cars", "Subcompact Cars", "Compact Cars", "Midsize Cars", "Large Cars",
    "Small Station Wagons", "Midsize Station Wagons", "Midsize-Large Station Wagons",
]
NEEDED = ["id", "year", "make", "model", "baseModel", "trany", "drive", "displ", "cylinders", "fuelType1", "atvType", "comb08", "VClass"]
# What `trans` in a row means: conventional or dual-clutch automatic, continuously variable, manual, not stated.
AUTO, CVT, MANUAL, UNKNOWN = "A", "C", "M", "?"


def trans_kind(trany):
    """EPA's own words: "Automatic 4-spd", "Automatic (S6)", "Automatic (AM-S7)" (automated manual, no clutch pedal),
    "Automatic (variable gear ratios)" and "Automatic (AV-S6)" (continuously variable), "Manual 5-spd"."""
    t = (trany or "").strip().lower()
    if t.startswith("manual"):
        return MANUAL
    if t.startswith("auto"):
        return CVT if "variable" in t or "(av" in t else AUTO
    return UNKNOWN


def hybrid_kind(atv, fuel):
    a = (atv or "").strip().lower()
    if a == "hybrid":
        return "hybrid"
    if a == "plug-in hybrid":
        return "plugin"
    if a in ("ev", "fcv") or fuel.strip().lower() in ("electricity", "hydrogen"):
        return "electric"
    return ""


def drive_kind(drive):
    d = (drive or "").lower()
    if "4-wheel" in d or "all-wheel" in d or "4wd" in d or "awd" in d:
        return "4"
    if "front" in d:
        return "F"
    if "rear" in d:
        return "R"
    return "2" if "2-wheel" in d else "?"


def number(s):
    try:
        n = float(s)
        return n if n > 0 else None
    except (TypeError, ValueError):
        return None


def convert(rows):
    """rows: dicts of the CSV. Returns the JSON object. A row without a whole published combined number stops the build."""
    cars = {}
    n = 0
    for r in rows:
        year = int(r["year"])
        if year < FIRST_YEAR or r["VClass"] not in CLASSES:
            continue
        raw = r["comb08"].strip()
        if not raw.isdigit() or not 1 <= int(raw) <= 300:
            raise ValueError(f"vehicle {r['id']}: combined MPG {raw!r} isn't a whole number")
        kind = hybrid_kind(r["atvType"], r["fuelType1"])
        fuel = r["fuelType1"].strip()
        displ, cyl = number(r["displ"]), number(r["cylinders"])
        row = [
            int(r["id"]), r["trany"].strip(), trans_kind(r["trany"]), drive_kind(r["drive"]), displ,
            int(cyl) if cyl else None, fuel, kind, int(raw), CLASSES.index(r["VClass"]), r.get("baseModel", "").strip(),
        ]
        cars.setdefault(r["make"].strip(), {}).setdefault(r["model"].strip(), {}).setdefault(str(year), []).append(row)
        n += 1
    # Repeated words are written once and pointed at, so the file stays small.
    words, at = [], {}

    def ref(s):
        if s not in at:
            at[s] = len(words)
            words.append(s)
        return at[s]

    out = {}
    for make in sorted(cars):
        out[make] = {}
        for model in sorted(cars[make]):
            years = cars[make][model]
            out[make][model] = {
                y: [[v[0], ref(v[1]), ref(v[2] + v[3]), v[4], v[5], ref(v[6]), ref(v[7]), v[8], v[9], ref(v[10])] for v in sorted(years[y])]
                for y in sorted(years)
            }
    return {"source": URL, "firstYear": FIRST_YEAR, "classes": CLASSES, "words": words, "count": n, "cars": out}


def read_zip(path):
    # The site answers with a web page while it's down for maintenance: that is never the data.
    if not zipfile.is_zipfile(path):
        raise SystemExit(f"{path} isn't a zip file (the site may be down for maintenance). Nothing was built.")
    with zipfile.ZipFile(path) as z:
        name = next((x for x in z.namelist() if x.endswith("vehicles.csv")), None)
        if not name:
            raise SystemExit("vehicles.csv isn't in the zip. Nothing was built.")
        made = "%04d-%02d-%02d" % z.getinfo(name).date_time[:3]
        with z.open(name) as f:
            rows = csv.DictReader(io.TextIOWrapper(f, encoding="utf-8", newline=""))
            missing = [c for c in NEEDED if c not in (rows.fieldnames or [])]
            if missing:
                raise SystemExit(f"The file no longer has these columns: {', '.join(missing)}. Nothing was built.")
            out = convert(rows)
            return {"source": out.pop("source"), "made": made, **out}


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else CACHE
    if not os.path.exists(path):
        os.makedirs(os.path.dirname(path), exist_ok=True)
        req = urllib.request.Request(URL, headers={"User-Agent": "VinVerdict/0.1"})
        with urllib.request.urlopen(req, timeout=180) as res:
            data = res.read()
        if data[:2] != b"PK":
            raise SystemExit("FuelEconomy.gov didn't send the file (it may be down for maintenance). Nothing was built.")
        with open(path, "wb") as f:
            f.write(data)
    out = read_zip(path)
    text = json.dumps(out, separators=(",", ":"), ensure_ascii=False)
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        f.write(text + "\n")
    print(f"{out['count']} variants, {len(text) // 1024} KB, {OUT}")


if __name__ == "__main__":
    main()
