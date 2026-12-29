import "server-only";

/**
 * Service schedules, each copied from the maker's own maintenance guide or owner's manual for that model year (`source`,
 * read on `READ`). A car whose guide couldn't be read has none, and its service stays unsettled: nothing here comes from
 * memory or from another site. ./service.ts compares a car's records with them; ./stamp.ts puts one on each found car.
 *
 * - The maker's normal schedule. Dirt roads, towing, taxi use and short trips in the cold ask for more, and no record
 *   shows how a car was driven: `note` says so.
 * - Every item the guide lists is here, also those no history report names (`id: null`). Left out: Toyota's fuel additive
 *   for Hawaii and the islands, Hyundai's for when no Top Tier gas is sold, and work only for a transmission the policy
 *   already rules out.
 * - An item for one engine or drive only (`only`) is kept unless NHTSA's decode shows the car has another.
 */
import type { DecodedVin } from "@/lib/nhtsa/parse";
import type { ServiceItem } from "@/lib/evidence/history-detail";
import type { Schedule, ScheduleItem } from "./service";
import { decodedName, type Spec } from "./spec";

export const READ = "2026-12-27";

type Only = "awd" | "v6" | "2.5T";
type Item = ScheduleItem & { only?: Only };
type Entry = {
  make: string;
  /** Lower case, letters and digits only, without the word "hybrid". */
  models: string[];
  years: [number, number];
  /** Null: the guide covers every version sold those years. */
  hybrid: boolean | null;
  /** The guide is the sedan's; another body with this name has its own. */
  sedan?: true;
  /** The only engine size the guide's schedule is for. */
  litres?: number;
  source: (year: number) => string;
  items: (year: number) => Item[];
  through?: Schedule["through"];
  note: string;
  reminder?: string;
};

const it = (id: ServiceItem | null, label: string, miles: number | null, months: number | null, more: Partial<Item> = {}): Item => ({ id, label, miles, months, ...more });
/** The same interval for several items no report names. */
const look = (miles: number | null, months: number | null, ...labels: string[]): Item[] => labels.map((l) => it(null, l, miles, months));

// Toyota: the "Warranty & Maintenance Guide" of each model year, its maintenance log from 5,000 miles to 120,000.
const TOYOTA = "https://assets.sia.toyota.com/publications/en/omms-s";
const yy = (y: number) => String(y % 100).padStart(2, "0");
const mms = (y: number, name: string, file = `T-MMS-${yy(y)}${name}`) => `${TOYOTA}/T-MMS-${yy(y)}${name}/pdf/${file}.pdf`;
const TOYOTA_NOTE = "the maker's normal schedule: dirt roads, towing, taxi use or short trips in the cold ask for more";
const TOYOTA_LOG = { miles: 120_000, months: 144 };

type ToyotaLog = {
  /** The oil that makes the 10,000-mile oil change right. Null: every 5,000 miles whatever the oil. */
  oil: string | null;
  /** Cabin filter: replaced every 10,000 or 30,000 miles, and looked at (or cleaned) halfway. Null: none in the log. */
  cabin: 10_000 | 30_000 | null;
  halfway?: string;
  /** The first lines of each visit: the floor mat and the fluid levels (not in the 2010 Yaris log), the wipers (from 2014). */
  mat?: false;
  wipers?: true;
  hybrid?: true;
  belts?: true;
  /** Its line about the transmission. */
  gearbox: string;
  diff?: true;
  valves?: true;
  /** The hybrid battery's cooling filter: checked every 5,000 miles, cleaned every 20,000. */
  hvFilter?: true;
  more?: Item[];
};
const LEAKS = "transmission leak check";
const FLUID = "transmission fluid check";

