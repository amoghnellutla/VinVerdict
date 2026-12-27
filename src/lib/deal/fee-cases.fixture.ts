/**
 * Fee wordings, each labelled by hand from its words alone before the reader was run on it (2026-12-26). All invented:
 * no dealer's page is copied. `fee`: what a cash buyer in no special group pays the dealer on top of the price
 * ("included": it's in the price; "unknown": the page doesn't settle it, so nothing may be added or ruled out).
 * `extras`: required add-ons on top, apart from that fee.
 */
export type FeeKind = "none" | "zero" | "included" | "excluded" | "amount" | "by-state" | "range" | "financing" | "conflict";
export type FeeCase = { id: string; about: string; text: string; state?: string | null; fee: number | "included" | "unknown"; extras?: number[]; kind: FeeKind };
/** The car's own part of the page: it asks $12,500. */
export const OWN = "2017 Honda Accord Hybrid EX-L\nInternet price $12,500\n88,210 miles\nOne owner, cold A/C, two keys, new front tires and a fresh oil change. Call us today to schedule a test drive with our team.\n";
export const FEE_CASES: FeeCase[] = [
  { id: "absent", about: "no fee words", text: "We are open Monday to Saturday.", fee: "unknown", kind: "none" },
  { id: "zero-amount", about: "advertised zero", text: "We charge a $0 doc fee on every car we sell.", fee: 0, kind: "zero" },
  { id: "zero-words", about: "advertised zero", text: "No dealer fees, ever. You pay the price shown plus tax and tags.", fee: 0, kind: "zero" },
  { id: "included-amount", about: "already included", text: "Our price includes the $389 documentation fee.", fee: "included", kind: "included" },
  { id: "included-all", about: "already included", text: "All dealer fees are already included in the price shown.", fee: "included", kind: "included" },
  { id: "included-label-amount", about: "already included, amount after the label", text: "Dealer fee of $389 is included in the advertised price.", fee: "included", kind: "included" },
  { id: "excluded-no-amount", about: "excluded, amount missing", text: "Price excludes tax, title, registration and dealer documentation fee.", fee: "unknown", kind: "excluded" },
  { id: "two-states-md-first", about: "two states, the other one first", text: "Processing fee in Maryland is $500 and in Virginia is $999.", state: "VA", fee: 999, kind: "by-state" },
  { id: "two-states-amount-first", about: "two states, amount first", text: "Processing fee: $500 in Maryland, $999 in Virginia.", state: "VA", fee: 999, kind: "by-state" },
  { id: "two-states-codes", about: "two states by code", text: "A dealer processing charge of $799 (VA) or $500 (MD) is not included.", state: "VA", fee: 799, kind: "by-state" },
  { id: "two-states-unknown-lot", about: "two states, selling place unknown", text: "Processing fee: $500 in Maryland, $999 in Virginia.", state: null, fee: "unknown", kind: "by-state" },
  { id: "two-states-elsewhere", about: "two states, the car is in a third", text: "The processing fee in Virginia is $999 and in Maryland is $500.", state: "PA", fee: "unknown", kind: "by-state" },
  { id: "required-extra", about: "required extras", text: "Every vehicle has a mandatory $899 protection package that is not in the advertised price. A $299 documentation fee also applies.", fee: 299, extras: [899], kind: "amount" },
  { id: "florida-style", about: "two required dealer charges in one sentence", text: "Price excludes a $799 predelivery service charge and a $199 electronic filing fee, which represent costs and profit to the dealer.", fee: 799, extras: [199], kind: "amount" },
  { id: "financing-only", about: "financing only", text: "Buyers who finance through us pay a $499 processing fee. Cash buyers do not.", fee: "unknown", kind: "financing" },
  { id: "financing-only-if", about: "financing only", text: "A $150 dealer processing fee applies only if you finance with us.", fee: "unknown", kind: "financing" },
  { id: "range", about: "a range", text: "Documentation fees range from $199 to $599 depending on the vehicle.", fee: "unknown", kind: "range" },
  { id: "range-dash", about: "a range", text: "Doc fee: $199 - $599.", fee: "unknown", kind: "range" },
  { id: "up-to", about: "an upper limit", text: "A doc fee of up to $499 may apply.", fee: "unknown", kind: "range" },
  { id: "optional", about: "optional product", text: "Optional $699 dealer protection package available at signing.", fee: "unknown", kind: "none" },
  { id: "government", about: "government charges", text: "The state charges a title processing fee of $85 and a registration fee of $46.", fee: "unknown", kind: "none" },
  { id: "repeated", about: "the same fee twice", text: "Dealer documentation fee of $599 is not included.\nDisclaimer: a $599 dealer documentation fee will be added to the sale price of every vehicle.", fee: 599, kind: "amount" },
  { id: "conflict-included", about: "included and added", text: "Price includes all dealer fees.\nA $699 dealer fee is added at signing.", fee: "unknown", kind: "conflict" },
  { id: "conflict-amounts", about: "two amounts", text: "Doc fee $299.\nPrices do not include the documentation fee of $499.", fee: "unknown", kind: "conflict" },
  { id: "conflict-zero", about: "zero and an amount", text: "No dealer fees!\nAll sales are subject to a $395 documentation fee.", fee: "unknown", kind: "conflict" },
  { id: "delivery", about: "another service's charge", text: "Online orders have a $250 processing fee for home delivery.", fee: "unknown", kind: "none" },
  { id: "next-line", about: "label and amount on two lines", text: "Documentation Fee\n$389\nTax and registration are extra.", fee: 389, kind: "amount" },
  { id: "thousands", about: "over $1,000", text: "A dealer fee of $1,295 is added to all sales.", fee: 1295, kind: "amount" },
  { id: "not-in-price", about: "excluded with its amount", text: "Price does not include the $450 processing fee.", fee: 450, kind: "amount" },
  { id: "plus", about: "excluded with its amount", text: "Price plus $489 dealer fee, tax and tag.", fee: 489, kind: "amount" },
  { id: "waived-some", about: "waived for some buyers", text: "Our $399 doc fee is waived for active military.", fee: 399, kind: "amount" },
  { id: "similar-car", about: "another car's fee", text: "Similar vehicles\n2016 Honda Accord EX\n$11,200\n102,000 miles\nDealer fee $299", fee: "unknown", kind: "none" },
  { id: "similar-car-included", about: "another car's price includes fees", text: "Similar vehicles\n2016 Honda Accord EX\n$11,200\n102,000 miles\nPrice includes dealer fees", fee: "unknown", kind: "none" },
  { id: "footer-after-similar", about: "a dealer-wide term under the other cars", text: "Similar vehicles\n2016 Honda Accord EX\n$11,200\n102,000 miles\nAll advertised prices exclude a $599 dealer documentation fee.", fee: 599, kind: "amount" },
];

