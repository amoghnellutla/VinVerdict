import type { MetadataRoute } from "next";

/**
 * Lets phones install VinVerdict ("Add to Home screen"; on an iPhone that's
 * also what lets it send notifications) and, on Android, puts it in the Share
 * menu: share a listing's text or link and it opens /share, which hands it to
 * the checker.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "VinVerdict",
    short_name: "VinVerdict",
    description: "A free second opinion on a used-car listing: scam warning signs, fair price, recalls and what to check next.",
    id: "/",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#000000",
    theme_color: "#000000",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
    // Long-press the installed app's icon (Android, Windows): straight to the alerts or Auto search.
    shortcuts: [
      { name: "Alerts", short_name: "Alerts", url: "/alerts" },
      { name: "Auto search", short_name: "Auto search", url: "/searches" },
    ],
    share_target: {
      action: "/share",
      method: "GET",
      params: { title: "title", text: "text", url: "url" },
    },
  };
}