function toyotaLog(o: ToyotaLog): Item[] {
  return [
    o.oil ? it("oil", "Oil change", 10_000, 12, { short: { miles: 5_000, months: 6, unless: o.oil } }) : it("oil", "Oil change", 5_000, 6),
    it("tire-rotation", "Tire rotation", 5_000, 6),
    it("engine-air-filter", "Engine air filter", 30_000, 36),
    ...(o.cabin ? [it("cabin-air-filter", "Cabin air filter", o.cabin, o.cabin === 10_000 ? 12 : 36)] : []),
    // The log's page is at 100,000; its explanation adds "every 50,000 miles/60 months thereafter". A hybrid's inverter
    // coolant is first due at 150,000 miles, after the log ends.
    it("coolant", "Engine coolant", 50_000, 60, { first: { miles: 100_000, months: 120 } }),
    it("spark-plugs", "Spark plugs", 120_000, 144),
    it("brake-inspection", "Brake check", 5_000, 6),
    ...(o.mat === false ? [] : look(5_000, 6, "floor mat check", "fluid level check")),
    ...(o.wipers ? look(5_000, 6, "wiper blade check") : []),
    ...(o.hvFilter ? [...look(5_000, 6, "hybrid battery cooling filter check"), ...look(20_000, 24, "hybrid battery cooling filter cleaning")] : []),
    ...(o.halfway ? [it(null, o.halfway, 30_000, 36, { first: { miles: 15_000, months: 18 } })] : []),
    ...look(15_000, 18, "ball joint check", "brake line check", "drive shaft boot check", o.hybrid ? "engine and inverter coolant check" : "coolant check", "exhaust check", "radiator check", "steering gear check", "steering linkage check"),
    ...look(30_000, 36, o.gearbox, "fuel line check", "fuel cap gasket check"),
    ...(o.diff ? look(30_000, 36, "front differential oil check") : []),
    ...(o.valves ? look(60_000, 72, "valve clearance check") : []),
    ...(o.belts ? [it(null, "drive belt check", 15_000, 18, { first: { miles: 60_000, months: 72 } })] : []),
    ...(o.more ?? []),
  ];
}

/** Built by Mazda (Yaris iA, 2019 and 2020 Yaris sedan): Toyota's log for it runs in steps of 7,500 miles or 6 months. */
const yarisSedan = (kit: boolean): Item[] => [
  it("oil", "Oil change", 7_500, 6),
  it("tire-rotation", "Tire rotation", 7_500, 6),
  it("cabin-air-filter", "Cabin air filter", 30_000, 24),
  it("engine-air-filter", "Engine air filter", 37_500, 30),
  it("spark-plugs", "Spark plugs", 75_000, 60),
  // The log puts it at 120,000 miles or 96 months, its explanation at 120 months: the sooner one.
  it("coolant", "Engine coolant", 60_000, 60, { first: { miles: 120_000, months: 96 } }),
  it("brake-inspection", "Brake check", 7_500, 6),
  ...look(7_500, 6, "floor mat check", "fluid level check", "wiper blade check"),
  ...look(15_000, 12, "ball joint check", "coolant check", "radiator check", "steering gear check", ...(kit ? ["flat tire kit check"] : [])),
  it(null, "cabin air filter check", 30_000, 24, { first: { miles: 15_000, months: 12 } }),
  ...look(30_000, 24, "body and chassis bolts tightened", "transmission fluid check", "brake line check", "drive shaft boot check", "steering linkage check", "fuel line check", "fuel cap gasket check"),
  ...look(37_500, 30, "drive belt check"),
  ...look(45_000, 36, "exhaust check"),
  ...look(60_000, 48, "emission hose check"),
];

const CAMRY_HV_FILE: Record<number, string> = {
  2012: "2012_Toyota_Camry%20Hybrid_WMG", 2013: "2013_Toyota_Camry_Hybrid_WMG", 2014: "2014_Toyota_CamryHV_WMG_lr", 2015: "2015_Toyota_Camry%20Hybrid_WMG_lr", 2016: "2016_Toyota_Camry_Hybrid_WMG",
};
const COROLLA_FILE: Record<number, string> = {
  2010: "2010_Corolla_WMG_lr", 2012: "2012_Toyota_Corolla_WMG", 2013: "2013_Toyota_Corolla_WMG_lr", 2014: "2014_Toyota_Corolla_WMG", 2015: "2015_Toyota_Corolla_WMG",
};
const YARIS_FILE: Record<number, string> = { 2010: "2010_Yaris_WMG_lr", 2012: "2012_Toyota_Yaris_WMG" };
const RECOMMENDED = "the oil it recommends";
const VACUUM = "brake vacuum pump (some engines)";
const toyota = (models: string[], years: [number, number], hybrid: boolean | null, source: Entry["source"], items: Entry["items"], more: Partial<Entry> = {}): Entry => ({ make: "toyota", models, years, hybrid, source, items, through: TOYOTA_LOG, note: TOYOTA_NOTE, ...more });

