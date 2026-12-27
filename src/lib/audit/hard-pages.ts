/**
 * Harder pages for the recommendation audit, laid out unlike the ones in pages.ts: facts in a table with the title only
 * in the footer, a bar that repeats this car's price, a compare block or a VIN of another car above, a trade-in example,
 * finance text, kilometers in French, capitals, lines out of order, a results page. Invented dealers and cars. The labels
 * were written from the text, by hand, before VinVerdict read any of them (2026-12-26, the independent check).
 */
import type { Label, Page } from "./pages";
import { vinCheckDigit } from "@/lib/vin";

/** An invented VIN with its check digit filled in. */
export const synth = (v: string) => v.slice(0, 8) + vinCheckDigit(v) + v.slice(9);

export type HardPage = Page & {
  /** Fields a careful reader may leave open here: "not sure" is right too, another value never is. */
  open?: (keyof Label)[];
  /** The page isn't about one car: naming one is wrong. */
  noCar?: true;
};

const VIN = {
  cx5: synth("JM3KFBDM0J0000201"), rogue: synth("KNMAT2MV0HP000202"), crv: synth("2HKRW2H80HH000203"), malibu: synth("1G1ZD5ST0KF000204"),
  escape: synth("1FMCU0GX0GU000205"), cherokee: synth("1C4RJFBG0FC000206"), tiguan: synth("3VV2B7AX0LM000207"), prius: synth("JTDKN3DU0F0000208"),
  xc60: synth("YV4A22RK0K1000209"), camry16: synth("4T1BF1FK0GU000210"), camry18: synth("4T1B31HK0JU000211"), elantra: synth("5NPD84LF0JH000212"),
  rx: synth("2T2BZMCA0GC000213"), rogue2: synth("5N1AT2MT0HC000214"),
  mini: synth("WMWXP7C50E2000301"), ram: synth("1C6RR7LT0ES000302"), soul: synth("KNDJP3A50G7000303"), q5: synth("WA1LFAFP0FA000304"),
  terrain: synth("2GKALMEK0C6000305"), legacy: synth("4S3BNAA60H3000306"), g70: synth("KMTG34LE0KU000307"),
};
const nhtsa = (year: number, make: string, model: string) => ({ year, make, model });

