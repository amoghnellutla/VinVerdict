/**
 * What an ad's own words say against its car, for ./place on any board: damage, how it was used, how many had it before,
 * a loan still on it. Read a sentence at a time, because a dealer's page is full of the same words about something else
 * ("we pay off your loan", "we also run a rental car business", "covers door damage"): those say nothing of this car.
 * It only ever keeps a car out of a list, never clears one. Pure.
 */
export type AdWords = { damage: string | null; use: string | null; owners: string | null; lien: string | null };

const NO = /\b(?:no|not|never|none|without|zero|free (?:of|from)|isn'?t|wasn'?t|hasn'?t|haven'?t|doesn'?t|don'?t|didn'?t|nor)\b/i;
/** The dealer's business, a warranty or the reader's own car, not this one. */
const ELSEWHERE = /\b(?:covers?|covered|coverage|protects?|protection|waiver|insurance|warranty|against|we (?:also |do |don'?t |only |never )*(?:offer|sell|run|buy|pay|accept|take|have|rent)|you|your|trade-?ins?)\b/i;
const DAMAGE = /\b(?:minimal|minor|cosmetic|small|slight|some|light|heavy|hail|body|collision|water|flood|front[- ]end|rear[- ]end|side|bumper|fender|door|paint|(?:quarter|rocker|door) panel|hood|trunk|roof) damage\b|\b(?:bumper|fender|door|hood|trunk|roof|panel|grille?) (?:is|was|has been|are|got) (?:\w+ )?(?:damaged|cracked|smashed|bent)\b|\bdamage (?:to|on) (?:the )?(?:\w+ )?(?:bumper|fender|door|hood|trunk|roof|panel|side|front|rear)\b/i;
const USE = /\b(?:was|been|former(?:ly)?|ex|previous(?:ly)?|prior|used as|retired)[- ](?:(?:an?|the|used|as|daily|company|city|state|by)[- ]){0,3}(rental|fleet|corporate|government|police|municipal|taxi|rideshare|uber|lyft|livery)\b|\b(?:used|driven|drove|registered) (?:it )?(?:for|with|on) (uber|lyft|rideshare)\b|\btypes? of owners?:? (rental|corporate|government)\b|\brental (?:use|history)\b/i;
const NUMBER: Record<string, number> = { three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8 };
const num = (t: string) => NUMBER[t.toLowerCase()] ?? parseInt(t, 10);
const OWNERS = /\b(\d{1,2}|three|four|five|six|seven|eight|nine|ten) (previous |prior |past )?owners?\b(?! (?:choice|manual|club|review|rating|satisfaction))|\bowners?\s?[:=]\s?(\d{1,2})\b|\b(\d(?:rd|th)|fourth|fifth|sixth|seventh|eighth) owner\b/i;
const LIEN = /\b(?:has|have|is|still|there'?s|open|active|existing|current|with) (?:still )?(?:an? )?(?:\w+ )?(?:lien|loan)\b|\b(?:lien|loan) on (?:the |its |this )?(?:title|car|vehicle|it)\b|\bstill ow(?:e|ing)\b|\b(?:bank|lender|credit union) (?:still )?(?:holds|has) (?:the )?title\b/i;
const PAID = /\b(?:paid(?: off)?|released|satisfied|cleared|removed|lien[- ]free)\b/i;
/** A dent the ad itself names is cosmetic damage the seller admits, which his rules leave out like any other. */
const DENT = /\b(?:(?:minor|small|tiny|slight|big|large|few|some) )?dent(?:s|ed)?\b(?![- ]?(?:repair|removal|protection|free))/i;

/**
 * Facebook's "Pending" badge, right before the listing's own title ("Pending / · 2014 Toyota camry hybrid"): the seller has
 * marked it as being sold to someone. It can fall through, so the car isn't gone, but it can't be a pick either (the deep
 * check of Dec 30 went to one and never said it). Only the badge: "sale pending" in a list of other cars isn't this car's.
 */
const PENDING = /(?:^|\n)[^\S\n]*(?:sale )?pending[^\S\n]*\n?[^\S\n]*[·•][^\S\n]*(?:19|20)\d\d\b/i;
export const markedPending = (text: string | null | undefined): boolean => PENDING.test((text ?? "").replace(/\r/g, ""));
export const PENDING_TEXT = 'The seller has marked it "Pending": someone else may be buying it';

/** This many had it before today's owner, at most, as his rule has it. */
const MOST_BEFORE = 3;

export function adWords(text: string | null | undefined): AdWords {
  const out: AdWords = { damage: null, use: null, owners: null, lien: null };
  for (const s of (text ?? "").replace(/[‘’]/g, "'").split(/(?<=[.!?])\s+|[\n;|•]+/)) {
    let denied = false;
    for (const clause of s.split(/,| but | however | and (?=(?:minimal|minor|some|slight|light|small)\b)/i)) {
      const at = (re: RegExp) => {
        const m = re.exec(clause);
        if (!m || ELSEWHERE.test(clause)) return null;
        // "No accidents, dents or damage" denies the whole list; "no accidents, has minor damage to the bumper" doesn't,
        // nor does "no major accidents and minimal body damage" (a real ad, Dec 24).
        const list = denied && !/^\s*(?:minimal|minor|some|slight|light|small)\b/i.test(clause) && clause.trim().split(/\s+/).length <= 4 && !/\b(?:has|have|is|was|with)\b/i.test(clause);
        return NO.test(clause.slice(0, m.index)) || list ? null : m;
      };
      out.damage ??= (at(DAMAGE) ?? at(DENT))?.[0].toLowerCase() ?? null;
      out.use ??= at(USE)?.[0].toLowerCase() ?? null;
      const o = at(OWNERS);
      if (o) {
        // A plain count may include today's owner, and the fifth owner has four before.
        const before = o[4] ? num(o[4]) - 1 : num(o[1] ?? o[3]) - (o[2] ? 0 : 1);
        if (before > MOST_BEFORE) out.owners ??= o[0].toLowerCase();
      }
      if (!PAID.test(s)) out.lien ??= at(LIEN)?.[0].toLowerCase() ?? null;
      denied ||= NO.test(clause);
    }
  }
  return out;
}