// Mazda: "Scheduled Maintenance" of each model year's owner's manual, its normal schedule (Schedule 1) for the US. After
// the printed period it says to go on at the same intervals, so there's no end to it.
const MAZDA = "https://www.mazdausa.com/siteassets/pdf/owners-optimized";
const mazda3 = (y: number) =>
  y >= 2020 ? `${MAZDA}/${y}/${y === 2020 ? "m3" : "mazda3"}-sedan/${y}-mazda3-sedan-scheduled-maintenance.pdf`
  : `${MAZDA}/${y}/mazda3-4door/${y}-mazda3-${y === 2016 ? "4-door-scheduled-maintenance" : y >= 2017 ? "scheduled-maintenance" : "maintenance-schedule"}.pdf`;
/** The first coolant lasts 120,000 miles or ten years; until 2016 the guide gives another kind four years. */
const mazdaCoolant = (y: number) => it("coolant", "Engine coolant", 60_000, 60, { first: { miles: 120_000, months: 120 }, ...(y <= 2016 ? { short: { miles: 60_000, months: 48, unless: "FL22 coolant" } } : {}) });
const underneath = (step: number): Item[] => look(2 * step, 24, "brake line check", "fuel line check", "steering check", "suspension, ball joint and wheel bearing check", "drive shaft boot check", "body and chassis bolts tightened");

const mazda3Items = (y: number): Item[] =>
  y <= 2013 ? [
    it("oil", "Oil change", 7_500, 6), it("tire-rotation", "Tire rotation", 7_500, null), it("cabin-air-filter", "Cabin air filter", 30_000, 24), it("engine-air-filter", "Engine air filter", 37_500, 30),
    it("spark-plugs", "Spark plugs", 75_000, null), mazdaCoolant(y), it("brake-inspection", "Brake check", 15_000, 12),
    ...look(7_500, 6, "locks and hinges lubricated"),
    ...underneath(15_000), ...look(37_500, 30, "drive belt check"), ...look(45_000, 60, "exhaust check"), ...look(60_000, 48, "emission hose check"),
    ...look(75_000, null, y >= 2012 ? "valve clearance check (not on SKYACTIV engines)" : "valve clearance check"),
  ]
  : y <= 2016 ? [
    it("oil", "Oil change", 10_000, 12), it("tire-rotation", "Tire rotation", y === 2014 ? 7_500 : 5_000, null), it("cabin-air-filter", "Cabin air filter", 30_000, 24), it("engine-air-filter", "Engine air filter", 37_500, 36),
    it("spark-plugs", "Spark plugs", 75_000, null), mazdaCoolant(y), it("brake-inspection", "Brake check", 10_000, 12),
    ...underneath(10_000), ...look(30_000, 36, "drive belt check"), ...look(40_000, 48, "exhaust check", "emission hose check"),
  ]
  : y <= 2018 ? [
    it("oil", "Oil change", 7_500, 12), it("tire-rotation", "Tire rotation", 7_500, null), it("cabin-air-filter", "Cabin air filter", 30_000, 24), it("engine-air-filter", "Engine air filter", 37_500, 36),
    it("spark-plugs", "Spark plugs", 75_000, null), mazdaCoolant(y), it("brake-inspection", "Brake check", 7_500, 12),
    ...underneath(7_500), ...look(22_500, 36, "drive belt check"), ...look(30_000, 48, "emission hose check"), ...look(37_500, 60, "exhaust check"), ...look(null, 12, "flat tire kit check"),
  ]
  : [
    it("oil", "Oil change", 10_000, 12), it("tire-rotation", "Tire rotation", 10_000, null), it("cabin-air-filter", "Cabin air filter", 30_000, 24), it("engine-air-filter", "Engine air filter", 30_000, 36),
    it("spark-plugs", "Spark plugs", 75_000, null), ...(y >= 2021 ? [it("spark-plugs", "Spark plugs (if it has the 2.5 turbo engine)", 40_000, null, { only: "2.5T" as const })] : []),
    it("brake-fluid", "Brake fluid (cars with an electric brake booster)", 20_000, 24), mazdaCoolant(y), it("brake-inspection", "Brake check", 10_000, 12),
    ...look(10_000, 12, "drive belt check", "coolant level check", "brake fluid level check", "tire pressure and wear check", "light check"),
    ...underneath(10_000), ...look(20_000, 24, "vacuum brake booster and hose check (cars that have one)"), ...look(40_000, 48, "exhaust check", "emission hose check"), ...look(null, 12, "flat tire kit check"),
  ];
