// DEMO DATA ONLY. Used when NEXT_PUBLIC_USE_MOCK_API=true so the website can be built and
// reviewed without the backend. It reads the same store as the admin console (mocks/store.ts),
// so admin changes show here and votes cast here show in the admin. Every name is a labelled
// development fixture, not real KEA data. The real rules (Google sign-in, one vote per category
// per 24 hours, CSRF, idempotency) are enforced by the backend; this only imitates its responses.
import fixtures from "./fixtures.json";
import { loadStore, type MockState, PUBLIC_VOTER, saveStore } from "./store";

type Json = Record<string, unknown>;

/** Content the admin console does not manage yet (FAQs, events, gallery, legal pages). */
const STATIC = fixtures as unknown as Record<string, Json>;
const DAY_MS = 24 * 60 * 60 * 1000;
const SIGNED_IN_KEY = "kea-mock-voter";
const browser = typeof window !== "undefined";

const respond = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const error = (status: number, code: string, message: string, extra: Json = {}) => respond({ error: { code, message }, ...extra }, status);
const page = (items: unknown[]) => respond({ items, total: items.length, limit: 100, offset: 0 });
const label = (n: { name: string; work_title?: string | null }) => (n.work_title ? `${n.work_title} — ${n.name}` : n.name);

function signedIn(): boolean {
  if (!browser) return false;
  if (new URLSearchParams(window.location.search).get("mock_sign_in") === "1") sessionStorage.setItem(SIGNED_IN_KEY, "1");
  return sessionStorage.getItem(SIGNED_IN_KEY) === "1";
}

/** The vote page named by ?vote_page=slug, else the default: the one open now, else the newest. */
function activeEdition(state: MockState, slug?: string | null) {
  if (slug) return state.editions.find((e) => e.slug === slug);
  return state.editions.find((e) => e.voting_state === "open") ?? state.editions[state.editions.length - 1];
}

function categoriesOf(state: MockState, editionId: string) {
  return state.categories.filter((c) => c.edition_id === editionId).sort((a, b) => a.display_order - b.display_order)
    .map(({ id, name, description, display_order, nominee_kind }) => ({ id, name, description, display_order, nominee_kind }));
}

function nomineesOf(state: MockState, categoryIds: Set<string>) {
  return state.nominees.filter((n) => categoryIds.has(n.category_id)).sort((a, b) => a.display_order - b.display_order)
    .map((n) => ({ id: n.id, category_id: n.category_id, name: n.name, work_title: n.work_title ?? null, bio: n.bio ?? null, images: n.image_url ? [{ url: n.image_url, alt_text: n.name, display_order: 0 }] : [] }));
}

function tallies(state: MockState, editionId: string) {
  const cats = categoriesOf(state, editionId);
  const items = cats.flatMap((cat) => {
    const noms = state.nominees.filter((n) => n.category_id === cat.id).sort((a, b) => a.display_order - b.display_order);
    const counts = noms.map((n) => state.votes.filter((v) => v.nominee_id === n.id).length);
    const total = counts.reduce((a, b) => a + b, 0);
    return noms.map((n, i) => ({ category_id: cat.id, category: cat.name, nominee_id: n.id, nominee: label(n), votes: counts[i], percentage: total ? Math.round((counts[i] / total) * 10000) / 100 : 0 }));
  });
  const edition = state.editions.find((e) => e.id === editionId);
  return { edition_id: editionId, frozen: edition?.voting_state === "closed", results_published: false, generated_at_utc: new Date().toISOString(), items };
}

function votingStatus(state: MockState, slug?: string | null) {
  const edition = activeEdition(state, slug);
  if (!edition) return { available: false, state: "unavailable", timezone: "Africa/Kampala" };
  return {
    available: true, google_sign_in_available: true, // the demo voter stands in for Google sign-in
    edition_id: edition.id, name: edition.name, year: edition.year, description: edition.description ?? null, logo_url: edition.logo_url ?? null,
    state: edition.voting_state, timezone: "Africa/Kampala", server_time_utc: new Date().toISOString(),
    voting_opens_at_utc: edition.voting_opens_at_utc ?? null, voting_closes_at_utc: edition.voting_closes_at_utc ?? null,
    show_public_results: edition.show_public_results, show_vote_page_when_closed: true,
    cover_url: edition.cover_url ?? null,
    theme: { text_color: edition.theme_text_color, bg_color: edition.theme_bg_color, template: edition.theme_template, background: edition.theme_background },
    event: { title: edition.event_title ?? null, at_utc: edition.event_at_utc ?? null, venue: edition.event_venue ?? null, watch_url: edition.watch_url ?? null },
  };
}

