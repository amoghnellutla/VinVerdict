/**
 * Where a listing page stops being about its own car. Dealer pages go on to other cars ("Similar vehicles", "You may also
 * like"), each with its own price, VIN, badges and fee words, and often print the dealer's own terms below those again.
 * Only `main` speaks for the car; `rest` can only give terms the dealer says of every car. Pure.
 */
// Autolist: "0% less than similar listings" is about this car; "OTHER GREAT MATCHES" starts the others (Dec 27).
export const OTHER_CARS =
  /\b(?<!\bthan )(?:similar (?:vehicles?|cars?|listings?|inventory|items)|recommended (?:vehicles|cars|listings|for you)|you (?:may|might) (?:also )?like|other (?:vehicles|cars|listings) (?:you|from|like|at)|other vehicles|more (?:vehicles|cars|inventory|listings) (?:like|from|at)|more like this|other great matches|related (?:listings|vehicles|cars)|(?:customers|shoppers|people) (?:also )?(?:viewed|looked at)|recently viewed|compare (?:to |with )?similar|sponsored (?:listings|vehicles|results)|featured (?:vehicles|inventory|listings))\b/gi;
const CAR_FACT = /\$\s?\d{1,3}(?:,\d{3})+|\b\d{1,3}(?:,\d{3})+\s*(?:mi\b|miles\b)|\b(?=[A-Z0-9]*\d)[A-HJ-NPR-Z0-9]{17}\b/i;

export type PageParts = { main: string; rest: string; /** The heading the other cars start at. */ heading: string | null };

export function pageParts(text: string): PageParts {
  for (const m of text.matchAll(OTHER_CARS)) {
    // A menu link above the car ("Recently viewed") isn't the end of it: a price, miles or a VIN comes first.
    // "Similar vehicles" well into the page isn't a menu's: a sold car's page can hold nothing but other cars.
    if (!CAR_FACT.test(text.slice(0, m.index)) && (m.index < 200 || (CAR_FACT.test(text.slice(m.index)) && !/^(?:similar|recommended|related|you |other great)/i.test(m[0])))) continue;
    // In a page with lines, a heading has a line of its own: "priced below similar vehicles nearby" is the seller talking.
    const from = text.lastIndexOf("\n", m.index) + 1;
    const to = text.indexOf("\n", m.index);
    const line = text.slice(from, to < 0 ? text.length : to).trim();
    const leads = text.slice(from, m.index).trim() === "" && !/[a-z][.!]$/i.test(line);
    if (text.includes("\n") && from > 0 && !leads && (line.length > 60 || /[a-z][.!]$/i.test(line))) continue;
    const at = text.includes("\n") && from > 0 && line.length <= 60 ? from : m.index;
    return { main: text.slice(0, at), rest: text.slice(at), heading: line.length <= 60 ? line : m[0] };
  }
  return { main: text, rest: "", heading: null };
}
