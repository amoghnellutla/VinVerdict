import { describe, expect, it } from "vitest";
import { historyLinks } from "./history-link";

describe("the dealer's free history report link", () => {
  it("finds a Carfax report link behind a badge, and an AutoCheck one", () => {
    // The shape of All Will Drive Motors' page (2026-12-06): a Carfax Value Badge linking to its report.
    const html = `<a href="https://www.carfax.com/vehiclehistory/ar20/TGWOFVvBV7XkYyO4Fossj5kbKN6FfA_euXZ" target="_blank"><img src="https://partnerstatic.carfax.com/img/valuebadge/great.svg"></a>
      <a href='https://www.autocheck.com/vehiclehistory/?siteID=1&amp;vin=1HGCV3F56MA000119'>AutoCheck</a>`;
    expect(historyLinks(html)).toEqual({
      carfax: "https://www.carfax.com/vehiclehistory/ar20/TGWOFVvBV7XkYyO4Fossj5kbKN6FfA_euXZ",
      autocheck: "https://www.autocheck.com/vehiclehistory/?siteID=1&vin=1HGCV3F56MA000119",
    });
  });

  it("ignores badge images, scripts, home pages and plain http", () => {
    const html = `<a href="https://www.carfax.com/">Carfax</a><a href="https://partnerstatic.carfax.com/img/badge.png">x</a>
      <a href="http://www.carfax.com/VehicleHistory/p/Report.cfx?vin=X">old</a><script src="https://www.carfax.com/vehiclehistory/widget.js"></script>`;
    expect(historyLinks(html)).toEqual({ carfax: null, autocheck: null });
  });
});

describe("what the dealer's own page says about the title", async () => {
  const { pageTitleWords } = await import("./history-link");
  it("finds a stated brand in the car's own description", () => {
    expect(pageTitleWords("2022 Honda Accord Hybrid Sport\nRebuilt Title Due to Previous Theft Recovery. Runs great, 31k miles.")).toEqual({ quote: "Rebuilt Title Due to Previous Theft Recovery.", level: "stop" });
    expect(pageTitleWords("Specifications\nTitle Status: Salvage\nEngine 2.5L")).toMatchObject({ level: "stop" });
    expect(pageTitleWords("This one was a theft recovery, fully repaired and inspected.")).toMatchObject({ level: "check" });
  });
  it("reads a state's title brand on a line of its own (audit, Dec 13: a 2024 Camry Hybrid's description was \"NY rebuilt\")", () => {
    const page = "2024 Toyota Camry Hybrid SE Nightshade\nPrice\n$18,000\nDescription\nPlease call for any additional information 516-708-4870\nNY rebuilt\nFeatures\nDoor Handle Color - Body-Color";
    expect(pageTitleWords(page)).toEqual({ quote: "NY rebuilt", level: "stop" });
    expect(pageTitleWords("Description\nCA Salvage Title\nFeatures")).toMatchObject({ level: "stop" });
    expect(pageTitleWords("Description\nTX REBUILT\nFeatures")).toMatchObject({ level: "stop" });
    // Not a state code: a menu word or a two-word fragment stays ignored.
    expect(pageTitleWords("Filter\nis rebuilt\nnot rebuilt")).toBeNull();
    expect(pageTitleWords("Filter\nRebuilt\nSalvage")).toBeNull();
  });
  it("ignores negations, boilerplate, menus and other cars on the page", () => {
    expect(pageTitleWords("Clean title, no accidents, one owner. Never in a flood.")).toBeNull();
    expect(pageTitleWords("We buy salvage cars for cash! Sell us your car today.")).toBeNull();
    expect(pageTitleWords("Filter\nSalvage Title\nRebuilt Title\nClean Title")).toBeNull(); // a site menu: fragments, not about this car
    const page = "2020 Toyota Camry Hybrid LE, 113,949 miles, great on gas.\n" + "x".repeat(300) + "\nSimilar vehicles\n2019 Accord: Rebuilt title, priced to sell.";
    expect(pageTitleWords(page)).toBeNull(); // that rebuilt title is another car's
  });
});