function eligibility(state: MockState, categoryId: string) {
  const editionId = state.categories.find((c) => c.id === categoryId)?.edition_id;
  const status = state.editions.find((e) => e.id === editionId)?.voting_state;
  const base = { next_eligible_at_utc: null, timezone: "Africa/Kampala" };
  if (status !== "open") return { ...base, can_vote: false, reason: status === "paused" ? "paused" : status === "closed" ? "closed" : "not_open" };
  if (state.voters.find((v) => v.id === PUBLIC_VOTER.id)?.status === "blocked") return { ...base, can_vote: false, reason: "voter_inactive" };
  const last = state.votes.filter((v) => v.voter_id === PUBLIC_VOTER.id && v.category_id === categoryId).sort((a, b) => b.cast_at_utc.localeCompare(a.cast_at_utc))[0];
  const next = last ? Date.parse(last.cast_at_utc) + DAY_MS : 0;
  return next > Date.now()
    ? { can_vote: false, reason: "cooldown", next_eligible_at_utc: new Date(next).toISOString(), timezone: "Africa/Kampala" }
    : { ...base, can_vote: true, reason: "eligible" };
}

function confirmation(state: MockState, voteId: string) {
  const vote = state.votes.find((v) => v.id === voteId && v.voter_id === PUBLIC_VOTER.id);
  const nominee = vote && state.nominees.find((n) => n.id === vote.nominee_id);
  const category = vote && state.categories.find((c) => c.id === vote.category_id);
  if (!vote || !nominee || !category) return null;
  return { vote_id: vote.id, cast_at_utc: vote.cast_at_utc, confirmation_url: `/vote?confirmation=${vote.id}`, category: category.name, category_id: category.id, nominee: label(nominee), nominee_id: nominee.id };
}

const TIER_LABEL = { partner: "Partner", sponsor: "Sponsor" } as const;
const POST_LABEL = { news: "News", journal: "Journal", announcement: "Announcement" } as const;
function articles(state: MockState) {
  const now = new Date().toISOString();
  return state.posts
    .filter((p) => p.visibility === "public" && (p.status === "published" || (p.status === "scheduled" && (p.publish_at_utc ?? "9") <= now)))
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || (b.publish_at_utc ?? b.updated_at_utc).localeCompare(a.publish_at_utc ?? a.updated_at_utc))
    .map((p) => ({ slug: p.slug, title: p.title, excerpt: p.excerpt ?? null, category: POST_LABEL[p.post_type], byline: p.author, post_type: p.post_type, body: { text: p.body }, cover_image_url: p.cover_image_url ?? null, published_at: p.publish_at_utc ?? p.updated_at_utc, meta_title: null, meta_description: null }));
}

function winners(state: MockState, editionId: string) {
  const edition = state.editions.find((e) => e.id === editionId);
  if (!edition?.winners_published) return { published: false, items: [] };
  const best = new Map<string, { category_id: string; category: string; nominee_id: string; nominee: string; votes: number }>();
  for (const item of tallies(state, editionId).items) {
    const current = best.get(item.category_id);
    if (!current || item.votes > current.votes) best.set(item.category_id, item);
  }
  const at = edition.published_at_utc ?? new Date().toISOString();
  return { published: true, published_at_utc: at, items: [...best.values()].map((w) => ({ category_id: w.category_id, category: w.category, nominee_id: w.nominee_id, nominee: w.nominee, confirmed_at_utc: at })) };
}

function globalContent(state: MockState) {
  const items = ((STATIC["/public/content"]?.items as Json[] | undefined) ?? []).filter((item) => item.content_key !== "public.profile");
  const photos = [...(state.gallery ?? [])].sort((x, y) => x.display_order - y.display_order);
  const gallery = photos.length ? [{ edition_id: null, content_key: "public.gallery", title: "Gallery", body: { intro: "Moments from the stage, the crowd and the people behind Koboko's music, film, comedy, fashion and dance.", items: photos.map((g) => ({ title: g.title, description: g.description, image_url: g.image_url, alt_text: g.alt_text || g.title })) } }] : [];
  return [...items.filter((item) => !(photos.length && item.content_key === "public.gallery")), ...gallery, { edition_id: null, content_key: "public.profile", title: "Website profile", body: { ...state.profile } }];
}

