import type { Metadata } from "next";
import { PageHeader } from "@/components/PageHeader";
import { CollectReceiver } from "./CollectReceiver";

export const metadata: Metadata = { title: "Collected listings" };

export default function CollectPage() {
  return (
    <>
      <PageHeader
        title="Collected listings"
        description="Cars you collected from a search results page with the Collect bookmark. They're kept on this device and compared in the Deal finder of any car you check."
      />
      <CollectReceiver />
    </>
  );
}
