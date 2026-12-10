import type { Metadata } from "next";
import { Suspense } from "react";
import { NomineeProfile } from "@/components/nominee-profile";
import { PublicShell, StatePanel } from "@/components/public-shell";

export const metadata: Metadata = { title: "Nominee", description: "Read a published Koboko Entertainment Awards nominee profile." };

export default function NomineePage() {
  return <PublicShell active="/awards"><Suspense fallback={<StatePanel>Loading nominee profile…</StatePanel>}><NomineeProfile /></Suspense></PublicShell>;
}
