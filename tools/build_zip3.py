"""Build src/lib/geo/zip3.json: the centre of each 3-digit ZIP area (the first three digits of a ZIP code).

From the US Census Bureau's ZCTA Gazetteer (public domain): the average of the internal points of every ZIP code
area that starts with those three digits. About 900 areas, accurate to roughly 20-40 miles, which is what the
Deal finder needs to say how far a similar car is ("about 110 miles away"), never an exact address.

Usage (from the repo root):
  .venv\\Scripts\\python -I tools/build_zip3.py      # downloads the file into .tmp/datasets/census if missing
"""

from __future__ import annotations

import io
import json
import zipfile
from collections import defaultdict
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
SRC = "https://www2.census.gov/geo/docs/maps-data/data/gazetteer/2024_Gazetteer/2024_Gaz_zcta_national.zip"
RAW = ROOT / ".tmp" / "datasets" / "census" / "zcta.zip"
OUT = ROOT / "src" / "lib" / "geo" / "zip3.json"


def main() -> int:
    if not RAW.exists():
        RAW.parent.mkdir(parents=True, exist_ok=True)
        RAW.write_bytes(requests.get(SRC, timeout=120).content)
    z = zipfile.ZipFile(RAW)
    rows = io.TextIOWrapper(z.open(z.namelist()[0]), encoding="utf-8").read().splitlines()
    head = [h.strip() for h in rows[0].split("\t")]
    i_zip, i_lat, i_lng = head.index("GEOID"), head.index("INTPTLAT"), head.index("INTPTLONG")
    acc: dict[str, list[tuple[float, float]]] = defaultdict(list)
    for line in rows[1:]:
        p = [x.strip() for x in line.split("\t")]
        if len(p) <= i_lng or not p[i_zip].isdigit():
            continue
        acc[p[i_zip][:3]].append((float(p[i_lat]), float(p[i_lng])))
    out = {k: [round(sum(a for a, _ in v) / len(v), 2), round(sum(b for _, b in v) / len(v), 2)] for k, v in sorted(acc.items())}
    OUT.write_text(json.dumps({"source": SRC, "zip3": out}, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Wrote {OUT}: {len(out)} areas, {OUT.stat().st_size // 1024} KB")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
