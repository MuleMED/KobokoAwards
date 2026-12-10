import type { Metadata } from "next";
import { Suspense } from "react";
import { VotingPageContent } from "@/components/voting-content";
import { StatePanel } from "@/components/public-shell";
import "../vote.css";

export const metadata: Metadata = {
  title: "Vote",
  description: "Vote for an active nominee in the Koboko Entertainment Awards.",
};

export default async function VotePageBySlug({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return <div className="public-site kv-page">
    <Suspense fallback={<main className="kv-board"><StatePanel>Loading voting information…</StatePanel></main>}><VotingPageContent slug={decodeURIComponent(slug)} /></Suspense>
  </div>;
}
