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
