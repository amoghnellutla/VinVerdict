import { describe, expect, it } from "vitest";
import { onSite } from "./host";

describe("onSite", () => {
  it("knows a site and its subdomains, with or without https", () => {
    for (const u of ["https://facebook.com/x", "https://www.facebook.com/marketplace/item/1", "m.facebook.com/x"]) expect(onSite(u, "facebook.com")).toBe(true);
  });
  it("isn't fooled by the name elsewhere in the link", () => {
    for (const u of ["https://facebook.com.evil.example/", "https://notfacebook.com/", "https://dealer.example/?from=facebook.com", "not a link", "", null]) expect(onSite(u, "facebook.com")).toBe(false);
  });
});