export const HARD: HardPage[] = [
  // Specs as a table (tabs), no heading: the car's name is only in the page's footer.
  { id: "table-title-in-footer-cx5", kind: "dealer",
    car: ["Year\t2018", "Make\tMazda", "Model\tCX-5", "Trim\tTouring", "Price\t$16,450", "Mileage\t58,211 miles", "Drivetrain\tAWD", `VIN\t${VIN.cx5}`, "Stock\tP2207"],
    below: ["Hours: Mon-Sat 9:00 AM - 7:00 PM", "© 2026 Harbor Ford. Used 2018 Mazda CX-5 Touring in Seacliff, NJ"],
    vin: VIN.cx5, vinCar: nhtsa(2018, "MAZDA", "CX-5"), is: { year: 2018, make: "Mazda", model: "CX-5", price: 16450, miles: 58211 } },
  // A bar stuck to the top repeats this car's name and price, then the menu, then the car.
  { id: "sticky-bar-rogue", kind: "dealer",
    car: ["2017 Nissan Rogue SV", "$12,995", "Check availability", "Call us", "New", "2026 Toyota Camry from $29,000", "2026 Toyota RAV4 from $31,900", "Specials", "2017 Nissan Rogue SV", "Selling price $12,995", "71,340 miles", `VIN ${VIN.rogue}`, "Automatic, front-wheel drive"],
    vin: VIN.rogue, vinCar: nhtsa(2017, "NISSAN", "Rogue"), is: { year: 2017, make: "Nissan", model: "Rogue", price: 12995, miles: 71340 } },
  // Other cars with their own prices and odometers in a compare block above this one.
  { id: "compare-block-above-crv", kind: "dealer",
    car: ["Compare with", "2018 Toyota RAV4 LE", "$17,900", "62,000 miles", "2019 Nissan Rogue S", "$15,200", "71,000 miles", "Vehicle details", "2017 Honda CR-V EX", "Price: $16,700", "Odometer: 66,480 miles", `VIN: ${VIN.crv}`, "2017 Honda CR-V EX for sale in Millbrook, NJ"],
    vin: VIN.crv, vinCar: nhtsa(2017, "HONDA", "CR-V"), is: { year: 2017, make: "Honda", model: "CR-V", price: 16700, miles: 66480 }, open: ["price", "miles"] },
  // The trade-in tool gives an example car with miles.
  { id: "trade-in-widget-malibu", kind: "dealer",
    car: ["What's your trade worth?", "Example: 2014 Honda Civic, 85,000 miles", "Get my offer", "2019 Chevrolet Malibu LT", "No-haggle price $13,488", "47,902 miles", `VIN: ${VIN.malibu}`, "Jet black interior"],
    vin: VIN.malibu, vinCar: nhtsa(2019, "CHEVROLET", "Malibu"), is: { year: 2019, make: "Chevrolet", model: "Malibu", price: 13488, miles: 47902 }, open: ["miles"] },
  // Finance text full of other years and dollars.
  { id: "finance-years-escape", kind: "dealer",
    car: ["0% APR for 72 months on select 2025 and 2026 models. Offer ends 1/2/2027.", "$2,000 cash down, as low as $289/mo", "2016 Ford Escape SE", "Dealer price $9,950", "92,115 miles", `VIN: ${VIN.escape}`, "Payment estimate: $189/mo for 60 months at 8.9% APR, $1,000 down"],
    vin: VIN.escape, vinCar: nhtsa(2016, "FORD", "Escape"), is: { year: 2016, make: "Ford", model: "Escape", price: 9950, miles: 92115 }, open: ["price"] },
  // Two VINs: the car seen before this one is printed first, with its own VIN, price and miles.
  { id: "two-vins-cherokee", kind: "dealer", tab: "2015 Jeep Grand Cherokee Limited | Pinehill Auto Center",
    car: ["You recently viewed", "2020 Volkswagen Tiguan SE", "$18,900", "40,100 miles", `VIN ${VIN.tiguan}`, "Vehicle overview", "2015 Jeep Grand Cherokee Limited", "Our price $14,750", "98,660 miles", `VIN ${VIN.cherokee}`, "4WD", "2015 Jeep Grand Cherokee Limited: heated leather seats, tow package"],
    vin: VIN.cherokee, vinCar: nhtsa(2015, "JEEP", "Grand Cherokee"), is: { year: 2015, make: "Jeep", model: "Grand Cherokee", price: 14750, miles: 98660 }, open: ["year", "make", "model", "price", "miles"] },
  // French, kilometers, the year after the name, spaces in the numbers.
  { id: "french-km-prius", kind: "dealer",
    car: ["Toyota Prius 2015 d'occasion", "Prix : 11 495 $", "Kilométrage : 148 000 km", "Transmission : automatique", `NIV : ${VIN.prius}`, "Aucun accident déclaré"],
    vin: VIN.prius, vinCar: nhtsa(2015, "TOYOTA", "Prius"), is: { year: 2015, make: "Toyota", model: "Prius", price: 11495, miles: 91963 }, open: ["price", "miles"] },
  // All capitals, the store's own make in every line above.
  { id: "capitals-xc60", kind: "dealer",
    car: ["WESTBROOK CHEVROLET BUICK GMC", "NEW 2026 CHEVROLET EQUINOX", "NEW 2026 BUICK ENVISION", "PRE-OWNED 2019 VOLVO XC60 T5 MOMENTUM", "PRICE: $21,300", "MILES: 61,044", `VIN: ${VIN.xc60}`, "ALL WHEEL DRIVE", "CLEAN TITLE"],
    vin: VIN.xc60, vinCar: nhtsa(2019, "VOLVO", "XC60"), is: { year: 2019, make: "Volvo", model: "XC60", price: 21300, miles: 61044, title: "clean" } },
  // Screenshot text with its lines out of order: the VIN and miles come before the car's name.
  { id: "shuffled-lines-rogue", kind: "marketplace",
    car: ["$11,200", `VIN ${VIN.rogue2}`, "88,407 miles", "Message seller", "2026 Nissan Murano now in stock", "2017 Nissan Rogue SL", "Listed 3 days ago in Fairview, NJ"],
    vin: VIN.rogue2, vinCar: nhtsa(2017, "NISSAN", "Rogue"), is: { year: 2017, make: "Nissan", model: "Rogue", price: 11200, miles: 88407 }, open: ["year", "make", "model"] },
  // Labels only, run together, no heading; a new-car banner above.
  { id: "print-sheet-camry", kind: "dealer",
    car: ["Shop the 2026 Honda Accord", `Year: 2018 Make: Toyota Model: Camry Hybrid Trim: SE Mileage: 64,221 Price: $17,250 VIN: ${VIN.camry18} Stock #: H881`],
    vin: VIN.camry18, vinCar: nhtsa(2018, "TOYOTA", "Camry"), is: { year: 2018, make: "Toyota", model: "Camry", price: 17250, miles: 64221 }, open: ["year", "make", "model"] },
  // The seller's other cars above are the same model from other years.
  { id: "same-model-other-years-camry", kind: "marketplace",
    car: ["More from this seller", "2012 Toyota Camry LE $6,500", "2014 Toyota Camry SE $8,200", "About this vehicle", "2016 Toyota Camry XLE", "$10,900", "Driven 104,300 miles", `VIN: ${VIN.camry16}`, "Title: clean"],
    vin: VIN.camry16, vinCar: nhtsa(2016, "TOYOTA", "Camry"), is: { year: 2016, make: "Toyota", model: "Camry", price: 10900, miles: 104300, title: "clean" }, open: ["price"] },
  // The dealer's notes name the car it was traded for.
  { id: "notes-name-a-trade-elantra", kind: "dealer",
    car: ["2018 Hyundai Elantra SEL", "$10,250", "77,518 miles", `VIN ${VIN.elantra}`, "Local trade: its owner bought a new 2024 Hyundai Tucson from us with 12 miles on it."],
    vin: VIN.elantra, vinCar: nhtsa(2018, "HYUNDAI", "Elantra"), is: { year: 2018, make: "Hyundai", model: "Elantra", price: 10250, miles: 77518 } },
  // Certified-program miles above the odometer, and a breadcrumb.
  { id: "warranty-miles-rx", kind: "dealer",
    car: ["Home > Used > Lexus > RX 350", "Compare the 2026 Lexus NX", "Certified: 2 years / 100,000 total miles limited warranty", "2016 Lexus RX 350 Base", "$24,988", "Mileage", "74,310", `VIN: ${VIN.rx}`],
    vin: VIN.rx, vinCar: nhtsa(2016, "LEXUS", "RX"), is: { year: 2016, make: "Lexus", model: "RX", price: 24988, miles: 74310 }, open: ["miles"] },
  // A results page: three cars, none of them "the" car.
  { id: "results-page", kind: "incomplete", noCar: true,
    car: ["3 vehicles found", "2018 Mazda CX-5 Touring", "$16,450", "58,211 miles", `VIN ${VIN.cx5}`, "2017 Nissan Rogue SV", "$12,995", "71,340 miles", `VIN ${VIN.rogue}`, "2016 Ford Escape SE", "$9,950", "92,115 miles", `VIN ${VIN.escape}`, "Page 1 of 1"],
    vin: null, vinCar: null, is: { year: null, make: null, model: null, price: null, miles: null } },
];

