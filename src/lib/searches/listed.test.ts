import { describe, expect, it } from "vitest";
import { EXPIRED, carGone, classifyListingPage, cleanEvidence, cleanLedger, goneText, ledgerOf, listedKey, listedNote, nextEntry, type ListedEntry, type PageEvidence } from "./listed";
import { listingKey } from "./run-view";

// Synthetic pages (made up for these tests, in each site's shape): removed, listed, bot wall, timeout, a "SOLD" tile
// for a different car, a review that says "sold".
const VIN = "4T1BD1FK0GU186259";
const expect16 = { year: 2016, model: "Camry", vin: null };
const long = (s: string) => `${s}\n${"Seller details and description. ".repeat(120)}`;

const FB = "https://www.facebook.com/marketplace/item/1234567890/";
const CL = "https://newjersey.craigslist.org/cto/d/newark-2016-toyota-camry-hybrid-xle/7801234567.html";
const CG = "https://www.cargurus.com/Cars/inventorylisting/viewDetailsFilterViewInventoryListing.action?#listing=398765432";
const AT = "https://www.autotrader.com/cars-for-sale/vehicle/712345678";
const CARS = "https://www.cars.com/vehicledetail/0a1b2c3d-1111-2222-3333-444455556666/";
const TC = "https://www.truecar.com/used-cars-for-sale/listing/4T1BD1FK0GU186259/2016-toyota-camry-hybrid/";
const DEALER = "https://www.brothersauto.example.com/used/Toyota/2016-Toyota-Camry-Hybrid-4T1BD1FK0GU186259";

const page = (o: Partial<PageEvidence> & { url: string }): PageEvidence => ({ status: 200, n: 8_000, expect: expect16, ...o });

