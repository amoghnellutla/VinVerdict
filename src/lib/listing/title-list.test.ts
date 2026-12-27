import { expect, it } from "vitest";
import { parseListing } from "./parse";

const title = (t: string) => parseListing(`2013 Toyota Camry $8,027 204,109 miles\n${t}`).titleStatus;

/** A clean Carfax pasted as text read as a salvage title: the report's list of brands was taken as the car's (Dec 26, 2026). */
it("a report's list of title brands isn't the car's title; its answer is", () => {
  const list = "Damage Brands\nSalvage | Junk | Rebuilt | Fire | Flood | Hail | Lemon\n";
  expect(title(`${list}Guaranteed\nNo Problem\nOdometer Brands\nNot Actual Mileage | Exceeds Mechanical Limits\nGuaranteed\nNo Problem`)).toBe("clean");
  expect(title(`${list}Problem Reported`)).toBe("branded");
  expect(title(`${list}Guaranteed\nNo Problem\nSeller's note: salvage title, repaired`)).toBe("salvage");
  expect(title(list)).toBe("unknown");
});
it("a seller's own words still count", () => {
  expect(title("Title: salvage/rebuilt")).not.toBe("clean");
  expect(title("rebuilt title, was flood")).toBe("rebuilt");
  expect(title("salvage title")).toBe("salvage");
});
