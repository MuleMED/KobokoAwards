// DEMO DATA ONLY. Imitates the admin backend (ADMIN_API_CONTRACT.md) in the browser when
// NEXT_PUBLIC_USE_MOCK_API=true. State lives in localStorage; nothing is sent anywhere.
// The real backend enforces authentication, roles and CSRF; this only imitates its responses.
import { defaultEventISO } from "@/lib/live-event";
import type { Admin, Category, Edition, GalleryItem, Nominee, Post, ResultItem, Sponsor, Voter } from "@/lib/admin/types";
import { loadStore as load, type MockState, resetStore, saveStore as save, type SiteProfile } from "./store";

/** Clears the demo data back to the seed (used by "Reset demo data"). */
export function resetMockData() { resetStore(); }

const respond = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const error = (status: number, code: string, message: string) => respond({ error: { code, message } }, status);
const page = <T,>(items: T[]) => respond({ items, total: items.length, limit: 100, offset: 0 });
const now = () => new Date().toISOString();
const id = (prefix: string) => `${prefix}-${crypto.randomUUID()}`;
const strip = <T extends { password?: string }>(admin: T): Omit<T, "password"> => { const copy = { ...admin }; delete copy.password; return copy; };
const slugify = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80) || "post";

function touch(state: MockState, editionId?: string) {
  const edition = state.editions.find((x) => x.id === editionId) ?? state.editions[0];
  if (edition) edition.has_unpublished_changes = true;
}

function voterView(votes: MockState["votes"], voter: Voter): Voter {
  const mine = votes.filter((v) => v.voter_id === voter.id).map((v) => v.cast_at_utc).sort();
  return { ...voter, votes: mine.length, first_vote_at_utc: mine[0] ?? null, last_vote_at_utc: mine[mine.length - 1] ?? null };
}

function results(state: MockState, editionId: string): ResultItem[] {
  const cats = state.categories.filter((c) => c.edition_id === editionId).sort((a, b) => a.display_order - b.display_order);
  const items: ResultItem[] = [];
  for (const cat of cats) {
    const noms = state.nominees.filter((n) => n.category_id === cat.id);
    const counts = noms.map((n) => state.votes.filter((v) => v.nominee_id === n.id).length);
    const total = counts.reduce((a, b) => a + b, 0);
    noms.forEach((n, i) => items.push({ category_id: cat.id, category: cat.name, nominee_id: n.id, nominee: n.work_title ? `${n.work_title} — ${n.name}` : n.name, votes: counts[i], percentage: total ? Math.round((counts[i] / total) * 10000) / 100 : 0 }));
  }
  return items;
}

async function readBody(init?: RequestInit): Promise<Record<string, unknown>> {
  if (!init?.body) return {};
  if (init.body instanceof FormData) return Object.fromEntries(init.body.entries());
  return JSON.parse(String(init.body)) as Record<string, unknown>;
}

function fileToDataURL(file: File): Promise<string> {
  return new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(String(reader.result)); reader.onerror = reject; reader.readAsDataURL(file); });
}

