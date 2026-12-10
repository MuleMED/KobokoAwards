import type { Metadata } from "next";
import { Suspense } from "react";
import { NomineeDirectory } from "@/components/public-directories";
import { PublicShell, StatePanel } from "@/components/public-shell";

export const metadata: Metadata = { title: "Nominees", description: "Browse published nominees by awards category." };
export default function NomineesPage() { return <PublicShell><Suspense fallback={<main className="directory-page"><StatePanel>Loading nominees…</StatePanel></main>}><NomineeDirectory /></Suspense></PublicShell>; }
