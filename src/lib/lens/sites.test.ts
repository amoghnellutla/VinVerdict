import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LENS_ORIGINS, LENS_SITES } from "./sites";

const manifest = JSON.parse(readFileSync(join(__dirname, "..", "..", "..", "extension", "manifest.json"), "utf8")) as {
  manifest_version: number;
  permissions: string[];
  host_permissions: string[];
  content_scripts: { matches: string[] }[];
};

describe("Lens's manifest", () => {
  it("runs on exactly the listing sites /api/lens accepts", () => {
    expect(manifest.content_scripts[0].matches).toEqual(LENS_SITES.map((s) => `https://*.${s}/*`));
  });
  it("may call only VinVerdict's own addresses, and asks for nothing more than storage and its side panel", () => {
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.host_permissions).toEqual(LENS_ORIGINS.map((o) => `${o}/*`));
    expect(manifest.permissions).toEqual(["storage", "sidePanel"]);
  });
});
