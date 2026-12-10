import type { Metadata } from "next";
import { Suspense } from "react";
import { VotePagesOrBallot } from "@/components/voting-content";
import { StatePanel } from "@/components/public-shell";
import "./vote.css";

export const metadata: Metadata = {
  title: "Vote",
  description: "Vote for an active nominee in the Koboko Entertainment Awards.",
};

// Standalone: the vote pages have no site navbar or footer, only their own banner and sponsors.
// With several vote pages this lists them; each one lives at /vote/{slug}.
export default function VotePage() {
  return <div className="public-site kv-page">
    <Suspense fallback={<main className="kv-board"><StatePanel>Loading voting information…</StatePanel></main>}><VotePagesOrBallot /></Suspense>
  </div>;
}
