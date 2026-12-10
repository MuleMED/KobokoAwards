import type { Metadata } from "next";
import { Suspense } from "react";
import { StoryArticle } from "@/components/stories";
import { PublicShell, StatePanel } from "@/components/public-shell";

export const metadata: Metadata = {
  title: "Story",
  description: "Read a story published by the Koboko Entertainment Awards.",
};

export default function StoryPage() {
  return <PublicShell active="/stories">
    <main className="story-main">
      <Suspense fallback={<StatePanel>Loading story…</StatePanel>}><StoryArticle /></Suspense>
    </main>
  </PublicShell>;
}