const mazda = (years: [number, number], note: string): Entry => ({ make: "mazda", models: ["mazda3", "3", "mazda3sedan"], years, hybrid: null, sedan: true, source: mazda3, items: mazda3Items, note });
const MAZDA_NOTE = "the maker's normal schedule: dusty roads, extreme heat or cold, or long idling ask for more";
const MAZDA_FLEXIBLE = "the maker's normal schedule, with the longest time it allows between oil changes: the car's own oil reminder can ask sooner, and dusty roads or extreme weather ask for more";

// Hyundai: the "Scheduled Maintenance" table of each model year's Quick Reference Guide, its normal usage. The table gives
// every interval and no end.
const HYUNDAI = "https://owners.hyundaiusa.com/content/dam/hyundai/us/myhyundai/manuals/glovebox-manual";
const HYUNDAI_FILE: Record<string, string> = {
  elantra2014: "2014-Elantra-Quick-Reference-Guide", elantra2016: "2016_Hyundai_Elantra_QRG", elantra2017: "2017_Hyundai_Elantra_QRG", elantra2021: "2021-Elantra-Quick-Reference-Guide", elantra2022: "2022-Elantra-Quick-Reference-Guide",
  sonata2014: "2014-Sonata-Hybrid-Quick-Reference-Guide", sonata2017: "2017%20Sonata%20Hybrid%20QRG", sonata2018: "2018%20Sonata%20Hybrid%20QRG", sonata2019: "2019%20Sonata%20Hybrid%20QRG", sonata2020: "2020-Sonata-Hybrid-Quick-Reference-Guide", sonata2022: "2022-Sonata-Hybrid-QRG",
};
const FUEL = ["fuel filter check", "fuel tank air filter check"];
/** Every Hyundai table: looked at first after so long, then more often. */
const hyundaiBelt = (step: number, first = 60_000) => it(null, "drive belt check", step, 24, { first: { miles: first, months: 72 } });
const hyundaiCoolant = (first = 120_000, months = 120) => it("coolant", "Engine coolant", 30_000, 24, { first: { miles: first, months } });

const elantraItems = (y: number): Item[] =>
  y <= 2017 ? [
    it("oil", "Oil change", 7_500, 12), it("tire-rotation", "Tire rotation", 7_500, null), it("cabin-air-filter", "Cabin air filter", 15_000, null), it("engine-air-filter", "Engine air filter", 30_000, null),
    it("spark-plugs", "Spark plugs", y === 2017 ? 105_000 : 100_000, y === 2017 ? null : 120), y === 2016 ? hyundaiCoolant(60_000, 60) : hyundaiCoolant(), it("brake-inspection", "Brake check", 15_000, null),
    ...look(7_500, null, "air filter check", "vacuum hose check", ...(y <= 2016 ? ["battery condition check"] : [])),
    ...look(15_000, null, "air conditioning refrigerant check", "brake line check", "drive shaft boot check", "exhaust check", "steering and ball joint check", "suspension bolt check", ...(y <= 2016 ? ["electronic throttle check"] : [])),
    ...look(30_000, null, "brake fluid check", ...FUEL, "fuel line check", "parking brake check", "vapor hose and fuel cap check", ...(y === 2017 ? ["crankcase ventilation hose check"] : [])),
    hyundaiBelt(15_000),
  ]
  : y === 2021 ? [
    it("oil", "Oil change", 7_500, 12), it("tire-rotation", "Tire rotation", 7_500, null), it("cabin-air-filter", "Cabin air filter", null, 12), it("engine-air-filter", "Engine air filter", 30_000, null),
    it("spark-plugs", "Spark plugs", 97_500, null), hyundaiCoolant(), it("brake-inspection", "Brake check", 7_500, null),
    ...look(7_500, null, "air filter check", "vacuum hose check", "air conditioning refrigerant check", "brake line check", "drive shaft boot check", "exhaust check", "steering and ball joint check", "suspension bolt check"),
    ...look(15_000, null, "brake fluid check", "crankcase ventilation hose check", ...FUEL, "parking brake check", "vapor hose and fuel cap check"), ...look(30_000, null, "fuel line check"),
    hyundaiBelt(15_000),
  ]
  : [
    it("oil", "Oil change", 8_000, 12), it("tire-rotation", "Tire rotation", 8_000, null), it("cabin-air-filter", "Cabin air filter", null, 24), it("engine-air-filter", "Engine air filter", 24_000, null),
    it("spark-plugs", "Spark plugs", 96_000, null), hyundaiCoolant(), it("brake-inspection", "Brake check", 8_000, null),
    ...look(8_000, null, "air filter check", "vacuum hose check", "air conditioning refrigerant check", "brake line check", "drive shaft boot check", "exhaust check", "steering and ball joint check", "suspension bolt check"),
    ...look(8_000, 12, "brake fluid check"), ...look(16_000, 24, "crankcase ventilation hose check", ...FUEL, "fuel line check", "parking brake check", "vapor hose and fuel cap check"),
    hyundaiBelt(16_000, 48_000),
  ];

