/**
 * Hand-labelled listing pages for the recommendation audit (`npm run audit:picks`): invented cars, sellers and VINs
 * (real check digits), laid out like the sites they stand for. `is` is what a careful reader says about the car, written
 * by hand and never taken from VinVerdict's own output. `vinCar` is what NHTSA would answer for the VIN.
 */
export type Label = { year: number | null; make: string | null; model: string | null; price: number | null; miles: number | null; title?: string; accident?: string };
export type Page = {
  id: string;
  kind: "dealer" | "marketplace" | "private" | "vin-only" | "incomplete" | "conflict";
  /** The browser tab's title line, the car's own lines, and what the site prints below them. */
  tab?: string;
  url?: string;
  car: string[];
  below?: string[];
  vin: string | null;
  vinCar: { year: number; make: string; model: string } | null;
  is: Label;
  /** The VIN really belongs to another car: this must be said, whatever is around it. */
  mismatch?: true;
};

const V = { camry: "4T1BD1FKXDU000108", outback: "4S4BSANC1K3000100", accord: "1HGCV3F43JA000100", sonata: "5NPE34AF5HH000100", jetta: "3VWC57BU7KM000100", mustang: "1FA6P0H78H5000100", sportage: "KNDPM3AC5J7000100", corolla: "5YFBURHEXKP000100" };
const camry = { year: 2013, make: "TOYOTA", model: "Camry" };
const outback = { year: 2019, make: "SUBARU", model: "Outback" };
const accord = { year: 2018, make: "HONDA", model: "Accord" };
const sonata = { year: 2017, make: "HYUNDAI", model: "Sonata" };
const jetta = { year: 2019, make: "VOLKSWAGEN", model: "Jetta" };
const mustang = { year: 2017, make: "FORD", model: "Mustang" };
const sportage = { year: 2018, make: "KIA", model: "Sportage" };
const corolla = { year: 2019, make: "TOYOTA", model: "Corolla" };

