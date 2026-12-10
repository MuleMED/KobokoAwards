import type { Metadata } from "next";
import { ContactPromo } from "@/components/website-profile";
import { Suspense } from "react";
import { AwardsExplorer } from "@/components/public-content";
import { PublicShell, StatePanel } from "@/components/public-shell";

export const metadata: Metadata = {
  title: "Awards",
  description: "Explore published categories and nominees by awards edition.",
};

export default function AwardsPage() {
  return <PublicShell active="/awards">
    <main className="awards-page">
      <Suspense fallback={<StatePanel>Loading public editions…</StatePanel>}><AwardsExplorer /></Suspense>
      <ContactPromo className="compact-promo" />
    </main>
  </PublicShell>;
}
