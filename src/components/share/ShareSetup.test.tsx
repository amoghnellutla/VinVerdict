import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Recipes } from "./ShareSetup";

const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/\s+/g, " ");

describe("the iPhone Shortcut steps in Settings", () => {
  const key = `vvs_${"a1".repeat(24)}`;
  const html = renderToStaticMarkup(<Recipes origin="https://vinverdict.example" keyText={key} />);
  const t = text(html);

  it("put the address and the key where they're typed, each with a copy button", () => {
    expect(t).toContain("https://vinverdict.example/api/share");
    expect(t).toContain(`Bearer ${key}`);
    expect(html.match(/Copy address/g)).toHaveLength(2);
    expect(html.match(/Copy header/g)).toHaveLength(2);
  });

  it("number each Shortcut's steps 1, 2, 3… with nothing skipped or repeated", () => {
    const lists = [...html.matchAll(/<ol[^>]*>([\s\S]*?)<\/ol>/g)].map((m) => [...m[1].matchAll(/>(\d+)\.</g)].map((n) => Number(n[1])));
    expect(lists).toEqual([
      [1, 2, 3, 4, 5, 6],
      [1, 2, 3, 4, 5, 6, 7],
    ]);
  });

  it("send the link as url and the screenshot's words as text (the fields /api/share reads)", () => {
    expect(t).toMatch(/Key: url \. Value: tap it and pick Shortcut Input/);
    expect(t).toMatch(/Key: text \. Value: tap it and pick Text from Image/);
    expect(t).toContain("key open");
  });
});
