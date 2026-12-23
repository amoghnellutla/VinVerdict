/** No imports: the Collect bookmark, the PC collector and Lens (the Chrome extension) all find listing links with it. */

// A listing's own page on each site (a card links to it). Craigslist moved to "/view/d/<slug>/<id>" in 2026.
// Autolist's cards link to its search page with the car's VIN in the fragment ("/listings#...&vin=<VIN>"); the
// reader keeps each as "/listings/<VIN>", the car's own page there (checked Dec 23, 2026).
export const LISTING_LINK = String.raw`facebook\.com\/marketplace\/item\/\d+|craigslist\.org\/(?:view\/)?d\/|craigslist\.org\/.+\/\d{6,}\.html|cargurus\.com\/.*(?:listing|details|inventorylisting)|cars\.com\/vehicledetail\/|autotrader\.com\/cars-for-sale\/(?:vehicle|vehicledetails)|carmax\.com\/car\/|carvana\.com\/vehicle\/|truecar\.com\/used-cars-for-sale\/listing\/|edmunds\.com\/.+\/vin\/|offerup\.com\/item\/|ebay\.com\/itm\/\d+|autolist\.com\/listings(?:\/[A-HJ-NPR-Z0-9]{17}\b|#.*\bvin=[A-HJ-NPR-Z0-9]{17}\b)`;
