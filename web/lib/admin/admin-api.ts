import { apiFetch } from "@/lib/admin/api";
import type { Admin, Category, Edition, EditionCreate, GalleryInput, GalleryItem, EditionUpdate, NominationSubmission, Nominee, NomineeInput, Page, Post, PostInput, Results, Sponsor, SponsorInput, Stats, Voter, VoterFilter, VoterPage, VotingState, SiteProfile } from "@/lib/admin/types";

export class AdminAPIError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) { super(message); }
}

let csrfToken: string | null = null;

async function csrf(): Promise<string> {
  if (csrfToken) return csrfToken;
  const response = await apiFetch("/auth/admin/csrf");
  if (!response.ok) throw new AdminAPIError(response.status, "We could not prepare the request. Please try again.");
  csrfToken = ((await response.json()) as { csrf_token: string }).csrf_token;
  return csrfToken;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body && !(init.body instanceof FormData)) headers.set("Content-Type", "application/json");
  if (method !== "GET") headers.set("X-CSRF-Token", await csrf());
  const response = await apiFetch(path, { ...init, headers });
  if (response.status === 401 && typeof window !== "undefined" && !path.startsWith("/auth/admin/")) {
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- plain module, outside React: a full reload clears cached data
    window.location.href = `/admin/login?next=${encodeURIComponent(window.location.pathname)}`;
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
    if (response.status === 403 && body?.error?.code === "csrf") csrfToken = null;
    throw new AdminAPIError(response.status, body?.error?.message ?? `Request failed (${response.status}).`, body?.error?.code);
  }
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

const PAGE_SIZE = 100;
async function list<T>(path: string): Promise<T[]> {
  const sep = path.includes("?") ? "&" : "?";
  const first = await request<Page<T>>(`${path}${sep}limit=${PAGE_SIZE}&offset=0`);
  const items = [...first.items];
  while (items.length < first.total) {
    const page = await request<Page<T>>(`${path}${sep}limit=${PAGE_SIZE}&offset=${items.length}`);
    if (!page.items.length) break;
    items.push(...page.items);
  }
  return items;
}

const json = (body: unknown) => JSON.stringify(body);
const e = encodeURIComponent;