const sonataHybridItems = (y: number): Item[] => {
  const often = y >= 2022 ? 7_500 : 15_000, fuel = y >= 2022 ? 15_000 : 30_000;
  return [
    it("oil", "Oil change", 7_500, 12), it("tire-rotation", "Tire rotation", 7_500, null), it("cabin-air-filter", "Cabin air filter", 15_000, null), it("engine-air-filter", "Engine air filter", 30_000, null),
    it("spark-plugs", "Spark plugs", y >= 2022 ? 100_000 : 105_000, null), hyundaiCoolant(), it("brake-inspection", "Brake check", often, null),
    ...look(7_500, null, "air filter check"), ...(y >= 2020 ? look(null, 12, "vacuum hose check") : look(7_500, null, "vacuum hose check")),
    ...look(often, null, "air conditioning refrigerant check", "brake line check", "drive shaft boot check", "steering and ball joint check", "suspension bolt check"), ...look(15_000, null, "exhaust check"),
    ...look(y >= 2022 ? 60_000 : 30_000, null, "brake fluid check"), ...look(fuel, null, ...FUEL, "fuel line check"), ...look(y >= 2022 ? 7_500 : 30_000, null, "rear and parking brake check"), ...look(30_000, null, "vapor hose and fuel cap check"),
    ...(y >= 2017 && y <= 2020 ? look(30_000, null, "crankcase ventilation hose check") : []),
    ...(y <= 2019 ? look(60_000, null, "valve clearance check") : []),
    ...(y === 2014 ? [
      it(null, "water pump belt check", 15_000, 24, { first: { miles: 60_000, months: 72 } }), it(null, "inverter coolant replacement", 30_000, 24, { first: { miles: 120_000, months: 120 } }),
      ...look(7_500, 12, "hybrid starter-generator belt check"), ...look(60_000, 48, "hybrid starter-generator belt replacement"),
    ] : []),
  ];
};
const HYUNDAI_NOTE = "the maker's normal schedule: hard use, which its owner's manual describes, asks for more";
const elantra = (year: number, more: Partial<Entry> = {}): Entry => ({ make: "hyundai", models: ["elantra"], years: [year, year], hybrid: false, sedan: true, source: (y) => `${HYUNDAI}/${y}/elantra/${HYUNDAI_FILE[`elantra${y}`]}.pdf`, items: elantraItems, note: HYUNDAI_NOTE, ...more });
const sonataHybrid = (from: number, to = from): Entry => ({ make: "hyundai", models: ["sonata"], years: [from, to], hybrid: true, source: (y) => `${HYUNDAI}/${y}/sonata-hybrid/${HYUNDAI_FILE[`sonata${y}`]}.pdf`, items: sonataHybridItems, note: HYUNDAI_NOTE });

