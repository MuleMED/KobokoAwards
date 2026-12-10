import type { Metadata } from "next";
import { StoriesIndex } from "@/components/stories";
import { PublicShell } from "@/components/public-shell";

export const metadata: Metadata = {
  title: "Stories",
  description: "Stories and updates published by the Koboko Entertainment Awards.",
};

export default function StoriesPage() {
  return <PublicShell active="/stories">
    <main className="stories-page" aria-labelledby="stories-title">
      <StoriesIndex />
    </main>
  </PublicShell>;
}