export const adminAPI = {
  // Website links
  siteProfile: () => request<SiteProfile>("/admin/site-profile"),
  updateSiteProfile: (input: Partial<SiteProfile>) => request<SiteProfile>("/admin/site-profile", { method: "PATCH", body: json(input) }),

  // Session
  me: () => request<Admin>("/auth/admin/me"),
  login: (email: string, password: string) => request<Admin>("/auth/admin/login", { method: "POST", body: json({ email, password }) }),
  logout: async () => { await request<void>("/auth/admin/logout", { method: "POST" }); csrfToken = null; },
  /** Sets a password from an emailed reset or invite link. */
  confirmPasswordReset: (token: string, new_password: string) => request<{ status: string }>("/auth/admin/password-reset/confirm", { method: "POST", body: json({ token, new_password }) }),
  requestPasswordReset: (email: string) => request<{ status: string }>("/auth/admin/password-reset", { method: "POST", body: json({ email }) }),

  // Own account
  updateAccount: (input: Partial<Pick<Admin, "name" | "username" | "email" | "phone" | "avatar_url">>) => request<Admin>("/admin/account", { method: "PATCH", body: json(input) }),
  changePassword: (current_password: string, new_password: string) => request<void>("/admin/account/password", { method: "POST", body: json({ current_password, new_password }) }),

  // Uploads: returns a URL the other endpoints accept as image_url / logo_url.
  upload: (file: File) => { const form = new FormData(); form.append("file", file); return request<{ url: string; thumbnail_url?: string; status?: string }>("/admin/uploads", { method: "POST", body: form }); },

  // Editions (vote pages)
  editions: () => list<Edition>("/admin/editions"),
  createEdition: (input: EditionCreate) => request<Edition>("/admin/editions", { method: "POST", body: json(input) }),
  updateEdition: (id: string, input: EditionUpdate) => request<Edition>(`/admin/editions/${e(id)}`, { method: "PATCH", body: json(input) }),
  setVotingState: (id: string, state: VotingState) => request<Edition>(`/admin/editions/${e(id)}/voting`, { method: "POST", body: json({ state }) }),
  publishEdition: (id: string) => request<Edition>(`/admin/editions/${e(id)}/publish`, { method: "POST" }),
  /** Danger zone: every destructive action re-checks the admin's password. */
  /** everything: also delete this vote page's sponsors. Otherwise they are kept, unlinked. */
  deleteEdition: (id: string, password: string, everything = false) => request<void>(`/admin/editions/${e(id)}${everything ? "?with=everything" : ""}`, { method: "DELETE", body: json({ password }) }),
  clearEdition: (id: string, what: "votes" | "nominees" | "categories", password: string, reason?: string) => request<{ deleted: number }>(`/admin/editions/${e(id)}/clear/${what}`, { method: "POST", body: json({ password, reason }) }),
  stats: (id: string) => request<Stats>(`/admin/editions/${e(id)}/stats`),

  // Categories and nominees
  categories: (edition: string) => list<Category>(`/admin/editions/${e(edition)}/categories`),
  createCategory: (edition: string, input: Pick<Category, "name" | "nominee_kind"> & { description?: string | null }) => request<Category>(`/admin/editions/${e(edition)}/categories`, { method: "POST", body: json(input) }),
  updateCategory: (id: string, input: Partial<Pick<Category, "name" | "description" | "nominee_kind">>) => request<Category>(`/admin/categories/${e(id)}`, { method: "PATCH", body: json(input) }),
  deleteCategory: (id: string) => request<void>(`/admin/categories/${e(id)}`, { method: "DELETE" }),
  nominees: (edition: string) => list<Nominee>(`/admin/editions/${e(edition)}/nominees`),
  createNominee: (category: string, input: NomineeInput) => request<Nominee>(`/admin/categories/${e(category)}/nominees`, { method: "POST", body: json(input) }),
  updateNominee: (id: string, input: Partial<NomineeInput>) => request<Nominee>(`/admin/nominees/${e(id)}`, { method: "PATCH", body: json(input) }),
  deleteNominee: (id: string) => request<void>(`/admin/nominees/${e(id)}`, { method: "DELETE" }),
  reorderNominees: (category: string, ids: string[]) => request<void>(`/admin/categories/${e(category)}/nominees/order`, { method: "PUT", body: json({ ids }) }),

  // Voters
  /** One page of a vote page's voters, newest activity first. Filtering and search run on the server. */
  voters: (edition: string, opts: { cursor?: string | null; filter?: VoterFilter; q?: string } = {}) => {
    const q = new URLSearchParams({ limit: "100" });
    if (opts.cursor) q.set("cursor", opts.cursor);
    if (opts.filter && opts.filter !== "all") q.set("filter", opts.filter);
    if (opts.q) q.set("q", opts.q);
    return request<VoterPage>(`/admin/editions/${e(edition)}/voters?${q}`);
  },
  /** The voter log as CSV, streamed by the server. */
  votersExportPath: (edition: string, opts: { filter?: VoterFilter; q?: string } = {}) => {
    const q = new URLSearchParams();
    if (opts.filter && opts.filter !== "all") q.set("filter", opts.filter);
    if (opts.q) q.set("q", opts.q);
    return `/admin/editions/${e(edition)}/voters/export${q.size ? `?${q}` : ""}`;
  },
  updateVoter: (id: string, input: Partial<Pick<Voter, "status" | "flagged">>) => request<Voter>(`/admin/voters/${e(id)}`, { method: "PATCH", body: json(input) }),

  // Results
  results: (edition: string) => request<Results>(`/admin/editions/${e(edition)}/results`),
  publishWinners: (edition: string) => request<Edition>(`/admin/editions/${e(edition)}/winners/publish`, { method: "POST" }),

  // Public nominations
  submissions: (edition: string) => list<NominationSubmission>(`/admin/editions/${e(edition)}/nomination-submissions?status=pending`),
  reviewSubmission: (id: string, decision: "approve" | "decline") => request<NominationSubmission>(`/admin/nomination-submissions/${e(id)}/${decision}`, { method: "POST" }),

  // Sponsors
  sponsors: (edition: string) => list<Sponsor>(`/admin/editions/${e(edition)}/sponsors`),
  createSponsor: (edition: string, input: SponsorInput) => request<Sponsor>(`/admin/editions/${e(edition)}/sponsors`, { method: "POST", body: json(input) }),
  updateSponsor: (id: string, input: Partial<SponsorInput>) => request<Sponsor>(`/admin/sponsors/${e(id)}`, { method: "PATCH", body: json(input) }),
  deleteSponsor: (id: string) => request<void>(`/admin/sponsors/${e(id)}`, { method: "DELETE" }),
  reorderSponsors: (edition: string, ids: string[]) => request<void>(`/admin/editions/${e(edition)}/sponsors/order`, { method: "PUT", body: json({ ids }) }),

  // Posts
  posts: () => list<Post>(`/admin/posts`),
  post: (id: string) => request<Post>(`/admin/posts/${e(id)}`),
  createPost: (input: PostInput) => request<Post>(`/admin/posts`, { method: "POST", body: json(input) }),
  updatePost: (id: string, input: Partial<PostInput>) => request<Post>(`/admin/posts/${e(id)}`, { method: "PATCH", body: json(input) }),
  deletePost: (id: string) => request<void>(`/admin/posts/${e(id)}`, { method: "DELETE" }),

  // Website gallery (site-wide)
  gallery: () => list<GalleryItem>("/admin/gallery"),
  addGalleryItem: (input: GalleryInput) => request<GalleryItem>("/admin/gallery", { method: "POST", body: json(input) }),
  updateGalleryItem: (id: string, input: Partial<GalleryInput>) => request<GalleryItem>(`/admin/gallery/${e(id)}`, { method: "PATCH", body: json(input) }),
  deleteGalleryItem: (id: string) => request<void>(`/admin/gallery/${e(id)}`, { method: "DELETE" }),
  reorderGallery: (ids: string[]) => request<void>("/admin/gallery/order", { method: "PUT", body: json({ ids }) }),

  // Administrators (super admin only for changes)
  admins: () => list<Admin>("/admin/admins"),
  createAdmin: (input: Pick<Admin, "name" | "email">) => request<Admin>("/admin/admins", { method: "POST", body: json(input) }),
  deleteAdmin: (id: string) => request<void>(`/admin/admins/${e(id)}`, { method: "DELETE" }),
};
