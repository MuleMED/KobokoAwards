import type { Metadata } from "next";
import { SponsorDirectory } from "@/components/public-directories";
import { PublicShell } from "@/components/public-shell";

export const metadata: Metadata = { title: "Sponsors & partners", description: "Meet the published sponsors and partners supporting KEA." };
export default function SponsorsPage() { return <PublicShell><SponsorDirectory /></PublicShell>; }