/** A second batch, labelled after the reader was rewritten for the first and before it was run on these: the held-out score. `h-sentence-then` was first labelled "unknown"; its words do say $375. */
export const HELD_OUT: FeeCase[] = [
  { id: "h-admin", about: "another name for it", text: "An administrative fee of $349 is charged on every sale.", fee: 349, kind: "amount" },
  { id: "h-asterisk", about: "a footnote", text: "*Price plus tax, title, license and $225.50 dealer documentary fee.", fee: 225.5, kind: "amount" },
  { id: "h-handling", about: "service and handling", text: "Vehicle price does not include our $129 dealer service and handling fee.", fee: 129, kind: "amount" },
  { id: "h-included-negated", about: "says it isn't included", text: "Dealer fee is not included in the advertised price.", fee: "unknown", kind: "excluded" },
  { id: "h-zero-capped", about: "zero for some buyers only", text: "No dealer fees for military members.", fee: "unknown", kind: "none" },
  { id: "h-hidden", about: "a slogan, not a fee", text: "No hidden fees and no surprises at our store.", fee: "unknown", kind: "none" },
  { id: "h-residents", about: "by where the buyer lives", text: "Processing fee is $300 for Maryland residents and $799 for Virginia residents.", state: "VA", fee: "unknown", kind: "conflict" },
  { id: "h-store", about: "two stores by state", text: "Processing charge: Virginia stores: $899, Maryland stores: $500.", state: "MD", fee: 500, kind: "by-state" },
  { id: "h-finance-list", about: "finance charges in a list of extras", text: "Prices exclude government fees, finance charges and a $459 document processing fee.", fee: 459, kind: "amount" },
  { id: "h-loan-line", about: "a loan example", text: "Example loan: $2,000 down, $499 documentation fee, 72 months at 7.9% financed.", fee: "unknown", kind: "financing" },
  { id: "h-or-more", about: "open ended", text: "Doc fees start from $199.", fee: "unknown", kind: "range" },
  { id: "h-title-doc", about: "a state's document charge", text: "Title document fee $54 is paid to the county.", fee: "unknown", kind: "none" },
  { id: "h-etch", about: "a required extra alone", text: "A mandatory $299 VIN etching package is added to the sale price.", fee: "unknown", extras: [299], kind: "none" },
  { id: "h-options", about: "optional extras in a list", text: "Available for purchase: nitrogen tires $99, paint protection $599.", fee: "unknown", kind: "none" },
  { id: "h-two-same", about: "one fee, two names", text: "Doc fee: $399.\nAll prices exclude the $399 dealer documentation fee.", fee: 399, kind: "amount" },
  { id: "h-sentence-then", about: "amount in the next sentence", text: "We charge a documentation fee. It is $375 on every vehicle.", fee: 375, kind: "amount" },
];