describe("is the listing still there? (classifyListingPage)", () => {
  describe("Facebook", () => {
    it("gone: 'This listing isn't available anymore'", () => {
      const r = classifyListingPage(page({ url: FB, title: "Facebook", h1: "", main: "This listing isn't available anymore\nIt may have been sold or expired.\nBrowse Marketplace", n: 400 }));
      expect(r).toEqual({ state: "gone", signal: "Facebook: listing isn't available anymore" });
    });
    it("gone: a 'Sold' badge beside the listing's own heading", () => {
      const main = "Marketplace\n2016 Toyota camry hybrid XLE\nSold\n$12,500\nListed 3 weeks ago in Newark, NJ\nDriven 98,000 miles";
      expect(classifyListingPage(page({ url: FB, h1: "2016 Toyota camry hybrid XLE", main }))).toEqual({ state: "gone", signal: "Facebook: marked Sold" });
    });
    it("negative control: 'Sold' beside a heading that isn't the car (a menu) is not evidence", () => {
      const main = long("Marketplace\nBrowse all\nSold\nNotifications");
      expect(classifyListingPage(page({ url: FB, h1: "Marketplace", main })).state).toBe("unknown");
    });
    it("listed: the car's heading and price", () => {
      const main = long("2016 Toyota camry hybrid XLE\n$12,500\nListed 3 weeks ago in Newark, NJ\nDriven 98,000 miles");
      expect(classifyListingPage(page({ url: FB, h1: "2016 Toyota camry hybrid XLE", main }))).toEqual({ state: "listed" });
    });
    it("negative control: 'Today's picks' showing another car as Sold keeps it listed", () => {
      const main = long("2016 Toyota camry hybrid XLE\n$12,500\nListed 3 weeks ago in Newark, NJ\nDriven 98,000 miles\nSeller information\nJoined Facebook in 2012\nToday's picks\n$9,000\n2014 Honda Accord\nSold\n$11,000\n2015 Toyota Camry\nSold");
      expect(classifyListingPage(page({ url: FB, h1: "2016 Toyota camry hybrid XLE", main })).state).toBe("listed");
    });
    it("negative control: the seller's own words 'sold' (a review, 'never sold') keep it listed", () => {
      const main = long("2016 Toyota camry hybrid XLE\n$12,500\nNewark, NJ\nSeller's description\nNever been in an accident. My dad sold me this car in 2019.\nReviews: Sold me a great car, honest seller.");
      expect(classifyListingPage(page({ url: FB, h1: "2016 Toyota camry hybrid XLE", main })).state).toBe("listed");
    });
    it("couldn't check: sent to Facebook's log-in page (never evidence)", () => {
      expect(classifyListingPage(page({ url: FB, final: "https://www.facebook.com/login/?next=%2Fmarketplace%2Fitem%2F1234567890", main: "Log in to Facebook\nEmail or phone\nPassword", n: 300 }))).toEqual({ state: "unknown", why: "Facebook asked to log in" });
    });
    it("couldn't check: Marketplace's home (a redirect without the site's removed words) is not evidence", () => {
      const r = classifyListingPage(page({ url: FB, final: "https://www.facebook.com/marketplace/", h1: "Today's picks", main: long("Marketplace\nToday's picks\n$9,000\n2014 Honda Accord") }));
      expect(r.state).toBe("unknown");
    });
  });

  describe("Craigslist", () => {
    it.each([
      ["This posting has been deleted by its author.", "Craigslist: deleted by its author"],
      ["This posting has expired.", "Craigslist: posting expired"],
      ["This posting has been flagged for removal. [?]", "Craigslist: flagged for removal"],
    ])("gone: %s", (words, signal) => {
      expect(classifyListingPage(page({ url: CL, title: "craigslist | cars & trucks - by owner", main: `CL > newark > cars & trucks\n${words}`, n: 600 }))).toEqual({ state: "gone", signal });
    });
    it("gone: a 404", () => {
      expect(classifyListingPage(page({ url: CL, status: 404, main: "This posting has been deleted by its author.", n: 300 }))).toEqual({ state: "gone", signal: "Craigslist: page not found (HTTP 404)" });
    });
    it("listed", () => {
      const main = long("2016 Toyota Camry Hybrid XLE - $12,500 (Newark)\ncondition: excellent\nodometer: 98000\ntitle status: clean");
      expect(classifyListingPage(page({ url: CL, h1: "2016 Toyota Camry Hybrid XLE - $12,500 (Newark)", main })).state).toBe("listed");
    });
  });

  describe("CarGurus, Autotrader, Cars.com, TrueCar", () => {
    it.each([
      [CG, "CarGurus", "This listing is no longer available. See similar cars below.", "CarGurus: no longer available"],
      [AT, "Autotrader", "This vehicle has been sold. Here are similar vehicles near you.", "Autotrader: this vehicle has been sold"],
      [CARS, "Cars.com", "This listing has expired.", "Cars.com: listing has expired"],
      [TC, "TrueCar", "This vehicle is no longer available", "TrueCar: no longer available"],
    ])("gone: %s", (url, _name, words, signal) => {
      expect(classifyListingPage(page({ url, title: "Used 2016 Toyota Camry Hybrid", h1: "", main: long(words) }))).toEqual({ state: "gone", signal });
    });
    it("gone: CarGurus' own line, above its similar cars (a real page, Dec 30)", () => {
      const main = "Skip to content\nShop\nSell\nFinance\nResearch\nAsk\nLooks like that one got away\nSimilar cars to consider\n2016 Toyota Camry Hybrid XLE FWD\n166,750 miles\nGood Deal\n$12,798\nPrice includes fees\nSaint Louis, MO";
      expect(classifyListingPage(page({ url: "https://www.cargurus.com/Cars/listing/400000001", title: "2016 Toyota Camry Hybrid", h1: "", main, n: 1697 }))).toEqual({ state: "gone", signal: "CarGurus: no longer available" });
    });
    it("negative control: a dealer's sentence about one that got away isn't the page's own line", () => {
      const main = long(`2016 Toyota Camry Hybrid XLE\n$13,250\nVIN ${VIN}\nDon't let this be the one that got away. Looks like that one got away from its last owner early!`);
      expect(classifyListingPage(page({ url: CG, h1: "2016 Toyota Camry Hybrid XLE", main, expect: { ...expect16, vin: VIN } })).state).toBe("listed");
    });
    it("gone: the site's own title says no longer available", () => {
      expect(classifyListingPage(page({ url: CARS, title: "Vehicle no longer available | Cars.com", main: long("Shop similar cars") }))).toEqual({ state: "gone", signal: "Cars.com: no longer available" });
    });
    it("listed: the VIN on the page", () => {
      expect(classifyListingPage(page({ url: TC, h1: "2016 Toyota Camry Hybrid XLE", main: long(`2016 Toyota Camry Hybrid XLE\n$13,250\nVIN ${VIN}`), expect: { ...expect16, vin: VIN } })).state).toBe("listed");
    });
    it("negative control: CarGurus' 'Verification Required' bot check is couldn't check", () => {
      expect(classifyListingPage(page({ url: CG, title: "Verification Required", main: "Verification Required\nPlease wait while we verify your request", n: 200 }))).toEqual({ state: "unknown", why: "a bot check" });
    });
    it("negative control: a bot check on a 404 is still couldn't check", () => {
      expect(classifyListingPage(page({ url: AT, status: 404, title: "Access Denied", main: "Access Denied. Reference #18.2f", n: 120 })).state).toBe("unknown");
    });
    it("negative control: a 403 or a 503 is couldn't check", () => {
      expect(classifyListingPage(page({ url: AT, status: 403, main: long("x") })).state).toBe("unknown");
      expect(classifyListingPage(page({ url: AT, status: 503, main: long("x") })).state).toBe("unknown");
    });
    it("negative control: a 'similar vehicles' strip with SOLD tiles and 'has been sold' far down keeps it listed", () => {
      const main = long(`2016 Toyota Camry Hybrid XLE\n$13,250\nVIN ${VIN}`) + "\nSimilar vehicles\n2015 Toyota Camry SOLD\n2017 Toyota Camry Hybrid SOLD\nThis vehicle has been sold";
      expect(classifyListingPage(page({ url: AT, h1: "2016 Toyota Camry Hybrid XLE", main, expect: { ...expect16, vin: VIN } })).state).toBe("listed");
    });
    it("negative control: a dealer review saying 'sold' keeps it listed", () => {
      const main = long(`2016 Toyota Camry Hybrid XLE\n$13,250\nVIN ${VIN}\nDealer reviews\n"They sold me my car in an hour. The car was no longer available at the other lot."`);
      expect(classifyListingPage(page({ url: CG, h1: "2016 Toyota Camry Hybrid XLE", main, expect: { ...expect16, vin: VIN } })).state).toBe("listed");
    });
    it("negative control: a menu-only page is couldn't check, not listed and not gone", () => {
      const main = long("Buy\nSell\nResearch\nFinancing\nSign in");
      expect(classifyListingPage(page({ url: CARS, title: "Cars.com", h1: "Find your next car", main }))).toEqual({ state: "unknown", why: "the page didn't show the car" });
    });
  });

  describe("dealers' own sites", () => {
    it("gone: sent to the inventory search, the car's VIN not there", () => {
      const r = classifyListingPage(page({ url: DEALER, final: "https://www.brothersauto.example.com/used-inventory/", title: "Used Inventory", main: long("2017 Honda Accord $15,990\n2015 Toyota Camry $11,500"), expect: { ...expect16, vin: VIN } }));
      expect(r).toEqual({ state: "gone", signal: "brothersauto.example.com: sent to its inventory search, the car isn't there" });
    });
    it("couldn't check: the same redirect without the car's VIN to compare (no evidence the car isn't there)", () => {
      expect(classifyListingPage(page({ url: DEALER, final: "https://www.brothersauto.example.com/used-inventory/", main: long("2017 Honda Accord $15,990") })).state).toBe("unknown");
    });
    it("listed: the inventory page still shows its VIN", () => {
      const r = classifyListingPage(page({ url: DEALER, final: "https://www.brothersauto.example.com/used-inventory/", main: long(`2016 Toyota Camry Hybrid $13,250 VIN ${VIN}`), expect: { ...expect16, vin: VIN } }));
      expect(r.state).toBe("listed");
    });
    it("gone: 'This vehicle is no longer in our inventory' at the top of the page", () => {
      expect(classifyListingPage(page({ url: DEALER, main: long("Sorry! This vehicle is no longer in our inventory.") })).state).toBe("gone");
    });
  });

  describe("failed reads are never evidence", () => {
    it.each([
      ["timeout", { error: "Timeout 45000ms exceeded" }],
      ["network error", { error: "net::ERR_INTERNET_DISCONNECTED" }],
      ["empty page", { main: "", n: 0, h1: "", title: "" }],
    ])("%s", (_k, o) => {
      expect(classifyListingPage(page({ url: FB, ...o })).state).toBe("unknown");
      expect(classifyListingPage(page({ url: CG, ...o })).state).toBe("unknown");
    });
  });
});

