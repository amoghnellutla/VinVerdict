/**
 * "Priced like a rebuilt or salvage car": the one rule every part of VinVerdict uses before it calls a car a deal or
 * suggests it. Rebuilt, salvage and total-loss cars sell well under clean ones, and their listings rarely say so (a
 * dealer's page can say "one owner car" about an NICB total loss), so a car far under a typical price with no clean
 * title on record is treated as a title question first, never as a bargain. Pure.
 *
 * The line (15% under a typical price) was checked against real cases (Amogh, 2026-12-06): three 2021-22 Accord
 * Hybrids at 18.7%, 21.5% and 29% under were all branded; the next car down was 14.7%. It is a screen, not a
 * finding: a car under it can still be branded, and one over it can be clean. Only a history record settles it.
 */

export const TITLE_RISK_SHARE = 0.15;

/** How far under a typical price a cost is, as a share of it (0 when it isn't under, or there's no typical price). */
export const shareUnder = (cost: number, typical: number | null | undefined) => (typical && typical > 0 && cost < typical ? (typical - cost) / typical : 0);

/** Far enough under typical to be priced like a branded car, with no clean title on record. */
export const pricedLikeBranded = (cost: number, typical: number | null | undefined, cleanOnRecord: boolean) => !cleanOnRecord && shareUnder(cost, typical) >= TITLE_RISK_SHARE;