export const PAGES: Page[] = [
  { id: "subaru-dealer-camry", kind: "dealer", tab: "Used 2013 Toyota Camry Hybrid For Sale at Lakeside Subaru", url: "https://www.lakesidesubaru.example/used/Toyota/2013-Toyota-Camry-Hybrid-marlow-il-1a2b.htm",
    car: ["2013 Toyota Camry Hybrid XLE", "Used", "$8,027Total", "View price details", "Lakeside Subaru", "Odometer", "204,109 miles", "Transmission", "eCVT", "VIN", V.camry, "Stock Number", "46830B"],
    vin: V.camry, vinCar: camry, is: { year: 2013, make: "Toyota", model: "Camry", price: 8027, miles: 204109 } },
  { id: "toyota-dealer-outback", kind: "dealer", tab: "Pre-Owned 2019 Subaru Outback 2.5i in Elmford | Elmford Toyota",
    car: ["2019 Subaru Outback 2.5i Premium", "Internet Price $17,995", "Mileage 71,204 miles", "Exterior Magnetite Gray", `VIN: ${V.outback}`, "Stock: T5521A"],
    vin: V.outback, vinCar: outback, is: { year: 2019, make: "Subaru", model: "Outback", price: 17995, miles: 71204 } },
  { id: "honda-dealer-accord", kind: "dealer",
    car: ["Certified Pre-Owned 2018 Honda Accord Hybrid EX-L", "Sale Price: $18,450", "62,118 miles", `VIN ${V.accord}`, "Clean title", "One owner"],
    vin: V.accord, vinCar: accord, is: { year: 2018, make: "Honda", model: "Accord", price: 18450, miles: 62118, title: "clean" } },
  { id: "nissan-dealer-sonata", kind: "dealer",
    car: ["Used 2017 Hyundai Sonata SE", "Our Price $10,488", "Odometer: 88,031 miles", `VIN: ${V.sonata}`, "Stock # N9921"],
    vin: V.sonata, vinCar: sonata, is: { year: 2017, make: "Hyundai", model: "Sonata", price: 10488, miles: 88031 } },
  { id: "chevy-dealer-jetta", kind: "dealer",
    car: ["2019 Volkswagen Jetta S", "Price $12,900", "54,870 miles", "Front-wheel drive", `VIN ${V.jetta}`, "1 accident reported"],
    vin: V.jetta, vinCar: jetta, is: { year: 2019, make: "Volkswagen", model: "Jetta", price: 12900, miles: 54870, accident: "reported" } },
  { id: "honda-dealer-mustang", kind: "dealer",
    car: ["2017 Ford Mustang GT", "Asking Price $23,750", "Mileage: 49,300 miles", `VIN: ${V.mustang}`, "Rebuilt title"],
    vin: V.mustang, vinCar: mustang, is: { year: 2017, make: "Ford", model: "Mustang", price: 23750, miles: 49300, title: "rebuilt" } },
  { id: "independent-sportage", kind: "dealer",
    car: ["2018 Kia Sportage LX", "$13,995", "76,415 miles", "All-wheel drive", `VIN: ${V.sportage}`],
    vin: V.sportage, vinCar: sportage, is: { year: 2018, make: "Kia", model: "Sportage", price: 13995, miles: 76415 } },
  { id: "independent-corolla", kind: "dealer",
    car: ["2019 Toyota Corolla LE", "Cash price: $13,200", "Miles: 91,022", `VIN: ${V.corolla}`, "Clean title"],
    vin: V.corolla, vinCar: corolla, is: { year: 2019, make: "Toyota", model: "Corolla", price: 13200, miles: 91022, title: "clean" } },
  { id: "marketplace-accord", kind: "marketplace", url: "https://www.carlist.example/vehicledetail/8f2c/",
    car: ["Used 2018 Honda Accord Hybrid Touring", "62,900 mi.", "$19,300", "Good Deal", "Basics", "Exterior color", "White", "VIN", V.accord, "Vehicle history", "Accidents or damage", "None reported", "Clean title", "Yes"],
    below: ["Seller's notes", "Great car."], vin: V.accord, vinCar: accord, is: { year: 2018, make: "Honda", model: "Accord", price: 19300, miles: 62900 } },
  { id: "marketplace-camry", kind: "marketplace",
    car: ["2013 Toyota Camry Hybrid LE", "$9,480", "131,007 miles", "Fees not disclosed", `VIN: ${V.camry}`, "At least 1 accident or damage reported"],
    vin: V.camry, vinCar: camry, is: { year: 2013, make: "Toyota", model: "Camry", price: 9480, miles: 131007, accident: "reported" } },
  { id: "marketplace-outback", kind: "marketplace",
    car: ["2019 Subaru Outback Limited", "$19,875", "58,340 mi", `VIN ${V.outback}`, "No accidents reported"],
    vin: V.outback, vinCar: outback, is: { year: 2019, make: "Subaru", model: "Outback", price: 19875, miles: 58340, accident: "none" } },
  { id: "facebook-sonata", kind: "private",
    car: ["2017 Hyundai Sonata", "$9,800", "Listed 2 days ago in Dover, NJ", "About this vehicle", "Driven 97,450 miles", "Seller's description", `Runs great, clean title in hand. VIN ${V.sonata}`],
    vin: V.sonata, vinCar: sonata, is: { year: 2017, make: "Hyundai", model: "Sonata", price: 9800, miles: 97450, title: "clean" } },
  { id: "craigslist-corolla", kind: "private",
    car: ["2019 Toyota Corolla - $12,400 (Edison)", "odometer: 83,500 miles", "title status: clean", `VIN: ${V.corolla}`, "Selling because I moved. No accidents."],
    vin: V.corolla, vinCar: corolla, is: { year: 2019, make: "Toyota", model: "Corolla", price: 12400, miles: 83500, title: "clean", accident: "none" } },
  { id: "private-mustang", kind: "private",
    car: ["2017 Ford Mustang EcoBoost", "$17,900 cash", "61,250 miles", `VIN ${V.mustang}`, "Salvage title, repaired after a front hit."],
    vin: V.mustang, vinCar: mustang, is: { year: 2017, make: "Ford", model: "Mustang", price: 17900, miles: 61250, title: "salvage", accident: "reported" } },
  { id: "km-odometer", kind: "dealer",
    car: ["2018 Kia Sportage EX", "Price: $12,750", "Odometer: 120,000 km", `VIN: ${V.sportage}`],
    vin: V.sportage, vinCar: sportage, is: { year: 2018, make: "Kia", model: "Sportage", price: 12750, miles: 74565 } },
  { id: "no-price", kind: "incomplete",
    car: ["2019 Volkswagen Jetta SEL", "Call for price", "41,880 miles", `VIN: ${V.jetta}`],
    vin: V.jetta, vinCar: jetta, is: { year: 2019, make: "Volkswagen", model: "Jetta", price: null, miles: 41880 } },
  { id: "no-miles", kind: "incomplete",
    car: ["2018 Honda Accord Hybrid", "Sale Price $17,600", `VIN: ${V.accord}`, "Stock: A113"],
    vin: V.accord, vinCar: accord, is: { year: 2018, make: "Honda", model: "Accord", price: 17600, miles: null } },
  { id: "vin-in-notes", kind: "dealer",
    car: ["2019 Subaru Outback Touring", "Price $21,300", "45,900 miles", "Dealer notes", `This 2019 Subaru Outback Touring just arrived. VIN ${V.outback}.`],
    vin: V.outback, vinCar: outback, is: { year: 2019, make: "Subaru", model: "Outback", price: 21300, miles: 45900 } },
  // The ad's own heading and its VIN are two different cars: a real conflict, never explained away.
  { id: "real-conflict-model", kind: "conflict", mismatch: true,
    car: ["2019 Toyota Corolla LE", "Price $11,900", "60,200 miles", `VIN: ${V.sonata}`],
    vin: V.sonata, vinCar: sonata, is: { year: 2019, make: "Toyota", model: "Corolla", price: 11900, miles: 60200 } },
  { id: "real-conflict-year", kind: "conflict", mismatch: true,
    car: ["2016 Toyota Camry Hybrid SE", "Price $12,300", "99,800 miles", `VIN: ${V.camry}`],
    vin: V.camry, vinCar: camry, is: { year: 2016, make: "Toyota", model: "Camry", price: 12300, miles: 99800 } },
];

