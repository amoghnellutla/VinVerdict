import type { Metadata } from "next";
import { PageHeader } from "@/components/PageHeader";
import { OfflineNotes } from "./OfflineNotes";

export const metadata: Metadata = { title: "No signal: your notes at the car", robots: { index: false, follow: false } };

/**
 * What opens when a page can't load with no signal (public/sw.js serves this saved copy): the at-the-car notes kept on
 * this phone. The page itself holds nothing personal; it reads the phone's own storage when it opens.
 */
export default function OfflinePage() {
  return (
    <>
      <PageHeader
        title="No signal: your notes at the car"
        description="That page couldn't load. What you noted at the car is kept on this phone and still works here; it will be in the car's result when you're back online."
      />
      <OfflineNotes />
    </>
  );
}