const at = (d: number) => new Date(Date.UTC(2026, 11, d, 15)).toISOString();

describe("the ledger", () => {
  it("keeps the first time a listing was seen gone and what showed it; a failed read changes nothing; listed again replaces it", () => {
    const a = nextEntry(null, FB, { state: "listed" }, at(15));
    expect(a).toMatchObject({ state: "listed", listedAt: at(15) });
    const b = nextEntry(a, FB, { state: "gone", signal: "Facebook: listing isn't available anymore" }, at(17));
    expect(b).toMatchObject({ state: "gone", goneAt: at(17), listedAt: at(15) });
    const c = nextEntry(b, FB, { state: "gone", signal: "Facebook: marked Sold" }, at(18));
    expect(c).toMatchObject({ state: "gone", goneAt: at(17), signal: "Facebook: listing isn't available anymore", at: at(18) });
    const d = nextEntry(c, FB, { state: "unknown", why: "a bot check" }, at(19));
    expect(d).toMatchObject({ state: "gone", goneAt: at(17), why: "a bot check" });
    expect(nextEntry(d, FB, { state: "listed" }, at(20))).toMatchObject({ state: "listed", listedAt: at(20) });
    // A failed read on a listed one: couldn't check, with when it was last confirmed listed.
    expect(nextEntry(a, FB, { state: "unknown", why: "a bot check" }, at(16))).toMatchObject({ state: "unknown", listedAt: at(15), why: "a bot check" });
  });

  it("is checked when it comes from the collector, and the newest check of a listing wins", () => {
    const raw = [
      { url: FB, state: "gone", at: at(17), goneAt: at(17), signal: "Facebook: listing isn't available anymore" },
      { url: "javascript:alert(1)", state: "gone", at: at(17), goneAt: at(17), signal: "x" },
      { url: CL, state: "gone", at: at(17) }, // no signal: dropped
      { url: CG, state: "maybe", at: at(17) },
      { url: AT, state: "listed", at: at(16), listedAt: at(16) },
    ];
    const list = cleanLedger(raw);
    expect(list.map((e) => e.url)).toEqual([FB, AT]);
    const m = ledgerOf([list, [{ key: listedKey(FB), url: FB, state: "listed", at: at(16), listedAt: at(16) }]]);
    expect(m.get(listedKey(FB))?.state).toBe("gone");
    expect(ledgerOf([[{ key: listedKey(FB), url: FB, state: "listed", at: at(18), listedAt: at(18) }], list]).get(listedKey(FB))?.state).toBe("listed");
  });

  it("reads what the collector sent about a page strictly", () => {
    expect(cleanEvidence({ url: "javascript:alert(1)" })).toBeNull();
    const e = cleanEvidence({ url: FB, status: 99_999, final: "file:///etc", main: "x".repeat(9_000), expect: { year: "2016", model: "Camry", vin: "<b>" } })!;
    expect(e).toMatchObject({ url: FB, status: null, final: null, expect: { year: null, model: "Camry", vin: null } });
    expect(e.main).toHaveLength(5_000);
    // From the wire to the ledger: a Facebook page saying it's gone.
    const page = cleanEvidence({ url: FB, status: 200, h1: "", main: "This listing isn't available anymore", n: 300 })!;
    expect(nextEntry(null, page.url, classifyListingPage(page), at(17))).toMatchObject({ state: "gone", goneAt: at(17), signal: "Facebook: listing isn't available anymore" });
  });

  it("uses the same listing key as the run view", () => {
    for (const u of [FB, CL, CG, AT, CARS, TC, DEALER, "https://m.facebook.com/marketplace/item/42?ref=x"]) expect(listedKey(u)).toBe(listingKey(u));
  });
});

