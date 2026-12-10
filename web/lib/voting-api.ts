import { apiFetch, apiURL, USE_MOCK_API } from "@/lib/api";

export type VotingStatus = {
  available: boolean;
  google_sign_in_available?: boolean;
  edition_id?: string;
  name?: string;
  year?: number;
  description?: string | null;
  logo_url?: string | null;
  state: "unavailable" | "scheduled" | "open" | "paused" | "closed";
  timezone: "Africa/Kampala";
  server_time_utc?: string;
  voting_opens_at_utc?: string | null;
  voting_closes_at_utc?: string | null;
  voting_opens_at_eat?: string | null;
  voting_closes_at_eat?: string | null;
  show_public_results?: boolean;
  show_vote_page_when_closed?: boolean;
  cover_url?: string | null;
  theme?: VoteTheme;
  /** The live awards ceremony, counted down to on the homepage. */
  event?: { title?: string | null; at_utc?: string | null; venue?: string | null; watch_url?: string | null };
};
export type VoteTheme = { text_color: string; bg_color: string; template: "cards" | "progress" | "grid"; background: "none" | "gradient" | "ocean" | "wave" | "stripes" | "sunset" | "purple" | "rainbow" };
/** One public vote page; an organisation can run several (each at /vote/{slug}). */
export type VotePage = { slug: string; name: string; year: number; state: VotingStatus["state"]; description?: string | null; logo_url?: string | null };
export type VotingCategory = { id: string; name: string; description?: string | null; display_order: number; nominee_kind?: "artist" | "song" | "album" };
export type VotingNominee = {
  id: string;
  category_id: string;
  name: string;
  work_title?: string | null;
  bio?: string | null;
  links?: Partial<Record<string, string>> | null;
  images: { url: string; alt_text?: string | null }[];
};

/** "Song title — Artist" for song and album nominees, the artist's name otherwise. */
export function nomineeLabel(nominee: { name: string; work_title?: string | null }): string {
  return nominee.work_title ? `${nominee.work_title} — ${nominee.name}` : nominee.name;
}
export type VoteTally = {
  edition_id: string;
  frozen: boolean;
  frozen_at?: string;
  results_published: false;
  items: { category_id: string; category: string; nominee_id: string; nominee: string; votes: number; percentage: number }[];
};
export type Eligibility = {
  can_vote: boolean; reason: string; category_id?: string; last_vote_at_utc?: string | null; next_eligible_at_utc: string | null;
  seconds_remaining?: number; server_time_utc?: string; timezone: string;
  /** When the cooldown ends on this device's clock: now + the server's seconds_remaining, so a wrong phone clock does not matter. */
  deadline_ms?: number;
};
export type VoteConfirmation = { vote_id: string; cast_at_utc: string; confirmation_url: string };

export class VotingAPIError extends Error {
  constructor(readonly status: number) { super(`Request failed (${status})`); }
}
async function json<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await apiFetch(path, init);
  if (!response.ok) throw new VotingAPIError(response.status);
  return response.json() as Promise<T>;
}

// With no slug the backend answers for its default vote page (the one open now, else the newest).
const pageQuery = (slug?: string) => (slug ? `?vote_page=${encodeURIComponent(slug)}` : "");

export const votingAPI = {
  pages: () => json<{ items: VotePage[] }>("/public/vote-pages", { cache: "no-store" }).then((x) => x.items),
  status: (slug?: string) => json<VotingStatus>(`/public/voting/status${pageQuery(slug)}`, { cache: "no-store" }),
  categories: (slug?: string) => json<{ items: VotingCategory[] }>(`/public/voting/categories${pageQuery(slug)}`, { cache: "no-store" }).then((x) => x.items),
  nominees: (category: string) => json<{ items: VotingNominee[] }>(`/public/voting/nominees?category_id=${encodeURIComponent(category)}`, { cache: "no-store" }).then((x) => x.items),
  tallies: (edition: string) => json<VoteTally>(`/editions/${encodeURIComponent(edition)}/public/tallies`, { cache: "no-store" }),
  me: () => json<{ id: string; email: string; name?: string | null; picture_url?: string | null }>("/auth/voter/me", { credentials: "include", cache: "no-store" }),
  eligibility: (category: string) => json<Eligibility>(`/voter/voting/eligibility?category_id=${encodeURIComponent(category)}`, { credentials: "include", cache: "no-store" })
    .then((e) => ({ ...e, deadline_ms: e.seconds_remaining && e.seconds_remaining > 0 ? Date.now() + e.seconds_remaining * 1000 : e.next_eligible_at_utc ? Date.parse(e.next_eligible_at_utc) : undefined })),
  async cast(category: string, nominee: string, idempotencyKey: string) {
    const csrf = await json<{ csrf_token: string }>("/auth/voter/csrf", { credentials: "include", cache: "no-store" });
    return json<VoteConfirmation>("/voter/voting/votes", {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": csrf.csrf_token, "Idempotency-Key": idempotencyKey },
      body: JSON.stringify({ category_id: category, nominee_id: nominee }),
    });
  },
  async logout() {
    const csrf = await json<{ csrf_token: string }>("/auth/voter/csrf", { credentials: "include", cache: "no-store" });
    return json<{ status: string }>("/auth/voter/logout", { method: "POST", credentials: "include", cache: "no-store", headers: { "X-CSRF-Token": csrf.csrf_token } });
  },
  /** Live tally stream (SSE); null in mock mode, where polling is used instead. */
  tallyStreamURL: (edition: string): string | null => (USE_MOCK_API ? null : apiURL(`/editions/${encodeURIComponent(edition)}/public/tallies/stream`)),
  /** Where "Continue with Google" goes; the backend sends the voter back to `returnPath` afterwards. */
  googleStartURL: (returnPath = "/vote") => (USE_MOCK_API ? `${returnPath}?mock_sign_in=1` : apiURL(`/auth/voter/google/start?return=${encodeURIComponent(returnPath)}`)),
  confirmation: (id: string) => json<VoteConfirmation & { category: string; nominee: string; category_id: string; nominee_id: string }>(`/voter/voting/confirmation/${encodeURIComponent(id)}`, { credentials: "include", cache: "no-store" }),
};

export function eatDate(utc: string | null | undefined): string {
  if (!utc) return "Not scheduled";
  return `${new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Africa/Kampala" }).format(new Date(utc))} EAT`;
}
