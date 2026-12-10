// DEMO DATA ONLY. Used when NEXT_PUBLIC_USE_MOCK_API=true. Every name here is a labelled
// development fixture, not real KEA data.
//
// One store shared by the admin console (mocks/admin-handler.ts) and the public website
// (mocks/handler.ts), kept in this browser's localStorage. An admin change, such as a new
// nominee or pausing voting, shows on the website, and votes cast on /vote show in the admin.
import { defaultEventISO } from "@/lib/live-event";
import type { Admin, Category, Edition, GalleryItem, NominationSubmission, Nominee, Post, Sponsor, Voter } from "@/lib/admin/types";

/** Demo sign-in for mock mode only: any seeded admin email with this password. */
export const MOCK_ADMIN_PASSWORD = "kea-demo-admin";

const EDITION = "01a25b89-a2c8-7064-82c4-143d710f38e7";
const CAT_ARTIST = "01a25b89-a2e6-764e-86e1-cfaee845626b";
const CAT_SONG = "01a25b89-a2f9-7666-9ea2-1a24af932fd8";
const CAT_ALBUM = "01a25b89-a303-72f1-a576-2b028ff04067";

export type MockVote = { id: string; voter_id: string; category_id: string; nominee_id: string; cast_at_utc: string };
/** Website links an admin can edit in Settings; served to the site as the "public.profile" content. */
export type SiteProfile = { instagram_url: string; facebook_url: string; tiktok_url: string; x_url: string; youtube_url: string; whatsapp_channel_url: string };

/** The visitor who votes on /vote in demo mode (stands in for Google sign-in). */
export const PUBLIC_VOTER = { id: "mock-public-voter", email: "demo.voter@example.invalid" };

export type MockState = {
  profile: SiteProfile;
  admins: (Admin & { password: string })[];
  session: string | null;
  editions: Edition[];
  categories: Category[];
  nominees: Nominee[];
  voters: Voter[];
  votes: MockVote[];
  submissions: NominationSubmission[];
  sponsors: Sponsor[];
  posts: Post[];
  gallery: GalleryItem[];
};

const iso = (msAgo: number) => new Date(Date.now() - msAgo).toISOString();
const HOUR = 3_600_000;

function nominee(id: string, category_id: string, name: string, display_order: number, work_title: string | null = null): Nominee {
  return { id, category_id, name, work_title, bio: "Development fixture. Not a real KEA nominee.", image_url: null, details: [], display_order };
}

