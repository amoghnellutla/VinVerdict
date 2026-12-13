import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { bundle } from "@/lib/push/policy";
import { shareHostOk, SHARE_HOSTS, shareLink, shareText } from "./link";

const ROOT = join(__dirname, "..", "..", "..");

describe("which shared links the PC may open", () => {
  it("cuts a listing to its own address, from a bare link or words around one", () => {
    expect(shareLink("https://www.facebook.com/marketplace/item/1234567890/?ref=share&mibextid=abc")).toEqual({ url: "https://www.facebook.com/marketplace/item/1234567890/", site: "facebook" });
    expect(shareLink("Check out this listing on Facebook Marketplace: https://m.facebook.com/marketplace/item/1234567890")?.url).toBe("https://www.facebook.com/marketplace/item/1234567890/");
    expect(shareLink("https://www.facebook.com/share/1AbCdEfGh/")).toEqual({ url: "https://www.facebook.com/share/1AbCdEfGh/", site: "facebook" });
    expect(shareLink("https://raleigh.craigslist.org/cto/d/raleigh-2014-camry/7801234567.html?lang=en")).toEqual({ url: "https://raleigh.craigslist.org/cto/d/raleigh-2014-camry/7801234567.html", site: "craigslist" });
    expect(shareLink("https://www.craigslist.org/view/d/raleigh-2014-toyota-camry-hybrid-le/r74h5Wfp64pTjgAwS3ymHX")?.site).toBe("craigslist");
    expect(shareLink("https://www.cars.com/vehicledetail/03170285-1737-469c-bf93-d1a6796f445d/?sid=fd58")).toEqual({ url: "https://www.cars.com/vehicledetail/03170285-1737-469c-bf93-d1a6796f445d/", site: "cars.com" });
    expect(shareLink("http://offerup.com/item/detail/abc-123")?.url).toBe("https://offerup.com/item/detail/abc-123");
    expect(shareLink("(see https://www.carvana.com/vehicle/3456789).")?.url).toBe("https://www.carvana.com/vehicle/3456789");
  });

  it("refuses anything else: other sites, look-alike hosts, a user or port, a site's other pages", () => {
    for (const bad of [
      "https://example.com/marketplace/item/1234567890/",
      "https://facebook.com.evil.example/marketplace/item/1234567890/",
      "https://evilfacebook.com/marketplace/item/1234567890/",
      "https://user:pw@www.facebook.com/marketplace/item/1234567890/",
      "https://www.facebook.com:8443/marketplace/item/1234567890/",
      "https://www.facebook.com/settings",
      "https://www.facebook.com/marketplace/item/1234567890/../../settings",
      "https://raleigh.craigslist.org/search/cta",
      "javascript:alert(1)",
      "no link here",
      null,
      42,
      `https://www.facebook.com/marketplace/item/1/${"x".repeat(3_000)}`,
    ]) {
      expect(shareLink(bad), String(bad).slice(0, 80)).toBeNull();
    }
  });

  it("every host a rule accepts is on SHARE_HOSTS, the list the PC checks again", () => {
    for (const u of ["https://www.autotrader.com/cars-for-sale/vehicle/712345678", "https://www.cargurus.com/details/123456789", "https://www.carmax.com/car/25123456", "https://www.truecar.com/used-cars-for-sale/listing/4T1BD1FK0DU091227/2013-toyota-camry/"]) {
      const l = shareLink(u);
      expect(l, u).not.toBeNull();
      expect(shareHostOk(l!.url)).toBe(true);
    }
    expect(shareHostOk("https://facebook.com.evil.example/")).toBe(false);
    expect(shareHostOk("http://www.facebook.com/")).toBe(false);
  });

  it("the PC agent (Go) and the collector (Python) check the same hosts", () => {
    const go = readFileSync(join(ROOT, "agent", "share.go"), "utf8");
    const goList = /var shareHosts = \[\]string\{([^}]*)\}/.exec(go)![1].match(/"([a-z.]+)"/g)!.map((x) => x.slice(1, -1));
    const py = readFileSync(join(ROOT, "tools", "auto_collect.py"), "utf8");
    const pyList = /SHARE_HOSTS = \[([^\]]*)\]/.exec(py)![1].match(/"([a-z.]+)"/g)!.map((x) => x.slice(1, -1));
    expect(goList).toEqual([...SHARE_HOSTS]);
    expect(pyList).toEqual([...SHARE_HOSTS]);
  });
});

describe("a shared screenshot's text", () => {
  it("is plain text: control and invisible characters out, at most 8,000 characters", () => {
    expect(shareText("2016 Toyota Camry Hybrid XLE\r\n$12,900\u0000​‮\n\n\n\nDriven 98,000 miles")).toBe("2016 Toyota Camry Hybrid XLE\n$12,900\n\nDriven 98,000 miles");
    expect(shareText("x".repeat(9_000) + " abc")?.length).toBe(8_000);
  });
  it("is refused when it's too little to be a listing", () => {
    expect(shareText("$12,900")).toBeNull();
    expect(shareText("1234567890 1234567890 12345")).toBeNull();
    expect(shareText(undefined)).toBeNull();
  });
});

describe("the answer to a shared listing on the phone", () => {
  it("is sent on its own, opening its note in Alerts (it's never part of the digest)", () => {
    const out = bundle([
      { id: 5, kind: "shared", title: "Skip it: 2014 Toyota Camry Hybrid LE", lines: ["$8,999 · 97,327 mi · Raleigh, NC", "The title is rebuilt."], url: null, created_at: "2026-12-13T03:00:00Z" },
      { id: 6, kind: "digest", title: "2016 Camry Hybrid $12,900", lines: [], url: null, created_at: "2026-12-13T03:00:00Z" },
    ]);
    expect(out[0]).toMatchObject({ title: "Skip it: 2014 Toyota Camry Hybrid LE", url: "/alerts#n5", urgent: true, ids: [5] });
    expect(out[0].body).toContain("rebuilt");
    expect(out[1].ids).toEqual([6]);
  });
});
