"use client";

import { SaveCard } from "@/components/cars/SaveCard";
import type { PendingSave } from "@/lib/cars/draft";
import { useActionState, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { saveProofAction } from "@/app/actions/cars";
import { carIdentity } from "@/lib/identity";
import { adSays, dealerFee, disputeLine, makeName, mpgLine, notSure } from "@/lib/format";
import type { ListingRead } from "@/lib/ai/listing-read";
import type { ListingFixes } from "@/lib/listing/fixes";
import { toldGuide, toldInspection, toldReplies, applyTold, auctionHits, toldAuction, type Told } from "@/lib/assistant/apply";
import type { PageContext } from "@/lib/assistant/answers";
import { knowsList } from "@/lib/assistant/knows";
import { milesAgree, type Reading } from "@/lib/assistant/odometer";
import { dashHits, dashMiles, type DashRead } from "@/lib/ai/dash-read";
import { matchVins } from "@/lib/vin-read";
import { AtTheCar } from "./AtTheCar";
import { titleHits, type TitleRead } from "@/lib/title-read";
import { WalkAround } from "./WalkAround";
import { checklistFor } from "@/lib/inspection";
import { loadWalk, saveWalk, walkHits, walkItems, type WalkMarks } from "@/lib/walk";
import { SOURCE_NAME } from "@/lib/evidence/parse";
import { loadAtCar, loadTold, saveAtCar, saveTold, sellerPrint, toldKey } from "@/lib/assistant/store";
import { costPerYear, defaultOtdInput, runningFor } from "@/lib/report/costs";
import { carAgeYears } from "@/lib/car-age";
import { outTheDoor } from "@/lib/costs/outTheDoor";
import { DEFAULT_MILES_PER_YEAR } from "@/lib/costs/running";
import { STATES, zipToState } from "@/lib/geo/zip";
import { adOffersHistoryReport } from "@/lib/report/checks";
import { carFactRows } from "@/lib/report/content";
import type { CostParts } from "@/lib/report/costs";
import { buildReport, plainRecallAreas } from "@/lib/report/markdown";
import { sellReport } from "@/lib/report/sell-report";
import { readBuyerZip, saveBuyerZip } from "@/lib/buyer-zip";
import { reportInput } from "./report-input";
import { ReportDownload } from "./ReportDownload";
import { MechanicBrief } from "./MechanicBrief";
import { ReportPartsContext, type SetReportPart } from "./report-parts";
import { priceCheckAction, type PriceState } from "@/app/actions/price";
import { ExternalLink } from "@/components/ExternalLink";
import type { Analysis } from "@/lib/analyze";
import { newProofs, savedProof, summarizeProof } from "@/lib/evidence/combine";
import { evidenceRequests, sellerDraft, sellerWord, type Received } from "@/lib/evidence/requests";
import { DAMAGE_LABEL, EMPTY_REPORT, mergeAnswers, TITLE_LABEL, type ReportAnswers } from "@/lib/history-report";
import { sameSeller, summarizeHistory, type HistorySummary } from "@/lib/history/summary";
import { liveSeller, type LiveListing as Live } from "@/lib/live/parse";
import type { SellerChecklist } from "@/lib/scam/rules";
import { EVIDENCE_LABEL, SEVERITY_LABEL, type AreaRow, type Finding, type Level, type Severity } from "@/lib/decision";
import { ON_PAGE, raw, REF, RULE_SOURCE, verifyLinks } from "@/lib/sources";
import { ASKING_GAP, fmt, type Valuation } from "@/lib/value/estimate";
import { Bookmarklet } from "./Bookmarklet";
import { BuyerProtection } from "./BuyerProtection";
import { BuyingDay } from "./BuyingDay";
import { VinDecode } from "@/components/VinDecode";
import { findSameCar } from "@/lib/value/samecar";
import { CarGallery } from "./CarGallery";
import { SameCarCard } from "./SameCar";
import { CheckYourself, type Attached } from "./CheckYourself";
import { Checklist } from "./Checklist";
import { CostPerYear } from "./CostPerYear";
import { HistoryReport } from "./HistoryReport";
import { InspectionList } from "./InspectionList";
import { ListingHistory } from "./ListingHistory";
import { OutTheDoor } from "./OutTheDoor";
import { PriceCheck, type Details } from "./PriceCheck";
import { ReportSources } from "./ReportSources";
import { AutoResearch, type WebAnswer } from "@/components/research/AutoResearch";
import { dealerResearchAction } from "@/app/actions/research";
import { searchableDealer, type DealerResearch } from "@/lib/verdict/outside";
import { batteryText } from "@/lib/deal/battery";
import { DealFinder } from "./DealFinder";
import type { DealSummary } from "@/lib/deal/summary";
import { type Cohort } from "@/lib/value/answer";
import { SectionNav } from "./SectionNav";
import { ReportRow } from "./ReportRow";
import { reveal, revealAndScroll } from "./reveal";
import { RunningCost } from "./RunningCost";
import { Safety } from "./Safety";
import { SectionTabs } from "./SectionTabs";
import { SellerMessage } from "./SellerMessage";
import { SellerReplies } from "./SellerReplies";
import { CopyButton } from "@/components/CopyButton";
import { shareSummary } from "@/lib/share-summary";
import { PhotoCheck } from "./PhotoCheck";
import { carId as listCarId, load as loadList, save as saveList, upsert as upsertList, type SavedCar as ListCar } from "@/lib/workspace/local";
import { saveCheckedCarAction } from "@/app/actions/cars";
import { draftFields, POWERTRAIN_TEXT } from "@/lib/cars/draft";
import type { BriefInput } from "@/lib/report/brief";
import { snapshotFrom } from "@/lib/workspace/compare";
import { myRulesAction } from "@/app/actions/rules";
import { type BuyerRules } from "@/lib/rules/rules";
import { RulesFit } from "./RulesFit";
import { VerdictSummary } from "./VerdictSummary";
import { answerFor, decisionFrom, evidenceFrom, knownFrom, milesDispute, milesHoldText, verdictAndValue } from "@/lib/verdict/full-check";
import { changeNote, nextStep, type Snapshot } from "@/lib/verdict/next-step";
import { termsTotals } from "@/lib/listing/parse";
import { priceFacts } from "@/lib/listing/headline";
import { Assistant } from "./Assistant";
import { ReadPanel } from "./ReadPanel";
import { DealSheet } from "./DealSheet";
import { KnowsPanel } from "./KnowsPanel";
import { DealerCheck } from "./DealerCheck";
import { DealerCheckAi } from "./DealerCheckAi";
import { checkReplies, milesReadings } from "@/lib/seller-replies";
import { proofPhrase, sellerMessage } from "@/lib/seller-message";
import { atMiles, breaksQuestion, whenText } from "@/lib/breaks/breaks";
import { knownIssuesFor } from "@/lib/inspection";

const money = (n: number | null) => (n == null ? null : `$${n.toLocaleString("en-US")}`);
const miles = (n: number | null) => (n == null ? null : `${n.toLocaleString("en-US")} mi`);
/** Today as YYYY-MM-DD in the visitor's own time zone (UTC would say tomorrow on a US evening). */
const localDate = () => new Date().toLocaleDateString("en-CA");

const SEVERITY_STYLE: Record<Severity, string> = {
  stop: "bg-bad-soft text-bad",
  verify: "bg-warn-soft text-warn",
  note: "bg-surface-muted text-muted",
};

/** The lookup, with a lost connection or a server cut-off turned into a message instead of a broken page. */
async function safePriceCheck(prev: PriceState, form: FormData): Promise<PriceState> {
  try {
    return await priceCheckAction(prev, form);
  } catch {
    return { status: "error", message: "The lookup didn't come back: the connection dropped or the server took too long." };
  }
}

/** The dealer pages worth checking now: the live listing, then dealers listing it now, then the most recent others (up to 5). */
function dealerUrls(live: Live | null, h: HistorySummary | null): string[] {
  const recent = h ? [...h.active, ...[...h.stints].reverse().filter((s) => !s.isNew)] : [];
  return [...new Set([live?.url, ...recent.map((s) => s.url)].filter((u): u is string => !!u && u.startsWith("https://")))].slice(0, 5);
}

/** Findings a buyer can use to negotiate. */
// Findings that help the buyer negotiate, strongest first.
const LEVERAGE = [
  "title-brand", "report-title", "accident-reported", "live-accident", "report-damage", "history-price-cut", "high-miles", "history-two-sellers",
  "dealer-auction", "auction", "auction-broker", "proof-auction", "seller-problem", "history-moved",
];
// Bad news about the car's past from listing data (before any report).
const FEED_HISTORY = /^(?:live-accident|history-|fleet|accident-reported)/;

/** AI mode is on once its free AI keys are set (NEXT_PUBLIC_AI_MODE=1; a switch, not a secret). */
const AI_MODE = process.env.NEXT_PUBLIC_AI_MODE === "1";

type Summary = { vin: string; car: string; verdict: string; level: Level; price: number | null; recalls: number | null };

/** Tells the page (the lot list) the verdict as it stands; renders nothing. */
function ReportSummary({ summary, onSummary }: { summary: Summary; onSummary: (s: Summary) => void }) {
  const key = JSON.stringify(summary);
  const send = useRef(onSummary);
  useEffect(() => {
    send.current = onSummary;
  });
  useEffect(() => {
    send.current(JSON.parse(key) as Summary);
  }, [key]);
  return null;
}

/** The good news an ad claims about its own history ("clean title, no accidents, 1 owner"): shown as the ad's word, never as known. */
function adClaims(l: { titleStatus: string; accident: string; ownerCount: number | null }): string | null {
  const parts = [l.titleStatus === "clean" ? "clean title" : null, l.accident === "none" ? "no accidents" : null, l.ownerCount ? `${l.ownerCount} owner${l.ownerCount > 1 ? "s" : ""}` : null].filter(Boolean);
  return parts.length ? parts.join(", ") : null;
}

export function Result({ analysis: original, carId = null, pending = null, saveNote = null, phoneMatches = [], guest = false, recorded = null, shots = [], onCheckVin = null, onRecheck = null, onFix = null, onSummary = null }: {
  analysis: Analysis;
  carId?: number | null;
  /** What "Save to My cars" would store, for the owner to review first (a check never saves by itself). */
  pending?: PendingSave | null;
  saveNote?: string | null;
  phoneMatches?: { title: string }[];
  /** Demo visitor: nothing is saved; the live price check is rationed (bot check + daily limit). */
  guest?: boolean;
  /** Demo example: a price check recorded earlier, shown instead of the live button. */
  recorded?: { price: PriceState; recordedAt: string } | null;
  /** The listing screenshots the check was read from (local blob: previews), shown when there are no listing photos. */
  shots?: string[];
  /** Start a new check for a VIN (from "This may be the same car"). */
  onCheckVin?: ((vin: string) => void) | null;
  /** Check a listing text again (the same ad with the VIN the person got from the seller). */
  onRecheck?: ((text: string) => void) | null;
  /** Check the same ad again with the buyer's corrections ("What we read from the ad"). */
  onFix?: ((fixes: ListingFixes | null, ai: ListingRead | null) => void) | null;
  /** The verdict as it stands, for the lot list on the home page. */
  onSummary?: ((s: Summary) => void) | null;
}) {
  // What the person told VinVerdict (Assistant): applied to the car first, so every section below uses it.
  // One ad's notes: the VIN and this seller, never the VIN alone (another seller's ad for it starts clean).
  const keyFor = (vin: string | null) => toldKey(vin, original.text, sellerPrint(original.listing));
  const toldKeyFor = keyFor(original.vinCheck?.ok ? original.listing.vin : null);
  const [told, setTold] = useState<Told[]>(() => loadTold(toldKeyFor));
  // Kept on this device for this car, so a refresh doesn't lose it.
  useEffect(() => saveTold(toldKeyFor, told), [toldKeyFor, told]);
  const a = useMemo(() => applyTold(original, told), [original, told]);
  // A ZIP the person tells VinVerdict is theirs (not the car's): saved like the one typed in the
  // costs section, and the sections that read it start over so they show the new state's numbers.
  const [zipTick, setZipTick] = useState(0);
  // The dealer's numbers, once checked in "Check the dealer's numbers" (for the verdict's "Ready to pay" row).
  const [dealChecked, setDealChecked] = useState<{ summary: string; wrong: number; remove: number } | null>(null);
  // The owner's rules (Settings → My rules), checked against this car.
  const [rules, setRules] = useState<BuyerRules | null>(null);
  useEffect(() => {
    if (guest) return;
    let live = true;
    myRulesAction().then((r) => live && r && setRules(r.rules)).catch(() => {});
    return () => {
      live = false;
    };
  }, [guest]);
  // The web research's answer for this VIN (AutoResearch), owners with research on only.
  const [web, setWeb] = useState<WebAnswer | null>(null);
  const tell = (t: Told) => {
    const zip = t.facts?.findLast((f) => f.kind === "zip");
    const st = zip ? zipToState(String(zip.value)) : null;
    if (zip && st) {
      saveBuyerZip(String(zip.value), st);
      setZipTick((n) => n + 1);
    }
    setTold((x) => [...x, t]);
  };
  const auction = useMemo(() => toldAuction(told), [told]);
  // A price guide value the person quoted (KBB, Edmunds…): a priced estimate even with no price check.
  const guide = useMemo(() => toldGuide(told), [told]);
  const inspection = useMemo(() => toldInspection(told), [told]);
  const [checklist, setChecklist] = useState<SellerChecklist>({});
  const [report, setReport] = useState<ReportAnswers>(EMPTY_REPORT);
  // Proof attached in "Check it yourself" (read on this device, never uploaded).
  const [proofs, setProofs] = useState<Attached[]>([]);
  const [deal, setDeal] = useState<DealSummary | null>(null);
  // The Deal finder's similar cars, for the page's one price answer.
  const [cohort, setCohort] = useState<Cohort | null>(null);
  const [purpose, setPurpose] = useState<"buy" | "sell">("buy");
  const [details, setDetails] = useState<Details>({ miles: null, trim: null });
  // Photos of a likely same car, shown only when the person asks.
  const [matchPhotos, setMatchPhotos] = useState(false);
  const [liveState, priceAction, pricePending] = useActionState(safePriceCheck, { status: "idle" } as PriceState);
  const priceState = recorded?.price ?? liveState;
  const done = priceState.status === "done" ? priceState : null;
  const live = done?.live ?? null;
  const sources = done?.sources ?? null;
  const rawHistory = done?.history ?? null;
  const history = useMemo(() => (rawHistory ? summarizeHistory(rawHistory) : null), [rawHistory]);
  const vinOnly = a.listing.kind === "vin";
  const selling = vinOnly && purpose === "sell";

  // What's known about miles and trim: the listing, then the live listing, then its listing history.
  // A VIN-only check can correct them; the price follows instantly (revalue).
  const known = useMemo(() => knownFrom(a, done), [a, done]);
  // The proof that counts for this car: a record for another car (or naming one) is set aside before anything is read
  // from it, and a document naming several cars gives only this car's part (lib/evidence/combine).
  const proofCar = useMemo(() => carIdentity(a), [a]);
  const proofSum = useMemo(() => summarizeProof(proofs, a.vinCheck?.ok ? a.listing.vin : null, known.merged.miles, proofCar), [proofs, a, known, proofCar]);
  const counted = useMemo(() => proofs.flatMap((p) => {
    const c = proofSum.counted.find((x) => x.id === p.id);
    return c ? [{ ...p, read: c.read }] : [];
  }), [proofs, proofSum]);
  const reportMiles = useMemo(() => {
    const p = [...counted].reverse().find((x) => x.read.odometer?.miles);
    return p ? { miles: p.read.odometer!.miles, source: SOURCE_NAME[p.read.source] } : null;
  }, [counted]);

  // The ad's miles first, then a history report's last odometer reading (a dealer page often leaves miles out;
  // the Carfax has them), so the price and the high-miles check use real miles.
  const milesUsed = vinOnly && details.miles !== null ? (details.miles ? Number(details.miles) : null) : known.miles ?? reportMiles?.miles ?? null;
  const trimUsed = vinOnly && details.trim !== null ? details.trim.trim() || null : known.trim;
  const m: Analysis = useMemo(() => ({ ...a, listing: { ...known.merged, miles: milesUsed } }), [a, known, milesUsed]);


  // What the seller wrote back (checked on this device), and a random phrase for their "photo with a note".
  const [replies, setReplies] = useState("");
  const [phrase] = useState(() => proofPhrase());
  // What the seller wrote (pasted below) and what the person said they said (Assistant), checked together.
  const allReplies = [replies, toldReplies(told)].filter(Boolean).join("\n");
  // Compared with the ad (and the buyer's own facts), never with what the seller's words already changed:
  // "he says 140k miles" mustn't overwrite the ad's 126k before the mismatch is checked.
  const adSide = useMemo(() => applyTold(original, told.filter((t) => !t.reply)).listing, [original, told]);
  const replyHits = useMemo(() => checkReplies(allReplies, adSide), [allReplies, adSide]);
  const knownIssues = useMemo(
    () =>
      knownIssuesFor({
        year: a.vehicle?.year ?? null, make: a.vehicle?.make ?? null, model: a.vehicle?.model ?? null,
        displacementL: a.decoded?.displacementL ?? null,
        cvt: /cvt|continuously variable/i.test(a.decoded?.transmission ?? "") || /\bcvt\b/i.test(a.text),
        complaintAreas: [],
      }).map((k) => ({ title: k.title, label: k.source.label })),
    [a],
  );

  const goodVin = a.vinCheck?.ok ? a.listing.vin : null;
  // What the web says about the dealer (owners with research on; lib/verdict/outside.ts): once the place is known (the
  // feed's city once the price check is back, else the ad's dealer card, else the state from its ZIP), one cached
  // search per dealer.
  const [dealerWeb, setDealerWeb] = useState<DealerResearch | null>(null);
  const dealerName = m.listing.sellerType === "dealer" ? m.listing.dealerName ?? (live && !liveSeller(live).mismatch ? liveSeller(live).name : null) : null;
  const dealerCity = live?.city ?? m.listing.dealerCard?.city ?? null;
  const dealerState = live?.state ?? m.listing.dealerCard?.state ?? (m.listing.zip ? zipToState(m.listing.zip) : null);
  const placeSettled = !goodVin || (!pricePending && priceState.status !== "idle");
  useEffect(() => {
    if (guest || !placeSettled || !searchableDealer(dealerName) || (!dealerCity && !dealerState)) return;
    let on = true;
    dealerResearchAction({ name: dealerName, city: dealerCity, state: dealerState })
      .then((r) => on && setDealerWeb(r.status === "ok" ? r.research : null))
      .catch(() => {});
    return () => {
      on = false;
    };
  }, [guest, placeSettled, dealerName, dealerCity, dealerState]);

  const deviceDraft = useMemo(() => draftFields(a), [a]);
  const [inList] = useState(() => loadList().cars.some((c) => c.id === listCarId(goodVin, a.text)));
  // Your answers plus the proof: bad news wins (lib/history-report.ts).
  const answers = useMemo(() => mergeAnswers(report, proofSum.report), [report, proofSum]);

  // The car's row in My cars: already there (same VIN), or once the owner reviews and saves it.
  const [savedId, setSavedId] = useState<number | null>(carId);
  // Owner: keep the findings with the saved car (labels only), a moment after the last change.
  const [proofSaved, setProofSaved] = useState(false);
  const proofTouched = useRef(false);
  useEffect(() => {
    if (!savedId || (!proofs.length && !proofTouched.current)) return;
    proofTouched.current = true;
    const t = setTimeout(() => {
      void saveProofAction(savedId, JSON.stringify(savedProof(proofs, goodVin, proofCar))).then((r) => setProofSaved(r.ok));
    }, 800);
    return () => clearTimeout(t);
  }, [savedId, proofs, goodVin, proofCar]);

  // At the car (AtTheCar): the VINs on the car and its title, and the dashboard photo.
  // Kept on the device per car (a phone can unload the page while the camera is open).
  const [atCarVins, setAtCarVins] = useState<Partial<Record<"plate" | "door" | "title", string | null>>>(() => loadAtCar(toldKeyFor).vins);
  const [dash, setDash] = useState<DashRead | null>(() => loadAtCar(toldKeyFor).dash);
  const [titlePaper, setTitlePaper] = useState<TitleRead | null>(() => loadAtCar(toldKeyFor).title ?? null);
  const [sellerName, setSellerName] = useState(() => loadAtCar(toldKeyFor).seller ?? "");
  useEffect(() => saveAtCar(toldKeyFor, { vins: atCarVins, dash, title: titlePaper, seller: sellerName }), [toldKeyFor, atCarVins, dash, titlePaper, sellerName]);
  const adSaysClean = original.listing.titleStatus === "clean";
  const titleFound = useMemo(() => titleHits(titlePaper, sellerName, adSaysClean), [titlePaper, sellerName, adSaysClean]);
  const vinAtCarHits = useMemo(() => matchVins({ ...atCarVins, ad: goodVin }), [atCarVins, goodVin]);
  const dashFound = useMemo(() => {
    if (!dash) return [];
    // The highest earlier reading: listing history, an auction record, a history report.
    const earlier = [
      history?.maxMiles ? { miles: history.maxMiles.miles, source: "listing history" } : null,
      auction?.record?.odometer ? { miles: auction.record.odometer, source: "the auction record" } : null,
      ...counted.map((p) => (p.read.odometer ? { miles: p.read.odometer.miles, source: SOURCE_NAME[p.read.source] } : null)),
    ].filter((x): x is { miles: number; source: string } => !!x).sort((x, y) => y.miles - x.miles)[0] ?? null;
    return dashHits(dash, { adMiles: original.listing.miles ?? live?.miles ?? null, earlier });
  }, [dash, history, auction, counted, original, live]);
  // The walk-around: this car's checklist, marked at the car (kept on the device like the rest).
  const walkList = useMemo(() => walkItems(checklistFor(m)), [m]);
  const [walkMarks, setWalkMarks] = useState<WalkMarks>(() => loadWalk(toldKeyFor));
  const carTitle = m.vehicle ? `${m.vehicle.year} ${m.vehicle.make} ${m.vehicle.model}` : "this car";
  useEffect(() => saveWalk(toldKeyFor, walkMarks, { name: carTitle, items: walkList }), [toldKeyFor, walkMarks, carTitle, walkList]);
  const walkFound = useMemo(() => walkHits(walkList, walkMarks), [walkList, walkMarks]);
  const atCarHits = useMemo(() => [...vinAtCarHits, ...titleFound, ...dashFound, ...walkFound], [vinAtCarHits, titleFound, dashFound, walkFound]);

  // Independent odometer readings (what the person says isn't one): do they agree?
  const milesHit = useMemo(() => {
    const readings: Reading[] = [];
    // The ad and its live feed are one listing (and past listings can include it), so they count once.
    const listed = original.listing.miles ?? live?.miles ?? null;
    if (listed) readings.push({ source: "This listing", miles: listed });
    if (auction?.record?.odometer) readings.push({ source: "Auction record", miles: auction.record.odometer });
    for (const p of counted) if (p.read.odometer) readings.push({ source: SOURCE_NAME[p.read.source], miles: p.read.odometer.miles });
    const onDash = dash ? dashMiles(dash) : null;
    if (onDash) readings.push({ source: "Dashboard photo", miles: onDash });
    const hit = milesAgree(readings);
    return hit ? [hit] : [];
  }, [original, live, auction, counted, dash]);

  const { result, valuation, sellV } = useMemo(
    () =>
      verdictAndValue({
        a, m, done, history, checklist, phoneMatches, answers,
        proofHits: [...proofSum.hits, ...replyHits, ...auctionHits(auction, m.listing.miles), ...milesHit, ...atCarHits],
        milesUsed, trimUsed, vinOnly, deal, guide,
        // Only read when there's a quoted guide and no price check (lib/verdict/full-check.ts).
        zip: sources || !guide ? null : readBuyerZip().zip,
      }),
    [a, m, sources, history, checklist, phoneMatches, answers, proofSum, replyHits, milesUsed, trimUsed, done, vinOnly, auction, milesHit, guide, atCarHits, deal],
  );

  // One price answer for the page: the price check, the Deal finder, the assistant, the report and the saved car.
  // A disputed reading of the miles holds every price figure (Dec 16 review, P0.2): no label, offer or walk-away.
  const dispute = milesDispute(result.hits);
  const milesHold = dispute ? milesHoldText(dispute) : null;
  const answer = useMemo(() => answerFor({ selling, m, valuation, cohort, priced: !!sources, guide, hits: result.hits }), [selling, m, valuation, cohort, sources, guide, result.hits]);

  // What the cost panels currently show, for the downloadable report (a ref: no re-renders).
  const parts = useRef<CostParts>({});
  const setPart = useCallback<SetReportPart>((key, value) => {
    if (value) parts.current[key] = value;
    else delete parts.current[key];
  }, []);

  // Links into a closed row (#price-check, a source's "the proof you attached", #sources) open it first; printing or
  // "Save as PDF" (the button or the browser's own) prints every row open, then puts them back as they were.
  useEffect(() => {
    const fromHash = () => {
      const id = decodeURIComponent(window.location.hash.slice(1));
      if (id && !id.includes("=")) reveal(id);
    };
    const onClick = (e: MouseEvent) => {
      const link = (e.target as Element | null)?.closest?.('a[href^="#"]');
      const id = link?.getAttribute("href")?.slice(1);
      if (id && !id.includes("=")) reveal(id);
    };
    let before: [HTMLDetailsElement, boolean][] = [];
    const openAll = () => {
      before = [...document.querySelectorAll<HTMLDetailsElement>("#result details")].map((d) => [d, d.open]);
      before.forEach(([d]) => (d.open = true));
    };
    const restore = () => {
      before.forEach(([d, was]) => (d.open = was));
      before = [];
    };
    fromHash();
    window.addEventListener("hashchange", fromHash);
    document.addEventListener("click", onClick, true);
    window.addEventListener("beforeprint", openAll);
    window.addEventListener("afterprint", restore);
    return () => {
      window.removeEventListener("hashchange", fromHash);
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("beforeprint", openAll);
      window.removeEventListener("afterprint", restore);
    };
  }, []);

  // What changed since the last told message (set below, once the decision is known).
  const [changed, setChanged] = useState<{ told: number; key: string; snap: Snapshot; note: { title: string; text: string } | null } | null>(null);

  if (a.listing.kind === "url") {
    return <LinkOnly host={a.listing.sourceHost} />;
  }

  // With what the web research found for this VIN (owners with research on) as findings in the verdict itself.
  const decision = decisionFrom({ a, m, hits: result.hits, web, answers, checklist, priced: !!sources, valuation, dealChecked });
  const hits: Finding[] = decision.findings;
  // What would change the verdict: one request per open finding, its state from the proof attached since, and a short
  // message to the seller from the open ones (lib/evidence/requests).
  const requests = selling ? [] : evidenceRequests({
    findings: decision.findings,
    miles: {
      claims: (() => {
        const u = original.listing.unsure?.find((x) => x.field === "miles");
        // What the seller said through the assistant, and the current readings in the replies pasted below.
        const said = [...(a.listing.unsure?.find((x) => x.field === "miles")?.said ?? []), ...milesReadings(replies).filter((r) => r.role === "current").map((r) => r.value)];
        const ad = original.listing.miles ?? live?.miles ?? (typeof u?.values[0] === "number" ? u.values[0] : null);
        return [...(ad ? [{ label: "the ad", miles: ad }] : []), ...[...new Set(said)].filter((n) => n !== ad).map((n) => ({ label: "the seller", miles: n }))];
      })(),
      proofs: [
        ...(dash && dashMiles(dash) ? [{ source: "Dashboard photo", miles: dashMiles(dash)!, kind: "odometer-photo" as const }] : []),
        ...counted.filter((p) => p.read.odometer?.date).map((p) => ({ source: SOURCE_NAME[p.read.source], miles: p.read.odometer!.miles, date: p.read.odometer!.date, kind: "dated-record" as const })),
      ],
    },
    received: [
      ...vinAtCarHits.filter((h) => h.id === "proof-vin-match" || h.id === "proof-vin-mismatch").map((h): Received => ({ request: "vin", kind: "vin-photo", source: "The VIN read at the car", outcome: h.id === "proof-vin-match" ? "supports" : "contradicts", note: h.title })),
      ...(titlePaper ? [{ request: "title" as const, kind: "title-photo" as const, source: "The title photo", outcome: "supports" as const, note: titlePaper.brands.length ? `The title photo shows a brand: ${titlePaper.brands.join(", ")}.` : "The title photo was read." }] : []),
      ...(answers.title !== "unknown" ? [{
        request: "title" as const, kind: "title-record" as const, source: proofSum.from.title ?? "Your history report",
        // The paper title and the record must agree on whether there's a brand.
        outcome: titlePaper && titlePaper.brands.length > 0 !== (answers.title === "branded") ? "contradicts" as const : "supports" as const,
        note: `${proofSum.from.title ?? "Your history report"}: ${answers.title === "branded" ? "a branded title" : "a clean title"}.`,
      }] : []),
      ...(inspection ? [{ request: "inspection" as const, kind: "inspection" as const, source: "Your mechanic", outcome: "supports" as const, note: `You said the inspection ${inspection.status === "passed" ? "passed" : "found issues"}.` }] : []),
      ...(inspection?.status === "passed" ? [{ request: "accident" as const, kind: "inspection" as const, source: "Your mechanic", outcome: "supports" as const, note: "You said the inspection passed; a repair invoice is still the proof of what was fixed." }] : []),
      ...sellerWord(allReplies),
    ],
  });
  const draft = sellerDraft(requests, { car: carName(m), level: decision.level });
  const { make } = carIdentity(a);
  const recordedAt = recorded?.recordedAt ?? null;

  /** The full report as Markdown, built from what's on the page right now (only when asked for). */
  const reportText = (listingUrl: string | null, short: boolean): string => {
    const zip = readBuyerZip();
    const full = buildReport(
      reportInput({
        generated: localDate(),
        listingUrl,
        state: zip.state,
        stateSaved: zip.saved,
        name: carName(m),
        a, m, decision, hits, goodVin, make, live, history, rawHistory, sources, valuation, milesUsed, recordedAt, answers, proofSum,
        proofs: counted.map((x) => ({ kind: x.kind, findings: x.read.findings, source: x.read.source, screenshot: !!x.thumb })),
        checklist, replies: allReplies, replyHits, knownIssues, phrase, selling,
        parts: parts.current,
        told: told.map((t) => t.label),
        deal,
        answer,
        priceHold: selling ? null : milesHold,
        auctionSale: auction ? { soldPrice: auction.soldPrice, house: auction.record?.house ?? null, consignor: auction.record?.consignor ?? null, crGrade: auction.record?.crGrade ?? null, odometer: auction.record?.odometer ?? null, odometerActual: !!auction.record?.odometerActual, saleDate: auction.record?.saleDate ?? null } : null,
      }),
      { short },
    );
    if (!selling) return full;
    // Selling: the seller's report, built around the same facts (lib/report/sell-report.ts).
    const pv = sellV?.privateV ?? null;
    return sellReport(full, {
      name: carName(m), generated: localDate(), site: window.location.host, vin: goodVin, miles: m.listing.miles, recalls: a.recalls?.length ?? null,
      historyKnown: answers.damage !== "unknown" || answers.title !== "unknown" ? [answers.damage !== "unknown" ? DAMAGE_LABEL[answers.damage] : null, answers.title !== "unknown" ? TITLE_LABEL[answers.title] : null].filter(Boolean).join(", ") : null,
      sell: pv ? { private: pv, dealer: sellV?.dealerV ?? null, listAt: Math.round(pv.fair / (1 - ASKING_GAP) / 100) * 100, zip: sources?.zip ?? null } : null,
    });
  };
  // Everything this check knows, as facts with their trust (the final verdict and the assistant's analyst reason over
  // it), the car's facts for the rules, and the hybrid battery warranty left.
  const { facts, fitCar, fit, battery, historySellers } = evidenceFrom({ a, original, m, decision, answers, checklist, live, history, answer, rules, web, dealerWeb });
  const carYear = a.decoded?.year ?? m.listing.year ?? null;
  const breaks = atMiles(m.breaks ?? a.breaks, m.listing.miles);
  const pageCtx: PageContext = {
    facts,
    rules,
    fitCar,
    car: carName(m),
    vin: goodVin,
    make,
    verdict: { title: decision.title, text: decision.text },
    stops: hits.filter((f) => f.severity === "stop").map((f) => f.title),
    checks: hits.filter((f) => f.severity === "verify").map((f) => f.title),
    unknowns: decision.areas.flatMap((x) => x.unknown),
    price: m.listing.price,
    dealerFee: dealerFee(m.listing),
    priceHold: selling ? null : milesHold,
    adMiles: original.listing.miles,
    estimate: answer
      ? { low: answer.low, high: answer.high, label: answer.labelText, open: answer.open, walk: answer.walkAway, confidence: answer.confidence, basis: answer.basis === "similar-cars" ? "similar cars for sale" : sources ? "similar cars" : `the ${guide?.name ?? "price guide"} value you quoted` }
      : null,
    auctionSold: auction?.soldPrice ?? null,
    auctionDate: auction?.record?.saleDate ?? null,
    // The cheapest other dealer listing this VIN now (not the ad's own dealer).
    otherListing: (() => {
      const others = (history?.active ?? []).filter((s) => s.lastPrice && !(m.listing.dealerName && sameSeller(s.seller, m.listing.dealerName)) && s.lastPrice !== m.listing.price);
      const best = others.sort((x, y) => x.lastPrice! - y.lastPrice!)[0];
      return best ? { seller: best.seller, price: best.lastPrice! } : null;
    })(),
    leverage: hits
      .filter((f) => LEVERAGE.includes(f.id.replace(/^msg-/, "")))
      .sort((x, y) => LEVERAGE.indexOf(x.id.replace(/^msg-/, "")) - LEVERAGE.indexOf(y.id.replace(/^msg-/, "")))
      .map((f) => ({ id: f.id.replace(/^msg-/, ""), title: f.title })),
    trust: {
      stops: hits.filter((f) => f.severity === "stop" && (f.area === "listing" || f.area === "deal")).map((f) => f.title),
      checks: hits.filter((f) => f.severity === "verify" && (f.area === "listing" || f.area === "deal")).map((f) => f.title),
    },
    seller: {
      // A feed name that doesn't match its own link isn't shown (it may be another business).
      name: m.listing.dealerName ?? (live && !liveSeller(live).mismatch ? liveSeller(live).name : null),
      type: m.listing.sellerType === "dealer" || m.listing.sellerType === "private" ? m.listing.sellerType : "unknown",
      place: (live ? [live.city, live.state].filter(Boolean).join(", ") || null : null) ?? m.listing.place ?? null,
      listings: history ? history.stints.length : null,
      sellers: historySellers,
    },
    replyTips: replyHits.map((h) => ({ title: h.title, suggest: h.suggest })),
    mileage: {
      miles: m.listing.miles ?? reportMiles?.miles ?? null,
      // One age everywhere (lib/car-age): the evidence, the scam rules and the answers give the same miles a year.
      age: carYear ? Math.max(1, Math.round(carAgeYears(carYear))) : null,
      year: carYear,
    },
    // One complaints source: the hybrid's own list when there is one (the "What breaks next" section), else NHTSA's list
    // for the model year, which can mix the gas and hybrid cars.
    problems: {
      ...(breaks?.counts?.length
        ? { complaints: breaks.complaints, who: breaks.name, top: breaks.counts.map((t) => ({ area: t.key, count: t.n, when: whenText(t.range, m.listing.miles) })) }
        : { complaints: a.complaints?.total ?? null, top: (a.complaints?.topComponents ?? []).map((t) => ({ area: t.component, count: t.count })) }),
      known: knownIssues.map((k) => k.title),
    },
    battery,
    recallList: (a.recalls ?? []).map((r) => ({ part: plainRecallAreas([r]), risk: r.consequence, fix: r.remedy })),
    inspect: breaks?.items.map((i) => i.check) ?? [],
    perYear: (() => {
      if (selling || milesHold) return null;
      const o = costPerYear(m, valuation, sources?.sold ?? sources?.active ?? null, readBuyerZip().state, 3, DEFAULT_MILES_PER_YEAR);
      return o ? { total: Math.round(o.perYear), running: o.running != null ? Math.round(o.running) : null, miles: DEFAULT_MILES_PER_YEAR, years: 3 } : null;
    })(),
    feedHistory: hits.filter((f) => f.severity !== "note" && f.area === "car" && FEED_HISTORY.test(f.id) && !/miles|rollback/.test(f.id)).map((f) => f.title),
    priced: !!sources,
    historyRead: answers.damage !== "unknown" || answers.title !== "unknown",
    carfax: live?.carfaxUrl ?? null,
    recalls: a.recalls?.length ?? null,
    nicbLink: goodVin ? verifyLinks(goodVin, make).find((l) => l.kind === "nicb")?.href ?? null : null,
    inspection,
    // Selling their own car: the selling values on the page.
    sell: selling ? {
      car: carName(m),
      private: sellV?.privateV && !sellV.privateV.unpriced ? {
        low: sellV.privateV.low, high: sellV.privateV.high, fair: sellV.privateV.fair,
        listAt: Math.round(sellV.privateV.fair / (1 - ASKING_GAP) / 100) * 100, confidence: sellV.privateV.confidence,
      } : null,
      dealerAsk: sellV?.dealerV && !sellV.dealerV.unpriced ? sellV.dealerV.fair : null,
      unpriced: sellV?.privateV?.unpriced ?? null,
      recalls: a.recalls?.length ?? null,
      historyRead: answers.damage !== "unknown" || answers.title !== "unknown",
      carfax: live?.carfaxUrl ?? null,
      miles: m.listing.miles ?? reportMiles?.miles ?? null,
      vin: goodVin,
      history: answers.damage !== "unknown" || answers.title !== "unknown" ? { damage: DAMAGE_LABEL[answers.damage], title: TITLE_LABEL[answers.title] } : null,
      feedHistory: hits.filter((f) => f.severity !== "note" && f.area === "car" && FEED_HISTORY.test(f.id) && !/miles|rollback/.test(f.id)).map((f) => f.title),
    } : null,
    recallAreas: a.recalls?.length ? plainRecallAreas(a.recalls) : null,
    recallsChecked: proofSum.rating.nhtsa !== "none" || proofSum.rating.maker !== "none",
    crash: a.ratings ? a.ratings.map((r) => ({ version: r.description, overall: r.overall, front: r.front, side: r.side, rollover: r.rollover })) : null,
    recallLookup: goodVin ? (verifyLinks(goodVin, make).find((l) => l.kind === "maker")?.href ?? verifyLinks(goodVin, make)[0]?.href ?? null) : null,
    sellerMessage: sellerMessage({ carName: carName(m), listing: m.listing, hits, checklist, recallCount: a.recalls?.length ?? null, topComplaint: a.complaints?.topComponents[0]?.component ?? null, knownIssues, phrase, breaksQuestion: breaksQuestion(breaks), batteryOver: battery?.over ?? null }),
    dealer: m.listing.sellerType === "dealer",
    // The costs section's own default (your saved ZIP's state); the answer points there for changes.
    otd: (() => {
      const input = defaultOtdInput(m, readBuyerZip().state);
      return input ? { total: outTheDoor(input).total, state: STATES[input.state], inspection: input.inspection } : null;
    })(),
    fuel: (() => {
      const r = runningFor(m, 0, DEFAULT_MILES_PER_YEAR);
      return r ? { label: r.label, mpg: r.mpg, perYear: Math.round(r.cost.total), perMonth: Math.round(r.cost.perMonth) } : null;
    })(),
  };

  /** The mechanic / friend brief's facts, from what's on the page now (lib/report/brief.ts redacts and trims them). */
  const briefInput = (): BriefInput => {
    const day = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
    const today = day(localDate());
    const totals = m.listing.priceTerms && m.listing.price == null ? termsTotals(m.listing.priceTerms) : null;
    const dispute = disputeLine(m.listing, "miles");
    const pt = deviceDraft.fields.powertrain;
    return {
      generated: today,
      car: {
        name: carName(m),
        vin: goodVin,
        miles: dispute ? null : m.listing.miles,
        milesDispute: dispute,
        milesNote: dispute ? null : notSure(m.listing, "miles"),
        color: m.listing.exteriorColor,
        powertrain: pt ? POWERTRAIN_TEXT[pt] : null,
        sellerType: m.listing.sellerType,
        place: pageCtx.seller.place,
        url: m.listing.url ?? live?.url ?? null,
      },
      issues: hits
        .filter((f) => f.severity !== "note")
        .map((f) => ({ title: f.title, reason: f.reason, severity: f.severity as "stop" | "verify", fromMessages: f.evidence === "messages" || f.evidence === "told" || f.evidence === "ad-or-seller" })),
      known: knownIssues.map((k) => ({ title: k.title, source: k.label })),
      recalls: a.recalls?.length ?? null,
      questions: decision.areas.flatMap((r) => r.unknown),
      amounts: [
        // The same figures and words as the page's header (lib/listing/headline): "at least" and labelled choices kept.
        ...priceFacts(m.listing).map((f, i) => ({ label: m.listing.price != null ? (i === 0 ? "Asking price" : "Other price") : "The ad's total", value: `${f.value} (${f.label})` })),
        m.listing.price == null && !totals && notSure(m.listing, "price") ? { label: "Price", value: notSure(m.listing, "price")! } : null,
        milesHold ? { label: "Price estimate", value: "Paused: the mileage is disputed" } : pageCtx.estimate ? { label: "Price estimate", value: `${money(pageCtx.estimate.low)}–${money(pageCtx.estimate.high)} (from ${pageCtx.estimate.basis}; an estimate)` } : null,
        pageCtx.otd ? { label: "Out-the-door estimate", value: `${money(Math.round(pageCtx.otd.total))} in ${pageCtx.otd.state} (an estimate)` } : null,
        pageCtx.fuel ? { label: "Fuel and upkeep", value: `about ${money(pageCtx.fuel.perYear)} a year at ${DEFAULT_MILES_PER_YEAR.toLocaleString("en-US")} miles (an estimate)` } : null,
      ].filter((x): x is { label: string; value: string } => !!x),
      evidence: [
        a.checkedAt ? { what: "NHTSA records read (VIN decode, recalls, complaints)", date: day(a.checkedAt) } : null,
        sources ? { what: "Price check against similar cars for sale", date: recordedAt ? day(recordedAt) : today } : null,
        ...counted.map((p) => ({
          what: `${SOURCE_NAME[p.read.source]} you attached${p.read.odometer ? `, last odometer reading ${p.read.odometer.miles.toLocaleString("en-US")}` : ""}`,
          date: p.read.odometer?.date ?? null,
        })),
        answers.damage !== "unknown" || answers.title !== "unknown" ? { what: `History report answers you recorded: ${DAMAGE_LABEL[answers.damage].toLowerCase()}, ${TITLE_LABEL[answers.title].toLowerCase()}`, date: null } : null,
        allReplies.trim() ? { what: "The seller's messages, checked on this device (their words aren't included unless you add them)", date: null } : null,
      ].filter((x): x is { what: string; date: string | null } => !!x),
      sellerWords: allReplies,
    };
  };

  const reportFile = (short: boolean) =>
    `vinverdict-${carName(m).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "car"}-${localDate()}${short ? "-short" : ""}.md`;

  const priceCheck = (
    <>
    {auction?.soldPrice && (
      <p className="mb-4 rounded-md border border-accent/40 px-3 py-2">
        <span className="font-semibold">Last sold at a dealer auction: ${auction.soldPrice.toLocaleString("en-US")}</span>
        {auction.record?.saleDate ? ` on ${auction.record.saleDate}` : ""} (you told VinVerdict). That&apos;s a wholesale price: what a dealer paid before
        auction fees and reconditioning. Dealers resell auction cars with a markup, so use it to judge how much room a dealer&apos;s asking price leaves.
      </p>
    )}
    <PriceCheck
      key={zipTick}
      a={m}
      carId={savedId}
      state={priceState}
      action={priceAction}
      pending={pricePending}
      valuation={valuation}
      answer={answer}
      hold={selling ? null : milesHold}
      guest={guest}
      recordedAt={recordedAt}
      purpose={selling ? "sell" : "buy"}
      vinOnly={vinOnly}
      details={details}
      onDetails={setDetails}
      known={{ miles: known.miles, trim: known.trim, milesFrom: known.milesFrom }}
      sell={sellV}
    />
    </>
  );
  const historyReport = (
    <HistoryReport value={answers} onChange={(patch) => setReport((r) => ({ ...r, ...patch }))} from={proofSum.from} live={live} vin={goodVin} selling={selling} adOffers={adOffersHistoryReport(m.text)} />
  );
  const checkYourself = (
    <CheckYourself
      vin={goodVin}
      make={make}
      live={live}
      proofs={proofs}
      onProofs={setProofs}
      summary={proofSum}
      savedNote={savedId ? (proofSaved ? "The findings (not the images) are saved with this car in My cars." : "The findings (not the images) are saved with this car in My cars as you add them.") : null}
      ai={AI_MODE ? { guest } : null}
      verdict={{ title: decision.title, findings: decision.findings.map((f) => f.title) }}
    />
  );
  const sourcesList = <ReportSources a={m} hits={selling ? [] : hits} live={live} sources={sources} history={rawHistory} recordedAt={recordedAt} report={answers} proofs={counted} />;

  // A pasted ad without a VIN: one close match among the dealer cars for sale nearby (no extra lookup).
  const sameCar = !goodVin && !selling && sources?.comps ? findSameCar(m.listing, a.decoded?.year ?? m.listing.year, sources.comps.active) : null;
  const photos = live?.photos?.length ? live.photos : matchPhotos && sameCar?.comp.photos?.length ? sameCar.comp.photos : shots;
  const nav = selling
    ? [
        { id: "verdict", label: "Your car" },
        { id: "history-report", label: "History report" },
        { id: "price-check", label: "Value" },
        ...(history ? [{ id: "listing-history", label: "Listings" }] : []),
        { id: "safety", label: "Safety" },
        { id: "check-yourself", label: "Check it yourself" },
        { id: "sources", label: "Sources" },
      ]
    : [
        { id: "verdict", label: "Verdict" },
        { id: "history-report", label: "History report" },
        { id: "price-check", label: "Price" },
        { id: "deal-finder", label: "Deal finder" },
        { id: "check-yourself", label: "Check it yourself" },
        { id: "photo-check", label: "Photos" },
        { id: "safety", label: "Safety" },
        { id: "costs", label: "Costs" },
        { id: "before-you-buy", label: "Before you buy" },
        { id: "sources", label: "Sources" },
      ];

  // Bad news found on the page beyond the listing and the history report: drafted on the Save card, never dropped.
  const findingIds = new Set(hits.map((h) => h.id.replace(/^msg-/, "")));
  const badNews = {
    accident: findingIds.has("live-accident") ? "the VIN's history data" : null,
    branded: findingIds.has("title-washing") ? "the title's history" : null,
  };
  // A visitor's "My list" entry (this device only), filled in with what they confirm on the Save card.
  // The miles the page knows (the ad, its live listing, or a history report's last reading) when the draft has none.
  const withKnownMiles = <D extends { fields: { miles: number | null }; from: { miles?: string } }>(d: D): D =>
    d.fields.miles != null || milesUsed == null
      ? d
      : { ...d, fields: { ...d.fields, miles: milesUsed }, from: { ...d.from, miles: known.miles != null ? known.milesFrom ?? "the listing" : reportMiles ? `${reportMiles.source}'s last reading` : "the listing" } };

  const listCar = (): ListCar => ({
      id: listCarId(goodVin, a.text),
      savedAt: new Date().toISOString(),
      title: carName(m),
      text: a.text,
      vin: goodVin,
      price: m.listing.price,
      dealerFee: dealerFee(m.listing) || null,
      miles: m.listing.miles,
      level: decision.level,
      verdict: decision.title,
      areas: decision.areas.map(({ area, status, line }) => ({ area, status, line })),
      unknown: decision.areas.reduce((n, r) => n + r.unknown.length, 0),
      warnings: decision.findings.filter((f) => f.severity !== "note").slice(0, 5).map((f) => f.title),
      note: "",
      // For Compare finalists: the price and what it covers, the miles or their dispute, the open concerns, the running cost.
      compare: snapshotFrom({
        listing: m.listing,
        text: a.text,
        findings: decision.findings,
        running: pageCtx.fuel ? { perYear: pageCtx.fuel.perYear, label: pageCtx.fuel.label } : null,
        historyRead: answers.damage !== "unknown" || answers.title !== "unknown",
        sellerAnswered: !decision.areas.find((r) => r.area === "deal")?.unknown.some((u) => u.startsWith("Ask the seller")),
      }),
    });

  // ----- The report's rows (buying): each finding sits in the row it's about, worst first. -----
  const area = (x: "listing" | "car" | "price" | "deal") => decision.areas.find((r) => r.area === x)!;
  const rank = { stop: 0, verify: 1, unchecked: 2, ok: 3 } as const;
  const worse = (x: AreaRow, y: AreaRow) => (rank[x.status] <= rank[y.status] ? x : y);
  const sellerArea = worse(area("listing"), area("deal"));
  const inRow = (pred: (f: Finding) => boolean) => hits.filter(pred);
  const sellerHits = inRow((f) => (f.area === "listing" || f.area === "deal") && f.id !== "finance-gap");
  const carHits = inRow((f) => f.area === "car");
  const priceHits = inRow((f) => f.area === "price");
  const financeHits = inRow((f) => f.id === "finance-gap");
  const alertOf = (fs: Finding[]) => fs.filter((f) => f.severity === "stop").map((f) => f.id).sort().join(",");
  const isDealer = m.listing.sellerType === "dealer";
  // Who sells it and where, as the ad or its live listing says (never a feed name that doesn't match its own link).
  const sellerPlace = [
    pageCtx.seller.name ?? (isDealer ? "Dealer" : m.listing.sellerType === "private" ? "Private seller" : null),
    pageCtx.seller.place ?? (m.listing.dealerCard ? `${m.listing.dealerCard.city}, ${m.listing.dealerCard.state}` : m.listing.place ?? null),
  ].filter(Boolean).join(", ");
  const sellerTitle = isDealer ? "Dealer & delivery" : "Seller & listing";
  const knows = knowsList({
    car: carName(m), vin: goodVin, price: m.listing.price, dealerFee: dealerFee(m.listing),
    priceNotSure: notSure(m.listing, "price"), milesNotSure: reportMiles ? null : notSure(m.listing, "miles"),
    // The ad's miles, or the latest history report's last reading when the ad has none.
    miles: m.listing.miles ?? reportMiles?.miles ?? null,
    milesFrom: m.listing.miles ? null : reportMiles ? `${reportMiles.source}'s last reading` : null,
    history: answers.damage !== "unknown" || answers.title !== "unknown"
      ? { damage: answers.damage === "unknown" ? "accidents not read" : DAMAGE_LABEL[answers.damage], title: answers.title === "unknown" ? "" : TITLE_LABEL[answers.title], owners: [...counted].reverse().find((p) => p.read.owners)?.read.owners ?? m.listing.ownerCount }
      : null,
    carfax: live?.carfaxUrl ?? null,
    estimate: answer ? { low: answer.low, high: answer.high, basis: answer.basis === "similar-cars" ? "similar cars for sale" : sources ? null : `your ${guide?.name ?? "price guide"} number` } : null,
    listings: history ? history.stints.length : null,
    recallsChecked: proofSum.rating.nhtsa !== "none" || proofSum.rating.maker !== "none",
    recalls: a.recalls?.length ?? null,
    recallLookup: pageCtx.recallLookup,
    sellerAnswers: Object.values(checklist).filter((x) => x != null).length + told.filter((t) => t.reply).length,
    auctionSold: auction?.soldPrice ?? null,
    priced: pageCtx.priced,
    nicb: proofSum.rating.nicb,
    inspection,
    vinAtCar: vinAtCarHits.some((h) => h.id === "proof-vin-mismatch") ? "mismatch" : vinAtCarHits.some((h) => h.id === "proof-vin-match") ? "match" : null,
    nicbLink: goodVin ? verifyLinks(goodVin, make).find((l) => l.kind === "nicb")?.href ?? null : null,
    feedHistory: pageCtx.feedHistory,
    adClaims: adClaims(m.listing),
  });
  const knownCount = knows.filter((k) => k.done).length;
  const nextMissing = knows.find((k) => !k.done);
  const recallCount = a.recalls?.length ?? null;
  const safetyLine = [
    battery ? batteryShort(battery) : null,
    recallCount != null ? (recallCount ? `${recallCount} model-year recall${recallCount === 1 ? "" : "s"} on record (this car's repairs not checked)` : "No model-year recalls on record") : null,
    a.complaints?.total ? `${a.complaints.total.toLocaleString("en-US")} owner complaints for the model year` : null,
  ].filter(Boolean).join(". ") || "Recalls, complaints and crash tests for the model year";
  const vehicleLine = [
    a.decoded ? [a.decoded.year, a.decoded.make ? makeName(a.decoded.make) : null, a.decoded.model, a.decoded.trim].filter(Boolean).join(" ") + " by its VIN" : null,
    goodVin ? `VIN ending ${goodVin.slice(-6)}` : "No VIN yet",
    // The EPA figure already says "MPG combined" ("32 MPG combined (28 city / 39 highway)").
    mpgLine(pageCtx.fuel, m.listing),
  ].filter(Boolean).join(". ");
  const showFinance = m.listing.sellerType !== "private";
  const financeLine = dealChecked
    ? dealChecked.summary
    : financeHits.length
      ? financeHits[0].title
      : "Check the dealer's buyer's order or financing worksheet before you sign";
  const rowSeller = (
    <ReportRow key="seller" id="row-seller" title={sellerTitle} line={sellerArea.line} status={sellerArea.status} unknown={[...area("listing").unknown, ...area("deal").unknown]} alert={alertOf(sellerHits)}>
      {sameCar && <SameCarCard match={sameCar} onCheckVin={onCheckVin} onUsePhotos={() => setMatchPhotos((x) => !x)} usingPhotos={matchPhotos} />}
      <Findings list={sellerHits} vin={goodVin} />
      <div id="ask-seller" className="scroll-mt-4">
        <Checklist value={checklist} onChange={setChecklist} dealer={isDealer}>
          <SellerMessage
            carName={carName(m)}
            listing={m.listing}
            hits={hits}
            checklist={checklist}
            recallCount={a.recalls?.length ?? null}
            topComplaint={a.complaints?.topComponents[0]?.component ?? null}
            knownIssues={knownIssues}
            phrase={phrase}
            breaksQuestion={breaksQuestion(atMiles(m.breaks ?? a.breaks, m.listing.miles))}
          />
          <SellerReplies value={replies} onChange={setReplies} hits={replyHits} />
          {isDealer && <DealerCheck name={m.listing.dealerName ?? (live ? liveSeller(live).name : null)} />}
        </Checklist>
      </div>
      {AI_MODE && goodVin && dealerUrls(live, history).length > 0 && <DealerCheckAi urls={dealerUrls(live, history)} vin={goodVin} guest={guest} />}
      <BuyerProtection a={m} />
    </ReportRow>
  );
  const sellerFirst = sellerArea.status === "stop";
  const rows = [
    ...(sellerFirst ? [rowSeller] : []),
    <ReportRow key="history" id="row-history" title="History & title" line={m.listing.ownersMultiple && !/owner/i.test(area("car").line) ? `${area("car").line}. More than one owner` : area("car").line} status={area("car").status} unknown={area("car").unknown} alert={alertOf(carHits)}>
      <Findings list={carHits} vin={goodVin} />
      {!guest && goodVin && <AutoResearch vin={goodVin} onResult={setWeb} listing={{ price: m.listing.price ?? null, year: m.decoded?.year ?? m.listing.year ?? null, miles: m.listing.miles ?? null, seller: m.listing.sellerType ?? null, source: "check" }} />}
      {historyReport}
      {history && <ListingHistory h={history} />}
      {checkYourself}
      {/* Listing photos with a public address can be reverse-searched; screenshots stay on the device, so those get the steps instead. */}
      <PhotoCheck photos={live?.photos ?? []} dealer={isDealer} />
    </ReportRow>,
    <ReportRow key="price" id="row-price" title="Price & fees" line={area("price").line} status={area("price").status} unknown={area("price").unknown} alert={alertOf(priceHits)}>
      <Findings list={priceHits} vin={goodVin} />
      {priceCheck}
      <DealFinder m={m} owner={!guest} onSummary={setDeal} answer={answer} onCohort={setCohort} hold={selling ? null : milesHold} />
      <SectionTabs
        id="costs"
        title="What it'll cost"
        intro="The price is only the start: tax and fees on the day, then what it costs to own each year."
        tabs={[
          /* key: start the calculator again with the live price once it arrives */
          { id: "otd", label: "Out the door", content: <OutTheDoor key={`${live ? "live" : "pasted"}-${zipTick}-${m.listing.price ?? ""}-${m.listing.docFee ?? ""}-${m.listing.sellerType}`} a={m} /> },
          { id: "year", label: "Cost per year", content: <CostPerYear key={`${m.listing.price}-${valuation?.fair ?? 0}-${zipTick}`} a={m} valuation={valuation} comps={sources?.sold ?? sources?.active ?? null} /> },
          { id: "running", label: "Fuel and upkeep", content: <RunningCost a={m} /> },
        ]}
      />
    </ReportRow>,
    ...(showFinance
      ? [
          <ReportRow key="finance" id="row-finance" title="Dealer's numbers & financing" line={financeLine} status={dealChecked && (dealChecked.wrong || dealChecked.remove) ? "verify" : null}>
            <Findings list={financeHits} vin={goodVin} />
            {/* The dealer's paperwork: only dealers have a buyer's order. */}
            <DealSheet ad={{ price: m.listing.price, docFee: m.listing.docFee, sellerType: m.listing.sellerType }} terms={m.listing.priceTerms ?? null} car={carName(m)} modelYear={m.decoded?.year ?? m.listing.year} guest={guest} ai={AI_MODE} onChecked={setDealChecked} />
          </ReportRow>,
        ]
      : []),
    <ReportRow key="safety" id="row-safety" title={battery ? "Hybrid battery & safety" : "Safety & reliability"} line={safetyLine} status={null}>
      {battery && <p className="text-[0.97rem]">{batteryText(battery)} <ExternalLink href={REF[battery.term.source].href} className="link">source</ExternalLink></p>}
      <Safety a={m} />
    </ReportRow>,
    <ReportRow key="vehicle" id="row-vehicle" title="The car & its VIN" line={vehicleLine} status={null}>
      {goodVin && a.decoded && <VinDecode vin={goodVin} decoded={a.decoded} size="sm" />}
      <ReadPanel listing={original.listing} text={original.text} onFix={onFix} guest={guest} ai={AI_MODE} />
      {photos.length > 0 && (
        <CarGallery
          photos={photos}
          label={carName(m)}
          caption={
            live?.photos?.length
              ? `Photos from its listing${live.sellerName ? ` at ${live.sellerName}` : ""} (via ${live.source}).`
              : matchPhotos && sameCar
                ? "Photos of the likely same car at a dealer (via Auto.dev). Confirm with the seller that it's the same car."
                : "Your screenshots, shown on this device only."
          }
        />
      )}
      <Facts a={a} live={live} />
    </ReportRow>,
    ...(sellerFirst ? [] : [rowSeller]),
    <ReportRow key="before" id="row-before" title="Before you buy" line={`${knownCount} of ${knows.length} things known${nextMissing ? `. Next: ${nextMissing.label.toLowerCase()}` : ""}`} status={null}>
      <KnowsPanel items={knows} />
      <SectionTabs
        id="before-you-buy"
        title="At the car and on the day"
        intro="What to have checked, and how to pay safely. Ticking a box here is your note, not proof."
        tabs={[
          {
            id: "car", label: "At the car",
            content: (
              <div className="space-y-8">
              <AtTheCar
                vins={atCarVins}
                setVin={(place, vin) => setAtCarVins((v) => ({ ...v, [place]: vin }))}
                vinHits={vinAtCarHits}
                title={titlePaper}
                onTitle={setTitlePaper}
                seller={sellerName}
                onSeller={setSellerName}
                titleHits={titleFound}
                dash={dash}
                onDash={setDash}
                dashHits={dashFound}
                ai={AI_MODE}
                guest={guest}
                onCheckWith={!goodVin && onRecheck ? (vin) => {
                  saveTold(keyFor(vin), told);
                  saveAtCar(keyFor(vin), { vins: atCarVins, dash, title: titlePaper, seller: sellerName });
                  onRecheck(`${original.text}\nVIN: ${vin}`);
                } : null}
              />
              <WalkAround items={walkList} marks={walkMarks} onMarks={setWalkMarks} hits={walkFound} carKey={toldKeyFor} carName={carTitle} />
              </div>
            ),
          },
          { id: "inspect", label: "Inspection list", content: <InspectionList a={m} /> },
          { id: "day", label: "Buying day", content: <BuyingDay key={zipTick} vin={a.listing.vin} seller={m.listing.sellerType} /> },
        ]}
      />
    </ReportRow>,
    <ReportRow key="sources" id="row-sources" title="Sources" line="Where every fact on this report comes from, with links" status={null}>
      {sourcesList}
    </ReportRow>,
  ];
  // The decision's one action: what to do next, for this verdict.
  // One primary action from the current state, highest stakes first (lib/verdict/next-step.ts).
  const primary = nextStep({
    level: decision.level,
    hitIds: hits.map((h) => h.id),
    priceUnclear: m.listing.price == null && !!m.listing.unsure?.some((u) => u.field === "price"),
    // Two prices or a range (no conditional terms): "which is the price?", not "isn't the cash price".
    priceConflict: m.listing.price == null && !m.listing.priceTerms && !!m.listing.unsure?.some((u) => u.field === "price" && (u.values.length > 1 || /^a range\b/.test(String(u.values[0])))),
    priceMissing: m.listing.price == null && !m.listing.unsure?.some((u) => u.field === "price"),
    dealer: isDealer,
    sellerStop: sellerArea.status === "stop",
    historyRead: answers.damage !== "unknown" || answers.title !== "unknown",
  });
  // What changed since the last message told (lib/verdict/next-step `changeNote`): set when a told item is added or
  // undone, and only for a consequential change (a level, a mileage hold, a seller-reported price).
  const priceTotals = m.listing.priceTerms && m.listing.price == null ? termsTotals(m.listing.priceTerms) : null;
  const snap: Snapshot = { level: decision.level, title: decision.title, dispute: selling ? null : disputeLine(m.listing, "miles"), revised: priceTotals?.revised ?? null, total: priceTotals?.total ?? null };
  const snapKey = JSON.stringify(snap);
  if (!changed) setChanged({ told: told.length, key: snapKey, snap, note: null });
  else if (changed.told !== told.length) setChanged({ told: told.length, key: snapKey, snap, note: changeNote(changed.snap, snap) });
  else if (changed.key !== snapKey) setChanged({ ...changed, key: snapKey, snap });

  return (
    <ReportPartsContext.Provider value={setPart}>
    <div className="report space-y-8">
      {onSummary && goodVin && (
        <ReportSummary
          summary={{ vin: goodVin, car: carName(m), verdict: decision.title, level: decision.level, price: m.listing.price ?? null, recalls: a.recalls?.length ?? null }}
          onSummary={onSummary}
        />
      )}
      <header id="verdict" className="space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <div className="min-w-0">
            {(m.listing.url ?? live?.url) && (
              <p className="mb-1 text-sm print:hidden">
                <ExternalLink href={(m.listing.url ?? live?.url)!} className="link">Original listing</ExternalLink>
              </p>
            )}
            <CarLine a={m} />
            {sellerPlace && <p className="mt-1 text-muted">{sellerPlace}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-2 text-sm print:hidden">
            {!selling && (pending || guest) && (
              <a href="#save" className="link" onClick={(e) => { e.preventDefault(); revealAndScroll("save"); }}>{pending ? "Save to My cars" : "Save to My list"}</a>
            )}
            <MoreMenu>
              {!selling && (
                <CopyButton
                  text={shareSummary({ name: carName(m), price: m.listing.price, dealerFee: dealerFee(m.listing), miles: m.listing.miles, vin: goodVin }, decision)}
                  label="Copy summary"
                  className="link"
                />
              )}
              <a href="#sources" className="link">Sources</a>
              <PrintButton />
              <ReportDownload build={reportText} fileName={reportFile} knownUrl={m.listing.url ?? live?.url ?? null} />
              {!selling && <MechanicBrief input={briefInput} />}
            </MoreMenu>
          </div>
        </div>
        {vinOnly && <PurposeToggle value={purpose} onChange={setPurpose} />}

        {selling ? (
          <>
            {goodVin && a.decoded && <VinDecode vin={goodVin} decoded={a.decoded} size="sm" />}
            <SellBox v={sellV?.privateV ?? null} looking={!done} />
          </>
        ) : (
          <>
          <VerdictSummary
            facts={facts}
            ai={AI_MODE && !guest}
            d={decision}
            requests={requests}
            draft={draft}
            rulesBelow={!!fit}
            action={
              <>
                <button type="button" className="btn btn-primary" onClick={() => revealAndScroll(primary.to)}>{primary.label}</button>
                {primary.why && <span className="text-sm text-muted">{primary.why}</span>}
                {(m.listing.price != null || priceTotals) && (
                  <button type="button" className="link text-sm" onClick={() => revealAndScroll("row-price")}>{priceTotals ? "Show the breakdown" : "See the price and fees"}</button>
                )}
              </>
            }
          />
          </>
        )}
        {/* Open right under the verdict: he asks here, and tells the report what he learns (each item can be undone). */}
        <Assistant
          ctx={pageCtx}
          told={told}
          onTell={tell}
          onUndo={(id) => setTold((x) => x.filter((t) => t.id !== id))}
          onClear={() => setTold([])}
          storeKey={toldKeyFor}
          keyFor={keyFor}
          onAddVin={onRecheck ? (vin) => {
            // What was told moves with the car: the next check is keyed by its VIN.
            saveTold(keyFor(vin), told);
            saveAtCar(keyFor(vin), { vins: atCarVins, dash, title: titlePaper, seller: sellerName });
            onRecheck(`${original.text}\nVIN: ${vin}`);
          } : null}
          onProof={(p) => {
            if (!newProofs(proofs, [p]).added.length) return false;
            setProofs((x) => [...x, p]);
            return true;
          }}
          onCheckVin={onCheckVin}
          build={() => reportText(m.listing.url ?? null, true)}
          guest={guest}
          ai={AI_MODE}
        />
        {!selling && (
          <>
          {changed?.note && told.length > 0 && (
            <div role="status" className="rounded-lg border border-border bg-surface px-4 py-3 print:hidden">
              <p className="font-semibold">{changed.note.title}</p>
              <p className="mt-1 text-sm">{changed.note.text}</p>
              <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                <button type="button" className="link" onClick={() => revealAndScroll(primary.to)}>{primary.label}</button>
                <button type="button" className="link" onClick={() => setTold((x) => x.slice(0, -1))}>Undo the last message</button>
              </p>
            </div>
          )}
          {fit && <RulesFit fit={fit} />}
          </>
        )}
      </header>

      {selling ? (
        <>
          <SectionNav items={nav} />
          {historyReport}
          {priceCheck}
          {history && <ListingHistory h={history} />}
          <Facts a={a} live={live} />
          <Safety a={m} />
          {checkYourself}
          {sourcesList}
        </>
      ) : (
        <section aria-label="Report details">
          <div className="mb-1 flex items-center justify-between gap-3 print:hidden">
            <p className="text-sm text-muted">Each row opens to its evidence and sources.</p>
            <ExpandAll />
          </div>
          <div className="border-t border-border">{rows}</div>
        </section>
      )}

      {pending ? (
        <SaveCard
          draft={withKnownMiles(pending)}
          report={answers}
          badNews={badNews}
          where="My cars"
          openHref="/checked"
          existing={savedId != null}
          onSave={async (fields) => {
            const value = answer ? { fairLow: answer.low, fairHigh: answer.high, dealLabel: answer.label, fair: answer.likely } : null;
            // The verdict and findings as this page shows them now (with the live history and attached reports), not
            // the first reading from before they arrived.
            const order = { hide: 0, flag: 1, info: 2 } as const;
            // My cars shows the verdict this page's headline gives (a reported accident is "Verify", not a scam's "Stop").
            const fromLevel = { stop: "hide", verify: "verify", investigate: "clear", thin: "caution" } as const;
            const base = {
              ...pending.base,
              verdict: fromLevel[decision.level],
              risk: result.risk,
              facts: { ...pending.base.facts, ...(deal ? { deal } : {}), findings: [...result.hits].sort((x, y) => order[x.action] - order[y.action]).filter((h) => h.action !== "info").slice(0, 5).map((h) => h.title) },
            };
            const r = await saveCheckedCarAction(JSON.stringify({ base, fields, value }));
            if (!r.ok) return r;
            setSavedId(r.id);
            return { ok: true };
          }}
        />
      ) : guest && !selling ? (
        <SaveCard
          draft={withKnownMiles(deviceDraft)}
          report={answers}
          badNews={badNews}
          where="My list"
          openHref="/mine"
          existing={inList}
          onSave={async (fields, from) => {
            const car: ListCar = {
              ...listCar(),
              price: fields.price,
              miles: fields.miles,
              details: {
                sourceUrl: fields.sourceUrl,
                mpg: fields.mpgComb != null || fields.mpgCity != null || fields.mpgHwy != null ? { comb: fields.mpgComb, city: fields.mpgCity, hwy: fields.mpgHwy } : null,
                powertrain: fields.powertrain,
                titleStatus: fields.titleStatus,
                accident: fields.accident,
                // Where they came from, so the ad's "clean title" stays the seller's word in My list.
                ...(fields.titleStatus !== "unknown" && from.titleStatus ? { titleFrom: from.titleStatus } : {}),
                ...(fields.accident !== "unknown" && from.accident ? { accidentFrom: from.accident } : {}),
                ...((c) => ({ ...c, make: c.make ? makeName(c.make) : null }))(carIdentity(m)),
                ...(deal ? { deal } : {}),
              },
            };
            return saveList(upsertList(loadList(), car)) ? { ok: true } : { ok: false, message: "Couldn't save on this device (a private window, or the browser's storage is full)." };
          }}
        />
      ) : (
        saveNote && <p className="border-t border-border pt-6 text-sm text-muted">{saveNote}</p>
      )}

      {a.notices.length > 0 && (
        <ul className="space-y-1 text-sm text-muted">
          {a.notices.map((n) => (
            <li key={n}>Note: {n}</li>
          ))}
        </ul>
      )}
    </div>
    </ReportPartsContext.Provider>
  );
}

/** A row's findings, worst first, each with where its evidence comes from and its source. */
function Findings({ list, vin }: { list: Finding[]; vin: string | null }) {
  if (!list.length) return null;
  return (
    <ul className="divide-y divide-border border-y border-border">
      {list.map((h) => (
        <HitRow key={h.id} hit={h} vin={vin} />
      ))}
    </ul>
  );
}

/** Copy, sources, print and the Markdown file, folded into one menu so the report starts with the car and the decision. */
function MoreMenu({ children }: { children: ReactNode }) {
  return (
    <details className="relative">
      <summary className="link cursor-pointer list-none [&::-webkit-details-marker]:hidden">More</summary>
      <div className="absolute right-0 z-20 mt-2 w-[min(22rem,calc(100vw-2rem))] space-y-3 rounded-lg border border-border bg-surface p-4 shadow-lg [&>*]:block">
        {children}
      </div>
    </details>
  );
}

/** Opens or closes every row of this report at once. */
function ExpandAll() {
  const [open, setOpen] = useState(false);
  return (
    <button
      type="button"
      className="link min-h-11 text-sm"
      aria-pressed={open}
      onClick={(e) => {
        const next = !open;
        e.currentTarget.closest(".report")?.querySelectorAll<HTMLDetailsElement>("details.report-row").forEach((d) => (d.open = next));
        setOpen(next);
      }}
    >
      {open ? "Collapse all" : "Expand all"}
    </button>
  );
}

/** "Hybrid battery warranty: over", the start of the battery line, for a row's one-line summary. */
function batteryShort(b: Parameters<typeof batteryText>[0]): string {
  return batteryText(b).split(/ \(|\. /)[0];
}

/** VIN only: checking a car to buy, or valuing your own. */
function PurposeToggle({ value, onChange }: { value: "buy" | "sell"; onChange: (v: "buy" | "sell") => void }) {
  const opts: ["buy" | "sell", string][] = [["buy", "I'm thinking of buying it"], ["sell", "It's mine: what's it worth?"]];
  return (
    <fieldset className="flex flex-wrap gap-1.5 print:hidden">
      <legend className="sr-only">Buying or selling</legend>
      {opts.map(([v, label]) => (
        <label
          key={v}
          className={`cursor-pointer rounded-md border px-3 py-1.5 text-sm transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent/40 ${
            value === v ? "border-foreground bg-foreground font-semibold text-background" : "border-border-strong text-muted hover:border-foreground hover:text-foreground"
          }`}
        >
          <input type="radio" name="purpose" className="sr-only" checked={value === v} onChange={() => onChange(v)} />
          {label}
        </label>
      ))}
    </fieldset>
  );
}

/** Selling: the headline value, in the same place the buyer's verdict goes. */
function SellBox({ v, looking }: { v: Valuation | null; looking: boolean }) {
  const title = v?.unpriced ? "Needs an in-person appraisal" : v ? `About ${fmt(v.fair)} to a private buyer` : looking ? "Looking it up…" : "Confirm the details to price it";
  const text = v?.unpriced
    ? "Severe damage can't be priced from listing data. Details below."
    : v
      ? `Estimated range ${fmt(v.low)}–${fmt(v.high)}, from the advertised prices of similar cars near you (listed now or recently ended).${v.assumesClean ? " Priced as a car with no accidents: set the history report below if it has any." : ""}`
      : "VinVerdict looks the VIN up online, then prices it from similar cars near you.";
  return (
    <section className="rise d1 rounded-lg border-l-4 border-l-accent bg-accent-soft px-5 py-5">
      <h2 className="nums text-[2.2rem] font-extrabold tracking-tight sm:text-[2.9rem]">{title}</h2>
      <p className="mt-1 text-[1.05rem]">{text}</p>
    </section>
  );
}

/** The three things that matter most, inside the verdict box (feature 4). */
function HitRow({ hit, vin }: { hit: Finding; vin: string | null }) {
  const ref = RULE_SOURCE[hit.id];
  const here = ON_PAGE[hit.id];
  const decode = (hit.id === "vin-mismatch" || hit.id === "vin-decode-warning") && vin;
  return (
    <li className="grid gap-1 py-4 sm:grid-cols-[8.5rem_1fr] sm:gap-4">
      <span className={`tag h-fit w-fit ${SEVERITY_STYLE[hit.severity]}`}>{SEVERITY_LABEL[hit.severity]}</span>
      <div>
        <p className="font-semibold">
          {hit.title} <span className="ml-1 whitespace-nowrap text-sm font-normal text-muted">· {EVIDENCE_LABEL[hit.evidence]}</span>
        </p>
        <p className="text-muted">{hit.reason}</p>
        {(ref || here || decode) && (
          <p className="mt-1 text-sm text-muted">
            Source:{" "}
            {decode ? (
              <ExternalLink href={raw.decode(vin)}>NHTSA&apos;s decode of this VIN</ExternalLink>
            ) : here ? (
              <a href={here.anchor} className="text-accent underline underline-offset-2 hover:decoration-2">{here.name}</a>
            ) : (
              <ExternalLink href={ref!.href}>{ref!.name}</ExternalLink>
            )}
          </p>
        )}
      </div>
    </li>
  );
}

/** Opens every collapsed detail first, so the printout (or PDF) has the full report. */
function PrintButton() {
  return (
    <button
      type="button"
      className="link"
      onClick={() => window.print()}
    >
      Print or save as PDF
    </button>
  );
}

function carName(a: Analysis): string {
  const l = a.listing;
  // A VIN that fails its check digit decodes to some other car: the ad names it then (see analyze.ts).
  const d = a.vinCheck?.ok ? a.decoded : null;
  const { year, make, model } = carIdentity(a);
  // Without a decoded trim, the ad's own ("XLE"), and "Hybrid" when only its spec line says so ("Hybrid: Gas/Electric").
  const trim = d?.trim ?? l.trim ?? null;
  const hybrid = l.adHybrid && model && !/hybrid/i.test(`${model} ${trim ?? ""}`) ? "Hybrid" : null;
  return [year, make ? makeName(make) : null, model, hybrid, trim].filter(Boolean).join(" ") || "car";
}

/** What the result is about: the car's name as the title, then its asking price and miles. */
function CarLine({ a }: { a: Analysis }) {
  const l = a.listing;
  const name = carName(a);
  // What the buyer corrected is theirs, not the ad's.
  const entered = (f: "price" | "miles") => (l.fixed?.includes(f) ? " (you entered)" : "");
  const totals = l.priceTerms && l.price == null ? termsTotals(l.priceTerms) : null;
  const facts = [
    // With a dealer fee, the headline matches the ad's total ("$22,097"), and says what it's made of; a charge the ad
    // leaves open makes it "at least"; a cash and a dealer-financing price stay two labelled choices (lib/listing/headline).
    // The ad's own arithmetic, in one total: the breakdown is in the price row.
    ...priceFacts(l, entered("price")),
    // The ad gives two prices or two mileages: say so instead of picking one.
    l.price == null && !totals && adSays(l, "price") && { value: "Price not sure", label: `the ad shows ${adSays(l, "price")}` },
    l.miles != null && { value: miles(l.miles)?.replace(" mi", ""), label: `${l.miles === 1 ? "mile" : "miles"}${l.odometerKm ? ` (the ad gives ${l.odometerKm.toLocaleString("en-US")} km)` : ""}${entered("miles")}` },
    // The seller's readings against the ad's: neither is the car's yet, and every price figure waits.
    l.miles == null && disputeLine(l, "miles") && { value: "Mileage disputed · pricing paused", label: disputeLine(l, "miles")! },
    l.miles == null && !disputeLine(l, "miles") && adSays(l, "miles") && { value: "Miles not sure", label: `the ad shows ${adSays(l, "miles")}` },
  ].filter((x): x is { value: string; label: string } => !!x && !!x.value);
  return (
    <div className="rise min-w-0">
      <h1 className="text-[2rem] leading-tight sm:text-[2.6rem]">{name === "car" ? "This car" : name}</h1>
      {facts.length > 0 && (
        <p className="nums mt-1 flex flex-wrap gap-x-6 text-lg">
          {facts.map((f) => (
            <span key={f.label}>
              <strong className="font-bold">{f.value}</strong> <span className="text-muted">{f.label}</span>
            </span>
          ))}
        </p>
      )}
    </div>
  );
}

function Facts({ a, live }: { a: Analysis; live: Live | null }) {
  // [label, listing says, VIN decode, live listing], shared with the downloadable report.
  const shown = carFactRows(a, live);
  return (
    <Panel title="The car">
      <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="The car's details">
        <table className="nums w-full">
          <thead>
            <tr className="text-left text-sm text-muted">
              <th className="py-2 pr-4 font-medium" />
              <th className="py-2 pr-4 font-medium">Listing says</th>
              <th className="py-2 pr-4 font-medium">VIN decode (NHTSA)</th>
              {live && <th className="py-2 font-medium">Live listing ({live.source})</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {shown.map(([label, x, y, z]) => (
              <tr key={label}>
                <th scope="row" className="py-2 pr-4 text-left font-normal text-muted">{label}</th>
                <td className="py-2 pr-4 break-all">{x ?? "—"}</td>
                <td className="py-2 pr-4 break-all">{y ?? "—"}</td>
                {live && <td className="py-2 break-all">{z ?? "—"}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

/** A link with no VIN in it. The server never opens links, so offer the two ways that work. */
function LinkOnly({ host }: { host: string | null }) {
  return (
    <div className="space-y-4">
      <Panel title={`VinVerdict can't open ${host ?? "that link"} itself`}>
        <p className="text-sm text-muted">
          Listing sites block apps from reading their pages, and Facebook needs your login. Letting a server open any pasted link is also a
          security risk. Two ways that work:
        </p>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm">
          <li>
            <span className="font-medium">On a phone:</span> take screenshots of the listing (title and price, details, description) and press{" "}
            <span className="font-medium">Read screenshots</span> at the top. They&apos;re read on your phone.
          </li>
          <li>
            <span className="font-medium">On a computer, Paste &amp; check:</span> on the listing page press{" "}
            <kbd className="kbd">Ctrl</kbd>+<kbd className="kbd">A</kbd>, then{" "}
            <kbd className="kbd">Ctrl</kbd>+<kbd className="kbd">C</kbd>, come
            back and press <span className="font-medium">Paste &amp; check</span> at the top. Menus and ads are fine; VinVerdict picks out the price,
            miles, VIN and history box.
          </li>
        </ol>
        <p className="mt-3 text-sm text-muted">
          Or type the basics in the box, like &quot;2017 Accord EX-L 100k miles $9,000&quot;, or paste just the VIN to check the car and find where
          it&apos;s listed.
        </p>
      </Panel>
      <div className="pointer-coarse:hidden">
        <Bookmarklet />
      </div>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-border pt-8">
      <h2 className="section-title">{title}</h2>
      {children}
    </section>
  );
}
