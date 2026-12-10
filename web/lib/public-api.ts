import { apiFetch } from "@/lib/api";

export type PublicEdition = {
  id: string;
  name: string;
  year: number;
  edition_number: number;
  status: "active" | "archived";
};

export type PublicCategory = {
  id: string;
  name: string;
  description?: string | null;
  display_order: number;
  image_url?: string | null;
  nominee_kind?: "artist" | "song" | "album";
};

export type PublicNominee = {
  id: string;
  category_id: string;
  name: string;
  work_title?: string | null;
  bio?: string | null;
  links?: Partial<Record<string, string>> | null;
  images: { url: string; alt_text?: string | null; display_order: number }[];
};

export type PublicSponsor = {
  id: string;
  name: string;
  logo_url?: string | null;
  description?: string | null;
  website_url?: string | null;
  level?: string | null;
  display_order: number;
};

export type PublicArticle = {
  slug: string;
  title: string;
  excerpt?: string | null;
  category?: string | null;
  byline?: string | null;
  body?: unknown;
  cover_image_url?: string | null;
  published_at?: string | null;
};

export type PublicFAQ = {
  question: string;
  answer: unknown;
  display_order: number;
};
export type PublicSiteContent = { edition_id?: string | null; content_key: string; title?: string | null; body: unknown };
export type PublicWinner = { category_id: string; category: string; nominee_id: string; nominee: string; confirmed_at_utc: string };

type PublicPage<T> = { items: T[]; total: number; limit: number; offset: number };

const PAGE_SIZE = 100;

export type MembershipRequestInput = {
  name: string;
  email: string;
  phone?: string;
  category?: string;
  bio?: string;
  social_links?: string[];
};

async function getJSON<T>(path: string): Promise<T> {
  const response = await apiFetch(path, {
    headers: { Accept: "application/json" },
    credentials: "omit",
  });
  if (!response.ok) {
    throw new Error(`Public content request failed (${response.status}).`);
  }
  return response.json() as Promise<T>;
}

async function getList<T>(path: string): Promise<T[]> {
  const first = await getJSON<PublicPage<T>>(`${path}${path.includes("?") ? "&" : "?"}limit=${PAGE_SIZE}&offset=0`);
  if (first.total <= first.items.length) return first.items;

  const items = [...first.items];
  for (let offset = items.length; offset < first.total; offset += PAGE_SIZE) {
    const page = await getJSON<PublicPage<T>>(`${path}${path.includes("?") ? "&" : "?"}limit=${PAGE_SIZE}&offset=${offset}`);
    items.push(...page.items);
  }
  return items;
}

export const publicAPI = {
  editions: () => getList<PublicEdition>("/public/editions"),
  categories: (edition: string) => getList<PublicCategory>(`/public/editions/${encodeURIComponent(edition)}/categories`),
  nominees: (edition: string) => getList<PublicNominee>(`/public/editions/${encodeURIComponent(edition)}/nominees`),
  /** Every visible sponsor, on a vote page or not. */
  allSponsors: () => getList<PublicSponsor>(`/public/sponsors`),
  sponsors: (edition: string) => getList<PublicSponsor>(`/public/editions/${encodeURIComponent(edition)}/sponsors`),
  articles: (edition: string) => getList<PublicArticle>(`/public/editions/${encodeURIComponent(edition)}/journal`),
  faqs: (edition: string) => getList<PublicFAQ>(`/public/editions/${encodeURIComponent(edition)}/faqs`),
  content: (edition: string) => getList<PublicSiteContent>(`/public/editions/${encodeURIComponent(edition)}/content`),
  globalContent: () => getList<PublicSiteContent>("/public/content"),
  winners: (edition: string) => getJSON<{published:boolean;published_at_utc?:string;items:PublicWinner[]}>(`/public/editions/${encodeURIComponent(edition)}/winners`),
  submitMembershipRequest: async (input: MembershipRequestInput) => {
    const csrfResponse = await apiFetch("/auth/public/csrf", { credentials: "include", cache: "no-store" });
    if (!csrfResponse.ok) throw new Error("We could not prepare your request. Please try again.");
    const { csrf_token: csrfToken } = await csrfResponse.json() as { csrf_token: string };
    const response = await apiFetch("/membership-requests", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
      credentials: "include",
      body: JSON.stringify(input),
    });
    if (response.status === 429) throw new Error("Too many requests were sent from this connection. Please wait and try again later.");
    if (!response.ok) throw new Error("We could not submit your request. Check your details and try again.");
    return response.json() as Promise<{ status: "received"; message: string }>;
  },
};

export function getPlainText(value: unknown): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(getPlainText).filter(Boolean).join(" ");
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["text", "copy", "content", "body", "answer"]) {
      if (key in record) return getPlainText(record[key]);
    }
  }
  return "";
}