// Volkswagen: the USA Warranty and Maintenance booklet for 2019 gasoline cars. One service every 10,000 miles or a year,
// up to the one at 150,000 miles; after it the booklet sends the owner to a dealer. It asks for no tire rotation.
const jetta2019 = (): Item[] => [
  it("oil", "Oil change", 10_000, 12), it("cabin-air-filter", "Cabin air filter", 40_000, 24), it("engine-air-filter", "Engine air filter", 60_000, 72), it("spark-plugs", "Spark plugs", 80_000, 72),
  it("brake-fluid", "Brake fluid", null, 24), it("transmission-fluid", "Automatic transmission fluid", 80_000, null), it("brake-inspection", "Brake check", 10_000, 12),
  ...look(10_000, 12, "brake fluid level check", "coolant level check"),
  ...look(20_000, 24, "battery check", "engine leak check", "light, horn and wiper check", "tire condition and pressure check", "tire pressure monitor calibration", "steering and suspension check", "underbody check", "windshield check", "test drive"),
  ...look(null, 24, "tire repair kit check"), ...look(null, 36, "front differential lock fluid (if it has one)"), { ...look(null, 36, "all-wheel-drive clutch fluid")[0], only: "awd" },
  ...look(40_000, 48, "body corrosion check", "brake system leak check", "spring and shock check", "exhaust check", "interior light check", "drive belt check"),
  it(null, "sunroof cleaning and greasing (if it has one)", 40_000, 24, { first: { miles: 40_000, months: 36 } }),
];

// Honda: the Maintenance Minder pages of each model year's guide (2014: the owner's manual). The maker prints two limits
// only: oil at least once a year and brake fluid every three years. Everything else is due when the car itself says so,
// so no record alone can show that nothing was skipped.
const HONDA = (path: string) => `https://owners.honda.com/utility/download?path=%2Fstatic%2Fpdfs%2F${path.replaceAll("/", "%2F")}`;
const HONDA_CIVIC: Record<number, string> = {
  2017: "2017_Civic_4D_Maintenance_Minder.pdf", 2018: "2018_Civic_4D_Maintenance_Minder.pdf", 2019: "2019_Civic_4D_Maintenance_Minder.pdf", 2020: "2020_Civic_4D_Maintenance_Minder_System.pdf", 2021: "2021_Civic_4D_Maintenance_Minder_System.pdf", 2023: "2023_Civic_4D_Maintenance_Minder_System.PDF",
};
const minder = (o: { belt?: boolean; kit?: boolean; parking?: boolean; idle?: boolean }): Item[] => [
  it("oil", "Oil change", null, 12), it("brake-fluid", "Brake fluid", null, 36),
  it("tire-rotation", "Tire rotation", null, null), it("engine-air-filter", "Engine air filter", null, null), it("cabin-air-filter", "Cabin air filter", null, null), it("transmission-fluid", "Transmission fluid", null, null),
  it("spark-plugs", "Spark plugs", null, null), it("coolant", "Engine coolant", null, null), it("brake-inspection", "Brake check", null, null),
  ...look(null, null, "steering check", "suspension check", "drive shaft boot check", "brake line check", "fluid level check", "exhaust check", "fuel line check", "valve clearance check",
    ...(o.belt ? ["drive belt check"] : []), ...(o.parking ? ["parking brake adjustment"] : []), ...(o.kit ? ["tire repair kit check"] : [])),
  ...(o.idle ? look(160_000, null, "idle speed check") : []),
];
const honda = (models: string[], from: number, to: number, hybrid: boolean | null, source: Entry["source"], items: Entry["items"], more: Partial<Entry> = {}): Entry =>
  ({ make: "honda", models, years: [from, to], hybrid, source, items, note: "the limits the maker prints, on top of what the car's own reminder asks for", reminder: "Maintenance Minder", ...more });

