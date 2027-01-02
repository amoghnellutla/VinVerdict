/**
 * A car for sale in Canada or Mexico. VinVerdict is for the United States: a price in Canadian dollars beside US ones looks
 * like a bargain and isn't (run of 2027-01-02, 7 AM: a 2014 Camry Hybrid in Coquitlam, British Columbia, fit the Camry
 * search; Craigslist's wide pages and Facebook's Seattle, Detroit and Buffalo circles reach over the border). Read from a
 * place line or a Canadian postal address only, never from a town's name alone: Vancouver is in Washington too. Pure.
 */
const REGION = "BC|AB|SK|MB|ON|QC|NB|NS|PE|NL|YT|NT|NU|BCN|SON|CHH|COA|NLE|TAM";
const POSTAL = String.raw`[ABCEGHJ-NPRSTVXY]\d[A-Z] ?\d[A-Z]\d`;
/** "Coquitlam, BC" on its own line, as sites write a listing's place ("Listed 2 days ago in Surrey, BC"). */
const LINE = new RegExp(String.raw`^\s*(?:(?:Listed|Posted|Last updated)(?: .{1,40}?)? in )?\p{Lu}[\p{L} .'’-]{1,40}, (?:${REGION})(?:,? ${POSTAL})?\s*$`, "mu");
/** "Burnaby BC V5H 2A9": a province before a Canadian postal code. */
const ADDRESS = new RegExp(String.raw`\b(?:${REGION}),? ${POSTAL}\b`);
/** "333 North Road, Coquitlam B.C." */
const DOTTED = /\b[A-Z][a-z]+,? B\.C\.(?=\W|$)/;

export const abroadText = (text: string): boolean => LINE.test(text) || ADDRESS.test(text) || DOTTED.test(text);

/** A listing known to be abroad: as read from its card, or by its page's words when they name no US state. */
export const abroad = (c: { adSays?: string; state?: string | null; adText?: string }): boolean => c.adSays === "abroad" || (!c.state && !!c.adText && abroadText(c.adText));