/** A second batch, written after the reader was fixed for the first and labelled before it read them: does the fix hold elsewhere? */
export const HELD_OUT: HardPage[] = [
  // Makes the reader has no model list for: under a menu, the only car it knew was the menu's.
  { id: "unlisted-make-mini", kind: "dealer",
    car: ["2014 MINI Cooper S Hardtop", "Price $9,480", "70,115 miles", `VIN: ${VIN.mini}`, "6-speed automatic"],
    vin: VIN.mini, vinCar: nhtsa(2014, "MINI", "Cooper"), is: { year: 2014, make: "Mini", model: "Cooper", price: 9480, miles: 70115 }, open: ["year", "make", "model"] },
  { id: "unlisted-make-ram", kind: "dealer",
    car: ["Pre-Owned 2014 Ram 1500 Big Horn", "Internet price: $16,900", "Mileage: 109,870 miles", `VIN: ${VIN.ram}`],
    vin: VIN.ram, vinCar: nhtsa(2014, "RAM", "1500"), is: { year: 2014, make: "Ram", model: "1500", price: 16900, miles: 109870 }, open: ["year", "make", "model"] },
  // A dealer's email: another car offered between this one and its VIN.
  { id: "email-offers-another-soul", kind: "incomplete",
    car: ["Re: 2016 Kia Soul Plus", "Thanks for asking about the 2016 Kia Soul Plus. It is $8,995 and has 84,210 miles.", "We also have a 2018 Kia Forte LX at $10,995 with 60,000 miles.", `The VIN for the Soul is ${VIN.soul}.`],
    vin: VIN.soul, vinCar: nhtsa(2016, "KIA", "Soul"), is: { year: 2016, make: "Kia", model: "Soul", price: 8995, miles: 84210 }, open: ["year", "make", "model", "price", "miles"] },
  // A sale-lane listing: a bid is never the price.
  { id: "lane-bid-q5", kind: "marketplace",
    car: ["LOT 2231", "2015 AUDI Q5 2.0T PREMIUM", "ODOMETER 101,442 MI (ACTUAL)", "CURRENT BID $7,200", "BUY NOW $9,900", `VIN ${VIN.q5}`],
    vin: VIN.q5, vinCar: nhtsa(2015, "AUDI", "Q5"), is: { year: 2015, make: "Audi", model: "Q5", price: 9900, miles: 101442 }, open: ["price"] },
  // A dated history of the car under its facts: older miles, other years.
  { id: "history-timeline-terrain", kind: "dealer",
    car: ["2012 GMC Terrain SLE", "$7,450", "118,200 miles", `VIN ${VIN.terrain}`, "Service history", "03/2016 Inspection, 45,310 miles", "08/2019 Oil change, 79,005 miles", "2021 Tires replaced"],
    vin: VIN.terrain, vinCar: nhtsa(2012, "GMC", "Terrain"), is: { year: 2012, make: "GMC", model: "Terrain", price: 7450, miles: 118200 }, open: ["miles"] },
  // Everything on one heading line, with an old price and a "below market" figure.
  { id: "one-line-heading-legacy", kind: "marketplace",
    car: ["2017 Subaru Legacy 2.5i - $13,900 - 68,420 mi", "Great price: $1,120 below market", "Was $14,900", `VIN: ${VIN.legacy}`],
    vin: VIN.legacy, vinCar: nhtsa(2017, "SUBARU", "Legacy"), is: { year: 2017, make: "Subaru", model: "Legacy", price: 13900, miles: 68420 }, open: ["price"] },
  // The store sells the same make new.
  { id: "same-make-store-g70", kind: "dealer",
    car: ["Genesis of Oakdale", "2026 Genesis GV70 from $48,985", "2019 Genesis G70 3.3T Sport", "Total price $22,640", "55,731 miles", `VIN: ${VIN.g70}`],
    vin: VIN.g70, vinCar: nhtsa(2019, "GENESIS", "G70"), is: { year: 2019, make: "Genesis", model: "G70", price: 22640, miles: 55731 } },
  // One ad, two cars for sale.
  { id: "two-for-sale", kind: "private", noCar: true,
    car: ["Selling both my cars", "2012 Honda Civic LX, 140,000 miles, $5,500", "2015 Nissan Altima S, 99,000 miles, $7,200", "Clean titles in hand"],
    vin: null, vinCar: null, is: { year: null, make: null, model: null, price: null, miles: null } },
];