export function seed(): MockState {
  const nominees = [
    nominee("01a25b89-a2ee-77e6-a51a-e7b78a0810f0", CAT_ARTIST, "Fixture Artist A", 0),
    nominee("01a25b89-a2f1-753c-9df9-37760dcbf6d7", CAT_ARTIST, "Fixture Artist B", 1),
    nominee("01a25b89-a2f6-76be-9d27-963095cf5254", CAT_ARTIST, "Fixture Artist C", 2),
    nominee("01a25b89-a2ff-7553-97a7-9706936ed684", CAT_SONG, "Fixture Artist A", 0, "Fixture Song One"),
    nominee("01a25b89-a301-7791-b5e3-f41292722f21", CAT_SONG, "Fixture Artist D", 1, "Fixture Song Two"),
    nominee("01a25b89-a307-743a-afdd-c3dcb7350c18", CAT_ALBUM, "Fixture Artist B", 0, "Fixture Album One"),
    nominee("01a25b89-a308-779f-be4e-a8dd8744233e", CAT_ALBUM, "Fixture Artist E", 1, "Fixture Album Two"),
  ];
  const voters: Voter[] = Array.from({ length: 14 }, (_, i) => ({
    id: `mock-voter-${i + 1}`, email: `voter${i + 1}@example.invalid`, votes: 0, first_vote_at_utc: null, last_vote_at_utc: null,
    status: i === 13 ? "blocked" : "active", flagged: i === 12 || i === 13,
  }));
  // Deterministic spread of demo votes over the last 15 hours.
  const votes: MockVote[] = [];
  let n = 0;
  for (const [vi, voter] of voters.entries()) {
    for (const [ci, cat] of [CAT_ARTIST, CAT_SONG, CAT_ALBUM].entries()) {
      n += 1;
      if (n % 4 === 0) continue;
      const options = nominees.filter((x) => x.category_id === cat);
      votes.push({ id: `mock-vote-${n}`, voter_id: voter.id, category_id: cat, nominee_id: options[(vi * 2 + ci + (vi % 3)) % options.length].id, cast_at_utc: iso(((n * 37) % 15) * HOUR + (n % 5) * 600_000) });
    }
  }

  return {
    profile: { instagram_url: "", facebook_url: "", tiktok_url: "", x_url: "", youtube_url: "", whatsapp_channel_url: "https://whatsapp.com/channel/0029VbEcsXc6xCSP0bTsSm0D" },
    admins: [
      { id: "mock-admin-1", name: "Demo Super Admin", username: "demo.superadmin", email: "superadmin@example.invalid", phone: null, avatar_url: null, role: "super_admin", status: "active", password: MOCK_ADMIN_PASSWORD },
      { id: "mock-admin-2", name: "Demo Admin", username: "demo.admin", email: "admin@example.invalid", phone: null, avatar_url: null, role: "admin", status: "active", password: MOCK_ADMIN_PASSWORD },
    ],
    session: null,
    editions: [{
      id: EDITION, name: "Koboko Entertainment & Media Awards 2026", slug: "kea-2026", year: 2026,
      description: "Vote for your favourites at the Koboko Entertainment & Media Awards 2026!", logo_url: "/kea-logo.png",
      voting_state: "open", voting_opens_at_utc: "2026-12-01T05:00:00.000Z", voting_closes_at_utc: "2026-12-30T09:00:00.000Z",
      show_public_results: true, nominations_open: true, sponsor_placement: "both", published_at_utc: iso(10 * 60_000), has_unpublished_changes: false, winners_published: false,
      cover_url: null, theme_text_color: "#ffffff", theme_bg_color: "#3d1f18", theme_template: "grid", theme_background: "sunset", event_title: "2026 Live Event", event_at_utc: defaultEventISO(new Date().getUTCFullYear()), event_venue: "Koboko", watch_url: null,
    }],
    categories: [
      { id: CAT_ARTIST, edition_id: EDITION, name: "Fixture Category: Artist", description: "Development fixture. Replace with the confirmed KEA category.", nominee_kind: "artist", display_order: 0 },
      { id: CAT_SONG, edition_id: EDITION, name: "Fixture Category: Song", description: "Development fixture. Replace with the confirmed KEA category.", nominee_kind: "song", display_order: 1 },
      { id: CAT_ALBUM, edition_id: EDITION, name: "Fixture Category: Album", description: "Development fixture. Replace with the confirmed KEA category.", nominee_kind: "album", display_order: 2 },
    ],
    nominees,
    voters,
    votes,
    submissions: [
      { id: "mock-sub-1", category_id: CAT_ARTIST, category: "Fixture Category: Artist", nominee_name: "Fixture Artist F", reason: "Development fixture submission.", submitted_by: "nominator1@example.invalid", submitted_at_utc: iso(2 * HOUR), status: "pending" },
      { id: "mock-sub-2", category_id: CAT_SONG, category: "Fixture Category: Song", nominee_name: "Fixture Artist G", work_title: "Fixture Song Three", reason: "Development fixture submission.", submitted_by: "nominator2@example.invalid", submitted_at_utc: iso(5 * HOUR), status: "pending" },
    ],
    gallery: [],
    sponsors: [
      { id: "01a25b89-a30a-7068-aca2-aa826e10a424", edition_id: EDITION, name: "Partner Fixture (development)", logo_url: null, website_url: null, description: "Development fixture. Not a real KEA sponsor.", tier: "partner", visible: true, display_order: 0 },
      { id: "01a25b89-a30c-71b8-81ef-05f5bb9f6de7", edition_id: EDITION, name: "Sponsor Fixture (development)", logo_url: null, website_url: "https://example.invalid", description: "Development fixture. Not a real KEA sponsor.", tier: "sponsor", visible: true, display_order: 1 },
    ],
    posts: [
      { id: "mock-post-1", slug: "fixture-story-voting-guide", title: "Fixture story: how voting works", excerpt: "Development fixture. This sample story shows how published journal articles appear on the website.", body: "Development fixture. This sample story shows how published journal articles appear on the website.", cover_image_url: null, post_type: "journal", status: "published", visibility: "public", pinned: true, author: "KEA Editorial (fixture)", publish_at_utc: "2026-12-01T06:00:00.000Z", updated_at_utc: "2026-12-01T06:00:00.000Z" },
      { id: "mock-post-2", slug: "fixture-story-behind-the-scenes", title: "Fixture story: behind the scenes", excerpt: "Development fixture.", body: "Development fixture.", cover_image_url: null, post_type: "news", status: "scheduled", visibility: "public", pinned: false, author: "KEA Editorial (fixture)", publish_at_utc: "2026-12-20T06:00:00.000Z", updated_at_utc: iso(26 * HOUR) },
      { id: "mock-post-3", slug: "fixture-announcement-draft", title: "Fixture announcement (draft)", excerpt: null, body: "Draft text.", cover_image_url: null, post_type: "announcement", status: "draft", visibility: "public", pinned: false, author: "Demo Admin", publish_at_utc: null, updated_at_utc: iso(3 * HOUR) },
    ],
  };
}

const STORE_KEY = "kea-mock-store-v4";
const browser = typeof window !== "undefined";
let serverCopy: MockState | null = null;

/** Reads the shared store, always fresh from localStorage so other tabs' changes are seen. */
export function loadStore(): MockState {
  if (!browser) return (serverCopy ??= seed());
  try {
    const saved = localStorage.getItem(STORE_KEY);
    if (saved) return JSON.parse(saved) as MockState;
  } catch { /* corrupt: reseed */ }
  const fresh = seed();
  saveStore(fresh);
  return fresh;
}

export function saveStore(state: MockState) {
  if (browser) localStorage.setItem(STORE_KEY, JSON.stringify(state));
  else serverCopy = state;
}

/** Clears the demo data back to the seed (used by "Reset demo data"). */
export function resetStore() {
  if (browser) localStorage.removeItem(STORE_KEY);
  serverCopy = null;
}
