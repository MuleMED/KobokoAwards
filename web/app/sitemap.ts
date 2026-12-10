import { apiFetch } from "@/lib/api";
import type { MetadataRoute } from "next";

const siteURL = process.env.NEXT_PUBLIC_SITE_URL ?? process.env.NEXT_PUBLIC_PUBLIC_SITE_URL ?? "http://localhost:3000";

type PublicItem = { id: string; status?: string; slug?: string };
type PublicList = { items?: PublicItem[] };

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const pages: MetadataRoute.Sitemap = [
    { url: siteURL, changeFrequency: "weekly", priority: 1 },
    { url: `${siteURL}/about`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${siteURL}/awards`, changeFrequency: "weekly", priority: 0.8 },
    { url: `${siteURL}/categories`, changeFrequency: "weekly", priority: 0.8 },
    { url: `${siteURL}/nominees`, changeFrequency: "weekly", priority: 0.8 },
    { url: `${siteURL}/vote`, changeFrequency: "daily", priority: 0.9 },
    { url: `${siteURL}/stories`, changeFrequency: "weekly", priority: 0.6 },
    { url: `${siteURL}/gallery`, changeFrequency: "weekly", priority: 0.5 },
    { url: `${siteURL}/events`, changeFrequency: "weekly", priority: 0.6 },
    { url: `${siteURL}/sponsors`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${siteURL}/rules`, changeFrequency: "monthly", priority: 0.4 },
    { url: `${siteURL}/cookies`, changeFrequency: "yearly", priority: 0.2 },
    { url: `${siteURL}/contact`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${siteURL}/terms`, changeFrequency: "yearly", priority: 0.3 },
    { url: `${siteURL}/privacy`, changeFrequency: "yearly", priority: 0.3 },
  ];

  try {
    const editionsResponse = await apiFetch(`/public/editions?limit=100&offset=0`, { next: { revalidate: 3600 } });
    if (!editionsResponse.ok) return pages;
    const editions = (await editionsResponse.json() as PublicList).items ?? [];
    for (const edition of editions) {
      const editionID = encodeURIComponent(edition.id);
      pages.push({ url: `${siteURL}/awards?edition=${editionID}`, changeFrequency: "weekly", priority: 0.7 });
      pages.push({ url: `${siteURL}/nominees?edition=${editionID}`, changeFrequency: "weekly", priority: 0.7 });
      const [nomineesResponse, storiesResponse] = await Promise.all([
        apiFetch(`/public/editions/${editionID}/nominees?limit=100&offset=0`, { next: { revalidate: 3600 } }),
        apiFetch(`/public/editions/${editionID}/journal?limit=100&offset=0`, { next: { revalidate: 3600 } }),
      ]);
      if (nomineesResponse.ok) {
        const nominees = (await nomineesResponse.json() as PublicList).items ?? [];
        for (const nominee of nominees) pages.push({ url: `${siteURL}/nominees/${encodeURIComponent(nominee.id)}?edition=${editionID}`, changeFrequency: "weekly", priority: 0.5 });
      }
      if (storiesResponse.ok) {
        const stories = (await storiesResponse.json() as PublicList).items ?? [];
        for (const story of stories) if (story.slug) pages.push({ url: `${siteURL}/stories/${encodeURIComponent(story.slug)}`, changeFrequency: "monthly", priority: 0.5 });
      }
    }
  } catch {
    // Keep the static sitemap available when the API is temporarily down.
  }
  return pages;
}