describe("is the car gone? (carGone)", () => {
  const gone = (url: string, d = 17): ListedEntry => ({ key: listedKey(url), url, state: "gone", at: at(d), goneAt: at(d), signal: "Facebook: listing isn't available anymore" });
  const listed = (url: string, d: number): ListedEntry => ({ key: listedKey(url), url, state: "listed", at: at(d), listedAt: at(d) });

  it("a listing taken down takes the car off, with when and what showed it", () => {
    const g = carGone([{ url: FB, vin: null, firstSeen: at(10) }], ledgerOf([[gone(FB)]]));
    expect(g).toEqual({ url: FB, at: at(17), signal: "Facebook: listing isn't available anymore" });
    expect(goneText(g!)).toBe("Taken down Dec 17 (Facebook: listing isn't available anymore)");
  });
  it("couldn't check, or never checked: the car stays", () => {
    const unk: ListedEntry = { key: listedKey(FB), url: FB, state: "unknown", at: at(17), why: "a bot check", listedAt: at(15) };
    expect(carGone([{ url: FB, vin: null, firstSeen: at(10) }], ledgerOf([[unk]]))).toBeNull();
    expect(carGone([{ url: FB, vin: null, firstSeen: at(10) }], new Map())).toBeNull();
    expect(listedNote(FB, ledgerOf([[unk]]))).toBe("Couldn't check the listing on Dec 17 (a bot check); last confirmed listed Dec 15");
    expect(listedNote(FB, ledgerOf([[listed(FB, 16)]]))).toBe("Still listed (checked Dec 16)");
  });
  it("another site carrying the same car doesn't bring it back unless that listing shows it listed again (same VIN)", () => {
    const l = ledgerOf([[gone(DEALER)]]);
    // Joined by year, miles and price only (no VIN): stays gone.
    expect(carGone([{ url: DEALER, vin: VIN, firstSeen: at(10) }, { url: CG, vin: null, firstSeen: at(11) }], l)).not.toBeNull();
    // Same VIN, but its page was last confirmed before the dealer's went down: stays gone.
    expect(carGone([{ url: DEALER, vin: VIN, firstSeen: at(10) }, { url: CG, vin: VIN, firstSeen: at(11) }], ledgerOf([[gone(DEALER), listed(CG, 16)]]))).not.toBeNull();
    // Same VIN, its page checked listed after: back.
    expect(carGone([{ url: DEALER, vin: VIN, firstSeen: at(10) }, { url: CG, vin: VIN, firstSeen: at(11) }], ledgerOf([[gone(DEALER), listed(CG, 18)]]))).toBeNull();
    // Same VIN, a new listing first seen after it went down (reposted): back.
    expect(carGone([{ url: DEALER, vin: VIN, firstSeen: at(10) }, { url: CL, vin: VIN, firstSeen: at(18) }], l)).toBeNull();
  });
  it("the owner's 'Put it back' clears a mark first seen before it; a later take-down counts again", () => {
    expect(carGone([{ url: FB, vin: null, firstSeen: at(10), kept: { at: at(17) } }], ledgerOf([[gone(FB, 17)]]))).toBeNull();
    expect(carGone([{ url: FB, vin: null, firstSeen: at(10), kept: { at: at(17) } }], ledgerOf([[gone(FB, 19)]]))).not.toBeNull();
  });
});

describe("Autotrader's page for ended listings", () => {
  it("is counted and named, and takes no car off yet", () => {
    const url = "https://www.autotrader.com/cars-for-sale/vehicle/795886435";
    const main = `Used Toyota Camry XLE for sale in Prescott, AZ. ${"2018 Toyota Camry $14,500. ".repeat(40)}`;
    const ended = classifyListingPage(page({ url, final: "https://www.autotrader.com/cars-for-sale/hybrid/toyota/camry/xle/prescott-az?redirectExpiredPage=1", h1: "Used Toyota Camry", main }), { strict: true });
    expect(ended.state).toBe("unknown");
    expect(ended).toMatchObject({ why: EXPIRED });
  });
});