const ENTRIES: Entry[] = [
  toyota(["camry"], [2011, 2011], true, (y) => mms(y, "CamryHV"), () => toyotaLog({ oil: null, cabin: 30_000, halfway: "cabin air filter cleaning", hybrid: true, belts: true, gearbox: FLUID, diff: true, valves: true })),
  toyota(["camry"], [2012, 2016], true, (y) => mms(y, "CamryHV", CAMRY_HV_FILE[y]), (y) => toyotaLog({ oil: "0W-20 oil", cabin: 30_000, ...(y >= 2014 ? { wipers: true } : {}), hybrid: true, gearbox: y >= 2015 ? LEAKS : FLUID, diff: true })),
  toyota(["camry"], [2017, 2024], true, (y) => mms(y, "CamryHV"), (y) => toyotaLog({ oil: y === 2017 ? "0W-20 oil" : y === 2024 ? RECOMMENDED : "0W-16 oil", cabin: 10_000, wipers: true, hybrid: true, gearbox: LEAKS, ...(y >= 2021 ? { hvFilter: true } : {}) })),
  // The gasoline Camry from 2018 on; the guides of earlier years weren't entered.
  toyota(["camry"], [2018, 2024], false, (y) => mms(y, "Camry"), (y) => toyotaLog({
    oil: y === 2024 ? RECOMMENDED : "0W-16 oil (0W-20 in the V6)", cabin: 10_000, wipers: true, belts: true, gearbox: LEAKS,
    more: [it("spark-plugs", "Spark plugs (V6)", 60_000, 72, { only: "v6" }), ...look(120_000, 144, VACUUM), ...(y >= 2021 ? look(15_000, 18, "propeller shaft bolt tightened", "rear differential oil check", "transfer case oil check").map((i) => ({ ...i, only: "awd" as const })) : [])],
  })),
  // 2011 is left out: that guide prints two logs, one for each kind of oil.
  toyota(["corolla"], [2010, 2010], false, (y) => mms(y, "Corolla", COROLLA_FILE[y]), () => toyotaLog({ oil: null, cabin: 30_000, belts: true, gearbox: FLUID, diff: true, valves: true })),
  toyota(["corolla"], [2012, 2024], false, (y) => mms(y, "Corolla", COROLLA_FILE[y]), (y) => toyotaLog({
    oil: y >= 2023 ? RECOMMENDED : y >= 2020 ? "0W-20 or 0W-16 oil, whichever its engine takes," : "0W-20 oil", cabin: 30_000, ...(y >= 2017 ? { halfway: "cabin air filter check" } : {}), ...(y >= 2014 ? { wipers: true } : {}),
    belts: true, gearbox: y >= 2015 ? LEAKS : FLUID, ...(y <= 2016 ? { diff: true } : {}), ...(y >= 2014 ? { more: look(120_000, 144, VACUUM) } : {}),
  })),
  toyota(["corolla"], [2020, 2024], true, (y) => mms(y, "CorollaHV"), (y) => toyotaLog({
    oil: y === 2024 ? RECOMMENDED : "0W-16 oil", cabin: 30_000, halfway: "cabin air filter check", wipers: true, hybrid: true, gearbox: LEAKS, ...(y >= 2021 ? { hvFilter: true } : {}),
    ...(y >= 2023 ? { more: [{ ...look(15_000, 18, "drive shaft nut tightened")[0], only: "awd" }, { ...look(30_000, 36, "rear differential oil check")[0], only: "awd" }] } : {}),
  })),
  toyota(["yaris"], [2010, 2012], null, (y) => mms(y, "Yaris", YARIS_FILE[y]), (y) => toyotaLog({ oil: null, cabin: null, ...(y === 2010 ? { mat: false } : {}), belts: true, gearbox: FLUID, diff: true, valves: true })),
  toyota(["yarisia"], [2017, 2018], null, (y) => mms(y, "iA"), (y) => yarisSedan(y >= 2018), { through: { miles: 120_000, months: 96 } }),
  toyota(["yaris", "yarissedan"], [2019, 2019], null, (y) => mms(y, "YarisSDN"), () => yarisSedan(true), { sedan: true, through: { miles: 120_000, months: 96 } }),
  toyota(["yaris", "yarissedan"], [2020, 2020], null, (y) => mms(y, "Yaris"), () => yarisSedan(true), { through: { miles: 120_000, months: 96 } }),
  mazda([2010, 2013], MAZDA_NOTE),
  mazda([2014, 2018], MAZDA_FLEXIBLE),
  mazda([2020, 2021], MAZDA_FLEXIBLE),
  elantra(2014),
  elantra(2016),
  // From 2017 the table is the 2.0 engine's: the turbo engines and the Elantra Hybrid have their own.
  elantra(2017, { litres: 2 }),
  elantra(2021, { litres: 2 }),
  elantra(2022, { litres: 2 }),
  sonataHybrid(2014),
  sonataHybrid(2017, 2020),
  sonataHybrid(2022),
  honda(["accord"], 2014, 2014, true, () => "https://techinfo.honda.com/rjanisis/pubs/OM/3W1414/3W1414OM.pdf", () => minder({ kit: true, parking: true, idle: true })),
  honda(["accord"], 2017, 2017, true, () => HONDA("2017/Accord+Hybrid/2017_AccordHybrid_Maintenance_Minder_System.pdf"), () => minder({ kit: true, parking: true, idle: true })),
  honda(["accord"], 2018, 2022, true, (y) => HONDA(`${y}/Accord+Sedan/${y}_ACCORD_FHEV_Maintenance_Minder.pdf`), () => minder({ kit: true })),
  honda(["accord"], 2018, 2022, false, (y) => HONDA(`${y}/Accord+Sedan/${y}_${y === 2018 ? "ACCORD" : "Accord"}_4D_Maintenance_Minder.pdf`), () => minder({ belt: true })),
  honda(["civic"], 2017, 2021, false, (y) => HONDA(`${y}/Civic+Sedan/${HONDA_CIVIC[y]}`), (y) => minder({ belt: true, kit: y === 2019 || y === 2020, idle: y <= 2018 }), { sedan: true }),
  honda(["civic"], 2023, 2023, false, (y) => HONDA(`${y}/Civic+Sedan/${HONDA_CIVIC[y]}`), () => minder({ belt: true, kit: true }), { sedan: true }),
  honda(["insight"], 2019, 2022, null, (y) => HONDA(`${y}/Insight/${y}_Insight_Maintenance_Minder_System.pdf`), (y) => minder({ kit: y >= 2021 })),
  {
    make: "volkswagen", models: ["jetta"], years: [2019, 2019], hybrid: false, sedan: true, litres: 1.4, items: jetta2019, through: { miles: 150_000, months: 180 },
    source: () => "https://ownersliterature.vw.com/owners-literature-service/v1/document/e33409e0-1c10-4428-a074-b40d7b161f96", note: "the maker's normal schedule: extreme cold or a lot of dust asks for more",
  },
];