export async function mockFetch(path: string, init?: RequestInit): Promise<Response> {
  await new Promise((r) => setTimeout(r, 120)); // feel like a network
  const method = (init?.method ?? "GET").toUpperCase();
  const url = new URL(path, "http://mock.invalid");
  const route = url.pathname;
  const state = load();
  const me = state.admins.find((a) => a.id === state.session);
  const body = await readBody(init);
  const m = (pattern: RegExp) => route.match(pattern);

  // Session
  if (route === "/auth/admin/csrf") return respond({ csrf_token: "mock-csrf-token" });
  if (method === "POST" && route === "/auth/admin/login") {
    const admin = state.admins.find((a) => a.email.toLowerCase() === String(body.email ?? "").trim().toLowerCase());
    if (!admin || admin.password !== body.password) return error(401, "invalid_credentials", "That email and password do not match an administrator.");
    state.session = admin.id; save(state);
    return respond(strip(admin));
  }
  if (method === "POST" && route === "/auth/admin/password-reset") return respond({ status: "sent" });
  if (method === "POST" && route === "/auth/admin/logout") { state.session = null; save(state); return respond(null, 204); }
  if (!me) return error(401, "unauthorized", "Sign in to continue.");
  if (route === "/auth/admin/me") return respond(strip(me));

  // Account
  if (method === "PATCH" && route === "/admin/account") {
    if (body.email && state.admins.some((a) => a.id !== me.id && a.email === body.email)) return error(409, "email_taken", "Another administrator already uses that email.");
    Object.assign(me, body); save(state); return respond(strip(me));
  }
  if (method === "POST" && route === "/admin/account/password") {
    if (body.current_password !== me.password) return error(400, "wrong_password", "Your current password is not correct.");
    if (String(body.new_password ?? "").length < 12) return error(400, "weak_password", "Use at least 12 characters.");
    me.password = String(body.new_password); save(state); return respond(null, 204);
  }
  if (method === "POST" && route === "/admin/uploads") {
    const file = body.file;
    if (!(file instanceof File)) return error(400, "no_file", "Choose a file to upload.");
    if (file.size > 15 * 1024 * 1024) return error(413, "too_large", "The file is larger than 15 MB.");
    return respond({ url: await fileToDataURL(file) }, 201);
  }

  // Editions
  if (method === "GET" && route === "/admin/editions") return page(state.editions);
  if (method === "POST" && route === "/admin/editions") {
    const name = String(body.name ?? "").trim();
    const slug = slugify(String(body.slug || name));
    const year = Number(body.year);
    if (!name) return error(400, "invalid", "Give the vote page a name.");
    if (!Number.isInteger(year) || year < 2000 || year > 2100) return error(400, "invalid", "Enter the year as four digits, for example 2027.");
    if (state.editions.some((x) => x.slug === slug)) return error(409, "slug_taken", "Another vote page already uses that web address. Choose a different one.");
    const edition: Edition = {
      id: id("edition"), name, slug, year, description: (body.description as string) || null, logo_url: "/kea-logo.png",
      voting_state: "scheduled", voting_opens_at_utc: (body.voting_opens_at_utc as string) || null, voting_closes_at_utc: (body.voting_closes_at_utc as string) || null,
      show_public_results: true, nominations_open: false, sponsor_placement: "both", published_at_utc: null, has_unpublished_changes: true, winners_published: false,
      cover_url: null, theme_text_color: "#ffffff", theme_bg_color: "#3d1f18", theme_template: "grid", theme_background: "sunset", event_title: null, event_at_utc: defaultEventISO(year), event_venue: null, watch_url: null,
    };
    state.editions.push(edition); save(state); return respond(edition, 201);
  }
  let match = m(/^\/admin\/editions\/([^/]+)$/);
  if (match) {
    const edition = state.editions.find((x) => x.id === match![1]);
    if (!edition) return error(404, "not_found", "Vote page not found.");
    if (method === "PATCH") { Object.assign(edition, body); if (body.slug) edition.slug = slugify(String(body.slug)); edition.has_unpublished_changes = true; save(state); return respond(edition); }
    if (method === "DELETE") {
      if (me.role !== "super_admin") return error(403, "forbidden", "Only the Super Admin can delete a vote page.");
      if (!mockPasswordOK(state, me.id, body.password)) return error(400, "wrong_password", "That password is not correct.");
      const cats = new Set(state.categories.filter((c) => c.edition_id === edition.id).map((c) => c.id));
      state.editions = state.editions.filter((x) => x !== edition);
      state.categories = state.categories.filter((c) => !cats.has(c.id));
      state.nominees = state.nominees.filter((n) => !cats.has(n.category_id));
      state.votes = state.votes.filter((v) => !cats.has(v.category_id));
      state.submissions = state.submissions.filter((s) => !cats.has(s.category_id));
      // ?with=everything also deletes this page's sponsors; otherwise they are kept, unlinked.
      if (url.searchParams.get("with") === "everything") state.sponsors = state.sponsors.filter((s) => s.edition_id !== edition.id);
      else state.sponsors.forEach((s) => { if (s.edition_id === edition.id) s.edition_id = null; });
      save(state); return respond(null, 204);
    }
    return respond(edition);
  }
  match = m(/^\/admin\/editions\/([^/]+)\/clear\/(votes|nominees|categories)$/);
  if (match && method === "POST") {
    const [, editionId, what] = match;
    if (!mockPasswordOK(state, me.id, body.password)) return error(400, "wrong_password", "That password is not correct.");
    const cats = new Set(state.categories.filter((c) => c.edition_id === editionId).map((c) => c.id));
    const before = what === "votes" ? state.votes.length : what === "nominees" ? state.nominees.length : state.categories.length;
    state.votes = state.votes.filter((v) => !cats.has(v.category_id));
    if (what !== "votes") state.nominees = state.nominees.filter((n) => !cats.has(n.category_id));
    if (what === "categories") { state.categories = state.categories.filter((c) => !cats.has(c.id)); state.submissions = state.submissions.filter((s) => !cats.has(s.category_id)); }
    const after = what === "votes" ? state.votes.length : what === "nominees" ? state.nominees.length : state.categories.length;
    save(state); return respond({ deleted: before - after });
  }
  match = m(/^\/admin\/editions\/([^/]+)\/(voting|publish|stats|results|winners\/publish|categories|nominees|voters|nomination-submissions|sponsors|sponsors\/order|posts)$/);
  if (match) {
    const edition = state.editions.find((x) => x.id === match![1]) as Edition | undefined;
    if (!edition) return error(404, "not_found", "Vote page not found.");
    const what = match[2];
    const cats = state.categories.filter((c) => c.edition_id === edition.id);
    const catIds = new Set(cats.map((c) => c.id));
    if (what === "voting" && method === "POST") { edition.voting_state = body.state as Edition["voting_state"]; save(state); return respond(edition); }
    if (what === "publish" && method === "POST") { edition.published_at_utc = now(); edition.has_unpublished_changes = false; save(state); return respond(edition); }
    if (what === "winners/publish" && method === "POST") { edition.winners_published = true; save(state); return respond(edition); }
    if (what === "stats") {
      const votes = state.votes.filter((v) => catIds.has(v.category_id));
      const hours = Array.from({ length: 15 }, (_, i) => { const d = new Date(Date.now() - (14 - i) * 3_600_000); d.setUTCMinutes(0, 0, 0); return d; });
      return respond({
        total_votes: votes.length, voters: new Set(votes.map((v) => v.voter_id)).size, categories: cats.length,
        nominees: state.nominees.filter((n) => catIds.has(n.category_id)).length, generated_at_utc: now(),
        votes_by_hour: hours.map((h) => ({ hour_utc: h.toISOString(), votes: votes.filter((v) => { const t = Date.parse(v.cast_at_utc); return t >= h.getTime() && t < h.getTime() + 3_600_000; }).length })),
      });
    }
    if (what === "results") return respond({ edition_id: edition.id, frozen: edition.voting_state === "closed", generated_at_utc: now(), items: results(state, edition.id) });
    if (what === "categories" && method === "GET") return page([...cats].sort((a, b) => a.display_order - b.display_order));
    if (what === "categories" && method === "POST") {
      const name = String(body.name ?? "").trim();
      if (!name) return error(400, "invalid", "Give the category a name.");
      const cat: Category = { id: id("cat"), edition_id: edition.id, name, description: (body.description as string) ?? null, nominee_kind: (body.nominee_kind as Category["nominee_kind"]) ?? "artist", display_order: cats.length };
      state.categories.push(cat); touch(state, edition.id); save(state); return respond(cat, 201);
    }
    if (what === "nominees") return page(state.nominees.filter((n) => catIds.has(n.category_id)).sort((a, b) => a.display_order - b.display_order));
    if (what === "voters") {
      const here = state.votes.filter((v) => catIds.has(v.category_id));
      const ids = new Set(here.map((v) => v.voter_id));
      const all = state.voters.filter((v) => ids.has(v.id)).map((v) => voterView(here, v));
      const filter = url.searchParams.get("filter"), q = url.searchParams.get("q") ?? "";
      const items = all.filter((v) => (!filter || (filter === "flagged" ? v.flagged : v.status === filter)) && v.email.startsWith(q))
        .sort((a, b) => (b.last_vote_at_utc ?? "").localeCompare(a.last_vote_at_utc ?? ""));
      const counts = { all: all.length, active: all.filter((v) => v.status === "active").length, flagged: all.filter((v) => v.flagged).length, blocked: all.filter((v) => v.status === "blocked").length };
      return respond({ items, next_cursor: null, counts });
    }
    if (what === "nomination-submissions") return page(state.submissions.filter((s) => catIds.has(s.category_id) && s.status === (url.searchParams.get("status") ?? s.status)));
    const sponsors = state.sponsors.filter((s) => s.edition_id === edition.id);
    if (what === "sponsors" && method === "GET") return page([...sponsors.sort((a, b) => a.display_order - b.display_order), ...state.sponsors.filter((s) => !s.edition_id)]);
    if (what === "sponsors" && method === "POST") {
      const sponsor: Sponsor = { ...(body as unknown as Sponsor), id: id("sponsor"), edition_id: edition.id, display_order: sponsors.length };
      state.sponsors.push(sponsor); touch(state, edition.id); save(state); return respond(sponsor, 201);
    }
    if (what === "sponsors/order" && method === "PUT") {
      (body.ids as string[]).forEach((sid, i) => { const s = state.sponsors.find((x) => x.id === sid); if (s) s.display_order = i; });
      touch(state, edition.id); save(state); return respond(null, 204);
    }
    if (what === "posts" && method === "GET") return page([...state.posts].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated_at_utc.localeCompare(a.updated_at_utc)));
    if (what === "posts" && method === "POST") {
      const post: Post = { ...(body as unknown as Post), id: id("post"), slug: slugify(String(body.slug || body.title || "")), author: me.name, updated_at_utc: now() };
      state.posts.push(post); save(state); return respond(post, 201);
    }
  }

  // Categories and nominees
  match = m(/^\/admin\/categories\/([^/]+)(\/nominees|\/nominees\/order)?$/);
  if (match) {
    const cat = state.categories.find((c) => c.id === match![1]);
    if (!cat) return error(404, "not_found", "Category not found.");
    if (!match[2] && method === "PATCH") { Object.assign(cat, body); touch(state, cat.edition_id); save(state); return respond(cat); }
    if (!match[2] && method === "DELETE") {
      const gone = new Set(state.nominees.filter((n) => n.category_id === cat.id).map((n) => n.id));
      state.categories = state.categories.filter((c) => c !== cat);
      state.nominees = state.nominees.filter((n) => !gone.has(n.id));
      state.votes = state.votes.filter((v) => v.category_id !== cat.id);
      touch(state, cat.edition_id); save(state); return respond(null, 204);
    }
    if (match[2] === "/nominees" && method === "POST") {
      const name = String(body.name ?? "").trim();
      if (!name) return error(400, "invalid", "Give the nominee a name.");
      const nominee: Nominee = { id: id("nominee"), category_id: cat.id, name, work_title: (body.work_title as string) || null, bio: (body.bio as string) || null, image_url: (body.image_url as string) || null, details: (body.details as Nominee["details"]) ?? [], display_order: state.nominees.filter((n) => n.category_id === cat.id).length };
      state.nominees.push(nominee); touch(state, cat.edition_id); save(state); return respond(nominee, 201);
    }
    if (match[2] === "/nominees/order" && method === "PUT") {
      (body.ids as string[]).forEach((nid, i) => { const n = state.nominees.find((x) => x.id === nid); if (n) n.display_order = i; });
      touch(state, cat.edition_id); save(state); return respond(null, 204);
    }
  }
  match = m(/^\/admin\/nominees\/([^/]+)$/);
  if (match) {
    const nominee = state.nominees.find((n) => n.id === match![1]);
    if (!nominee) return error(404, "not_found", "Nominee not found.");
    if (method === "PATCH") { Object.assign(nominee, body); touch(state); save(state); return respond(nominee); }
    if (method === "DELETE") { state.nominees = state.nominees.filter((n) => n !== nominee); state.votes = state.votes.filter((v) => v.nominee_id !== nominee.id); touch(state); save(state); return respond(null, 204); }
  }

  // Voters
  match = m(/^\/admin\/editions\/([^/]+)\/voters\/export$/);
  if (match && method === "GET") {
    const catIds = new Set(state.categories.filter((c) => c.edition_id === match![1]).map((c) => c.id));
    const here = state.votes.filter((v) => catIds.has(v.category_id));
    const rows = state.voters.filter((v) => here.some((x) => x.voter_id === v.id)).map((v) => voterView(here, v));
    const csv = ["email,votes,first_vote_utc,last_vote_utc,status,flagged", ...rows.map((v) => [v.email, v.votes, v.first_vote_at_utc, v.last_vote_at_utc, v.status, v.flagged].join(","))].join("\n");
    return new Response(csv, { status: 200, headers: { "Content-Type": "text/csv" } });
  }
  match = m(/^\/admin\/voters\/([^/]+)$/);
  if (match && method === "PATCH") {
    const voter = state.voters.find((v) => v.id === match![1]);
    if (!voter) return error(404, "not_found", "Voter not found.");
    Object.assign(voter, body); save(state); return respond(voterView(state.votes, voter));
  }

  // Nomination submissions
  match = m(/^\/admin\/nomination-submissions\/([^/]+)\/(approve|decline)$/);
  if (match && method === "POST") {
    const sub = state.submissions.find((s) => s.id === match![1]);
    if (!sub) return error(404, "not_found", "Submission not found.");
    sub.status = match[2] === "approve" ? "approved" : "declined";
    if (sub.status === "approved") {
      state.nominees.push({ id: id("nominee"), category_id: sub.category_id, name: sub.nominee_name, work_title: sub.work_title ?? null, bio: null, image_url: sub.image_url ?? null, details: [], display_order: state.nominees.filter((n) => n.category_id === sub.category_id).length });
      touch(state);
    }
    save(state); return respond(sub);
  }

  // Sponsors
  // Posts belong to the website, not to a vote page.
  if (route === "/admin/posts" && method === "GET") return page([...state.posts].sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated_at_utc.localeCompare(a.updated_at_utc)));
  if (route === "/admin/posts" && method === "POST") {
    const post: Post = { ...(body as unknown as Post), id: id("post"), slug: slugify(String(body.slug || body.title || "")), author: me.name, updated_at_utc: now() };
    state.posts.push(post); save(state); return respond(post, 201);
  }
  match = m(/^\/admin\/sponsors\/([^/]+)$/);
  if (match) {
    const sponsor = state.sponsors.find((s) => s.id === match![1]);
    if (!sponsor) return error(404, "not_found", "Sponsor not found.");
    if (method === "PATCH") { Object.assign(sponsor, body); touch(state); save(state); return respond(sponsor); }
    if (method === "DELETE") { state.sponsors = state.sponsors.filter((s) => s !== sponsor); touch(state); save(state); return respond(null, 204); }
  }

  // Posts
  match = m(/^\/admin\/posts\/([^/]+)$/);
  if (match) {
    const post = state.posts.find((p) => p.id === match![1]);
    if (!post) return error(404, "not_found", "Post not found.");
    if (method === "GET") return respond(post);
    if (method === "PATCH") { Object.assign(post, body, { updated_at_utc: now() }); if (body.slug !== undefined) post.slug = slugify(String(body.slug || post.title)); save(state); return respond(post); }
    if (method === "DELETE") { state.posts = state.posts.filter((p) => p !== post); save(state); return respond(null, 204); }
  }

  // Website links (social media and WhatsApp channel)
  // Website gallery
  state.gallery ??= [];
  if (route === "/admin/gallery" && method === "GET") return page([...state.gallery].sort((a, b) => a.display_order - b.display_order));
  if (route === "/admin/gallery" && method === "POST") {
    if (!body.image_url) return error(400, "invalid", "Upload a photo first.");
    const item: GalleryItem = { id: id("photo"), image_url: String(body.image_url), title: String(body.title ?? ""), description: (body.description as string) || null, alt_text: (body.alt_text as string) || null, display_order: state.gallery.length, created_at_utc: new Date().toISOString() };
    state.gallery.push(item); save(state); return respond(item, 201);
  }
  if (route === "/admin/gallery/order" && method === "PUT") {
    (body.ids as string[]).forEach((gid, i) => { const item = state.gallery.find((g) => g.id === gid); if (item) item.display_order = i; });
    save(state); return respond(null, 204);
  }
  match = m(/^\/admin\/gallery\/([^/]+)$/);
  if (match) {
    const item = state.gallery.find((g) => g.id === match![1]);
    if (!item) return error(404, "not_found", "Photo not found.");
    if (method === "PATCH") { Object.assign(item, body); save(state); return respond(item); }
    if (method === "DELETE") { state.gallery = state.gallery.filter((g) => g !== item); save(state); return respond(null, 204); }
  }
  if (route === "/admin/site-profile" && method === "GET") return respond(state.profile);
  if (route === "/admin/site-profile" && method === "PATCH") {
    for (const [field, value] of Object.entries(body)) {
      if (!(field in state.profile)) continue;
      const text = String(value ?? "").trim();
      if (text && !/^https?:\/\/[^\s]+\.[^\s]+$/i.test(text)) return error(400, "invalid_url", "Enter a full web address starting with https://.");
      state.profile[field as keyof SiteProfile] = text;
    }
    save(state); return respond(state.profile);
  }

  // Administrators
  if (route === "/admin/admins" && method === "GET") return page(state.admins.map(strip));
  if (route === "/admin/admins" && method === "POST") {
    if (me.role !== "super_admin") return error(403, "forbidden", "Only the Super Admin can add administrators.");
    const email = String(body.email ?? "").trim().toLowerCase();
    if (state.admins.some((a) => a.email === email)) return error(409, "email_taken", "An administrator with that email already exists.");
    const admin: Admin & { password: string } = { id: id("admin"), name: String(body.name ?? "").trim(), username: email.split("@")[0], email, phone: null, avatar_url: null, role: "admin", status: "invited", password: crypto.randomUUID() };
    state.admins.push(admin); save(state); return respond(strip(admin), 201);
  }
  match = m(/^\/admin\/admins\/([^/]+)$/);
  if (match && method === "DELETE") {
    const admin = state.admins.find((a) => a.id === match![1]);
    if (!admin) return error(404, "not_found", "Administrator not found.");
    if (me.role !== "super_admin") return error(403, "forbidden", "Only the Super Admin can delete administrators.");
    if (admin.role === "super_admin") return error(403, "protected", "The Super Admin cannot be deleted.");
    state.admins = state.admins.filter((a) => a !== admin); save(state); return respond(null, 204);
  }

  return error(404, "not_found", `Demo mode has no response for ${method} ${route}.`);
}

function mockPasswordOK(state: MockState, adminId: string, password: unknown) {
  return typeof password === "string" && state.admins.some((a) => a.id === adminId && a.password === password);
}