/** New cars in a dealer site's menu, never the car for sale. None of them is a car in PAGES. */
const MENUS = [
  ["2026 Crosstrek", "2026 Crosstrek Hybrid", "2026 Ascent", "2026 Forester Wilderness", "2026 Outback Pre-Pro", "2026 Subaru BRZ"],
  ["New 2026 Toyota Camry", "New 2026 Toyota RAV4", "2026 Tacoma"],
  ["The All-New 2026 Honda CR-V", "2026 Honda Civic Hybrid"],
  ["2026 Outback"],
];
const rng = (seed: number) => () => {
  seed = (seed * 1_664_525 + 1_013_904_223) >>> 0;
  return seed / 2 ** 32;
};

export type Variant = { name: string; text: string };
/** The same car, with something around it changed. Nothing here may change what the page says about the car. */
export function variantsOf(p: Page, seed: number): Variant[] {
  const r = rng(seed);
  const pick = <T,>(x: T[]): T => x[Math.floor(r() * x.length)];
  const lines = [...(p.url ? [p.url] : []), ...(p.tab ? [p.tab] : []), ...p.car, ...(p.below ?? [])];
  const head = [...(p.url ? [p.url] : []), ...(p.tab ? [p.tab] : [])];
  const own = [...p.car, ...(p.below ?? [])];
  const chrome = ["New", "Used", "Service", "Why buy from us?"];
  const menu = (m: string[]) => [...head, ...chrome, ...m, "Showroom", "Hours and directions", ...own];
  const m = pick(MENUS);
  const tile = (good: boolean) => ["Similar vehicles", good ? "2016 Mazda CX-5 Touring" : "2015 Nissan Altima S", good ? "$6,995" : "$22,900", good ? "38,000 miles" : "188,000 miles", good ? "No accidents reported. Clean title" : "Salvage title. 3 accidents reported"];
  return [
    { name: "as printed", text: lines.join("\n") },
    { name: "menu above", text: menu(m).join("\n") },
    { name: "menu above, joined into one line", text: menu(m).join(" ") },
    { name: "menu in another order", text: menu([...m].reverse()).join("\n") },
    { name: "single new-car banner", text: menu(["2026 Outback"]).join("\n") },
    { name: "banner with an offer", text: menu(["2026 Toyota Corolla Cross from $24,135", "Lease a 2026 Honda Pilot for $399/mo"]).join("\n") },
    { name: "another make in the dealer's name", text: [...head, `${pick(["Hillview Subaru", "Route 9 Honda", "Northgate Toyota", "Parkway Kia"])}`, "Open today", ...own].join("\n") },
    { name: "cheaper clean car below", text: [...lines, ...tile(true)].join("\n") },
    { name: "damaged car below", text: [...lines, ...tile(false)].join("\n") },
    { name: "menu above and other cars below", text: [...menu(m), ...tile(r() < 0.5)].join("\n") },
  ];
}