const plain = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/\bhybrid\b/g, "").replace(/[^a-z0-9]/g, "");
/** Whether an engine or drive is the car's: null when the decode doesn't say. */
const has: Record<Only, (d: DecodedVin | null) => boolean | null> = {
  awd: (d) => (d?.driveType ? /\b(?:awd|4wd|4x4|all[- ]wheel|four[- ]wheel)\b/i.test(d.driveType) : null),
  v6: (d) => (d?.cylinders ? d.cylinders === 6 : null),
  // The decode has no word for a turbo: only another engine size rules out the 2.5 turbo.
  "2.5T": (d) => (d?.displacementL && Math.abs(d.displacementL - 2.5) >= 0.06 ? false : null),
};

/** One object for each guide and set of items: a page with many cars sends it once. */
const made = new Map<string, Schedule>();

/** The maker's schedule for one car, or undefined when its guide isn't here or the car isn't known well enough to pick one. */
export function scheduleFor(car: { year: number | null; make: string | null; model: string | null; hybrid: Spec["hybrid"]; decoded: DecodedVin | null }): Schedule | undefined {
  const d = car.decoded?.model ? decodedName(car.decoded) : null;
  const [make, model, year] = [plain(d?.make ?? car.make), plain(d?.model ?? car.model), car.decoded?.year ?? car.year];
  if (!year) return undefined;
  const k = ENTRIES.findIndex((e) => e.make === make && e.models.includes(model) && year >= e.years[0] && year <= e.years[1] && (e.hybrid == null || car.hybrid === (e.hybrid ? "hybrid" : "none"))
    && (!e.sedan || model.endsWith("sedan") || /\bsedan\b/i.test(car.decoded?.body ?? "")) && (e.litres == null || (car.decoded?.displacementL != null && Math.abs(car.decoded.displacementL - e.litres) < 0.06)));
  if (k < 0) return undefined;
  const e = ENTRIES[k];
  const items = e.items(year).filter((i) => !i.only || has[i.only](car.decoded) !== false);
  const key = `${k}:${year}:${items.length}:${items.map((i) => i.only ?? "").join("")}`;
  let s = made.get(key);
  if (!s) made.set(key, (s = { items: items.map((i) => ({ id: i.id, label: i.label, miles: i.miles, months: i.months, ...(i.first ? { first: i.first } : {}), ...(i.short ? { short: i.short } : {}) })), source: e.source(year), read: READ, note: e.note, ...(e.through ? { through: e.through } : {}), ...(e.reminder ? { reminder: e.reminder } : {}) }));
  return s;
}
/** Every guide that has been read, as "make model years": for the tests and the docs. */
export const COVERED = ENTRIES.map((e) => ({ make: e.make, models: e.models, years: e.years, hybrid: e.hybrid, litres: e.litres }));