export async function mockFetch(path: string, init?: RequestInit): Promise<Response> {
  const method = (init?.method ?? "GET").toUpperCase();
  const url = new URL(path, "http://mock.invalid");
  const route = url.pathname;
  const state = loadStore();
  const m = (pattern: RegExp) => route.match(pattern);

  if (route === "/auth/public/csrf" || route === "/auth/voter/csrf") return respond({ csrf_token: "mock-csrf-token" });
  if (method === "POST" && route === "/membership-requests") return respond({ status: "received", message: "Demo mode: your request was not sent anywhere." }, 201);
  if (route === "/auth/voter/me") return signedIn() ? respond(PUBLIC_VOTER) : error(401, "unauthorized", "Sign in to vote.");
  if (method === "POST" && route === "/auth/voter/logout") {
    if (browser) sessionStorage.removeItem(SIGNED_IN_KEY);
    return respond({ status: "signed_out" });
  }

  // Voting
  const slug = url.searchParams.get("vote_page");
  if (route === "/public/vote-pages") return page([...state.editions].reverse().map((e) => ({ slug: e.slug, name: e.name, year: e.year, state: e.voting_state, description: e.description ?? null, logo_url: e.logo_url ?? null })));
  if (route === "/public/voting/status") return respond(votingStatus(state, slug));
  if (route === "/public/voting/categories") { const edition = activeEdition(state, slug); return respond({ items: edition ? categoriesOf(state, edition.id) : [] }); }
  if (route === "/public/voting/nominees") return respond({ items: nomineesOf(state, new Set([url.searchParams.get("category_id") ?? ""])) });
  let match = m(/^\/editions\/([^/]+)\/public\/tallies$/);
  if (match) return respond(tallies(state, decodeURIComponent(match[1])));
  if (route === "/voter/voting/eligibility") {
    if (!signedIn()) return error(401, "unauthorized", "Sign in to vote.");
    return respond(eligibility(state, url.searchParams.get("category_id") ?? ""));
  }
  if (method === "POST" && route === "/voter/voting/votes") {
    if (!signedIn()) return error(401, "unauthorized", "Sign in to vote.");
    const body = JSON.parse(String(init?.body ?? "{}")) as { category_id: string; nominee_id: string };
    if (!state.nominees.some((n) => n.id === body.nominee_id && n.category_id === body.category_id)) return error(404, "not_found", "That nominee is not in this category.");
    const check = eligibility(state, body.category_id);
    if (!check.can_vote) return error(409, check.reason, "You cannot vote in this category right now.", { next_eligible_at_utc: check.next_eligible_at_utc });
    const vote = { id: `mock-${crypto.randomUUID()}`, voter_id: PUBLIC_VOTER.id, category_id: body.category_id, nominee_id: body.nominee_id, cast_at_utc: new Date().toISOString() };
    state.votes.push(vote);
    if (!state.voters.some((v) => v.id === PUBLIC_VOTER.id)) state.voters.push({ ...PUBLIC_VOTER, votes: 0, first_vote_at_utc: null, last_vote_at_utc: null, status: "active", flagged: false });
    saveStore(state);
    return respond({ vote_id: vote.id, cast_at_utc: vote.cast_at_utc, confirmation_url: `/vote?confirmation=${vote.id}` }, 201);
  }
  match = m(/^\/voter\/voting\/confirmation\/([^/]+)$/);
  if (match) {
    const found = confirmation(state, decodeURIComponent(match[1]));
    return found ? respond(found) : error(404, "not_found", "Vote not found.");
  }

  // Public content
  if (route === "/public/editions") {
    const active = activeEdition(state);
    return page(state.editions.map((e, i) => ({ id: e.id, name: e.name, year: e.year, edition_number: i + 1, slug: e.slug, status: e === active ? "active" : "archived" })));
  }
  if (route === "/public/content") return page(globalContent(state));
  if (route === "/public/sponsors") return page(state.sponsors.filter((s) => s.visible).sort((a, b) => a.display_order - b.display_order).map((s) => ({ id: s.id, name: s.name, logo_url: s.logo_url ?? null, description: s.description ?? null, website_url: s.website_url ?? null, level: TIER_LABEL[s.tier], display_order: s.display_order })));
  match = m(/^\/public\/editions\/([^/]+)\/(categories|nominees|sponsors|journal|winners)$/);
  if (match) {
    const editionId = decodeURIComponent(match[1]);
    const cats = categoriesOf(state, editionId);
    if (match[2] === "categories") return page(cats);
    if (match[2] === "nominees") return page(nomineesOf(state, new Set(cats.map((c) => c.id))));
    if (match[2] === "sponsors") return page(state.sponsors.filter((s) => s.visible && s.edition_id === editionId).sort((a, b) => a.display_order - b.display_order).map((s) => ({ id: s.id, name: s.name, logo_url: s.logo_url ?? null, description: s.description ?? null, website_url: s.website_url ?? null, level: TIER_LABEL[s.tier], display_order: s.display_order })));
    if (match[2] === "journal") return page(articles(state));
    return respond(winners(state, editionId));
  }

  if (method === "GET" && STATIC[route]) return respond(STATIC[route]);
  if (method === "GET" && route.startsWith("/public/")) return page([]);
  return error(404, "not_found", `Demo mode has no response for ${method} ${route}.`);
}
