"""tools/build_sedans.py on a few rows written by hand (no network)."""
import os
import sys
import tempfile
import unittest

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import build_sedans as b  # noqa: E402

BASE = {
    "id": "1", "year": "2013", "make": "Toyota", "model": "Corolla", "baseModel": "Corolla", "trany": "Automatic 4-spd", "drive": "Front-Wheel Drive",
    "displ": "1.8", "cylinders": "4", "fuelType1": "Regular Gasoline", "atvType": "", "comb08": "29", "VClass": "Compact Cars",
}


def row(**o):
    return {**BASE, **o}


class Convert(unittest.TestCase):
    def only(self, r):
        out = b.convert([r])
        v = out["cars"][r["make"]][r["model"]][r["year"]][0]
        w = out["words"]
        return {"id": v[0], "trany": w[v[1]], "kind": w[v[2]], "displ": v[3], "cyl": v[4], "fuel": w[v[5]], "hybrid": w[v[6]], "mpg": v[7], "class": out["classes"][v[8]], "base": w[v[9]]}

    def test_a_car_under_30_is_kept_with_its_own_number(self):
        self.assertEqual(self.only(row()), {"id": 1, "trany": "Automatic 4-spd", "kind": "AF", "displ": 1.8, "cyl": 4, "fuel": "Regular Gasoline", "hybrid": "", "mpg": 29, "class": "Compact Cars", "base": "Corolla"})

    def test_a_number_that_isnt_whole_stops_the_build(self):
        for bad in ("29.6", "", "0", "MPG"):
            with self.assertRaises(ValueError):
                b.convert([row(comb08=bad)])

    def test_transmissions(self):
        for text, want in {"Automatic 4-spd": "A", "Automatic (S6)": "A", "Automatic (AM-S7)": "A", "Automatic (variable gear ratios)": "C", "Automatic (AV-S6)": "C", "Manual 5-spd": "M", "": "?"}.items():
            self.assertEqual(b.trans_kind(text), want, text)

    def test_hybrids_and_electric_cars(self):
        self.assertEqual(self.only(row(atvType="Hybrid"))["hybrid"], "hybrid")
        self.assertEqual(self.only(row(atvType="Plug-in Hybrid"))["hybrid"], "plugin")
        self.assertEqual(self.only(row(atvType="EV", fuelType1="Electricity", comb08="114"))["hybrid"], "electric")
        self.assertEqual(self.only(row(atvType="FFV"))["hybrid"], "")

    def test_older_cars_and_trucks_are_left_out(self):
        self.assertEqual(b.convert([row(year="2009"), row(VClass="Standard Pickup Trucks")])["count"], 0)

    def test_the_maintenance_page_is_never_the_data(self):
        with tempfile.TemporaryDirectory() as d:
            p = os.path.join(d, "vehicles.csv.zip")
            with open(p, "w", encoding="utf-8") as f:
                f.write("<!DOCTYPE html><title>Site Down for Maintenance</title>")
            with self.assertRaises(SystemExit):
                b.read_zip(p)


if __name__ == "__main__":
    unittest.main()
