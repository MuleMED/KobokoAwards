export type AdminRole = "super_admin" | "admin";
export type Admin = { id: string; name: string; username: string; email: string; phone?: string | null; avatar_url?: string | null; role: AdminRole; status: "active" | "invited" };

export type VotingState = "scheduled" | "open" | "paused" | "closed";
export type SponsorPlacement = "hero" | "footer" | "both";

export type Edition = {
  id: string;
  name: string;
  slug: string;
  year: number;
  description?: string | null;
  logo_url?: string | null;
  voting_state: VotingState;
  voting_opens_at_utc?: string | null;
  voting_closes_at_utc?: string | null;
  show_public_results: boolean;
  nominations_open: boolean;
  sponsor_placement: SponsorPlacement;
  published_at_utc?: string | null;
  has_unpublished_changes: boolean;
  winners_published: boolean;
  cover_url?: string | null;
  theme_text_color: string;
  theme_bg_color: string;
  theme_template: VoteTemplate;
  theme_background: VoteBackground;
  event_title?: string | null;
  event_at_utc?: string | null;
  event_venue?: string | null;
  watch_url?: string | null;
};
/** How nominees are laid out on the public vote page. */
export type VoteTemplate = "cards" | "progress" | "grid";
export type VoteBackground = "none" | "gradient" | "ocean" | "wave" | "stripes" | "sunset" | "purple" | "rainbow";
/** A new vote page. It starts with voting scheduled (not open) and no categories. */
export type EditionCreate = Pick<Edition, "name" | "slug" | "year"> & Partial<Pick<Edition, "description" | "voting_opens_at_utc" | "voting_closes_at_utc">>;
export type EditionUpdate = Partial<Pick<Edition, "name" | "slug" | "description" | "voting_opens_at_utc" | "voting_closes_at_utc" | "show_public_results" | "nominations_open" | "sponsor_placement" | "logo_url" | "cover_url" | "theme_text_color" | "theme_bg_color" | "theme_template" | "theme_background" | "event_title" | "event_at_utc" | "event_venue" | "watch_url">>;

export type NomineeKind = "artist" | "song" | "album";
export type Category = { id: string; edition_id: string; name: string; description?: string | null; nominee_kind: NomineeKind; display_order: number };
export type NomineeDetail = { label: string; value: string };
export type NomineeLinks = Partial<Record<import("@/lib/nominee-links").Platform, string>>;
export type Nominee = { id: string; category_id: string; name: string; work_title?: string | null; bio?: string | null; image_url?: string | null; details: NomineeDetail[]; links?: NomineeLinks; display_order: number; withdrawn?: boolean };
export type NomineeInput = Pick<Nominee, "name" | "work_title" | "bio" | "image_url" | "details" | "links" | "withdrawn">;

export type Stats = { total_votes: number; voters: number; categories: number; nominees: number; votes_by_hour: { hour_utc: string; votes: number }[]; generated_at_utc: string };

export type Voter = { id: string; email: string; votes: number; first_vote_at_utc: string | null; last_vote_at_utc: string | null; status: "active" | "blocked"; flagged: boolean };
export type VoterFilter = "all" | "active" | "flagged" | "blocked";
export type VoterPage = { items: Voter[]; next_cursor: string | null; counts?: Record<VoterFilter, number> };

export type ResultItem = { category_id: string; category: string; nominee_id: string; nominee: string; votes: number; percentage: number };
export type Results = { edition_id: string; frozen: boolean; generated_at_utc: string; items: ResultItem[] };

export type NominationSubmission = { id: string; category_id: string; category: string; nominee_name: string; work_title?: string | null; reason?: string | null; image_url?: string | null; submitted_by: string; submitted_at_utc: string; status: "pending" | "approved" | "declined" };

export type Sponsor = { id: string; edition_id?: string | null; name: string; logo_url?: string | null; website_url?: string | null; description?: string | null; tier: "partner" | "sponsor"; visible: boolean; display_order: number };
export type SponsorInput = Pick<Sponsor, "name" | "logo_url" | "website_url" | "description" | "tier" | "visible"> & { edition_id?: string | null };

export type PostType = "news" | "journal" | "announcement";
export type PostStatus = "draft" | "scheduled" | "published";
export type Post = {
  id: string;
  slug: string;
  title: string;
  excerpt?: string | null;
  body: string;
  cover_image_url?: string | null;
  post_type: PostType;
  status: PostStatus;
  visibility: "public" | "hidden";
  pinned: boolean;
  author: string;
  publish_at_utc?: string | null;
  updated_at_utc: string;
};
export type PostInput = Omit<Post, "id" | "author" | "updated_at_utc">;

export type GalleryItem = { id: string; image_url: string; title: string; description?: string | null; alt_text?: string | null; display_order: number; created_at_utc: string };
export type GalleryInput = Pick<GalleryItem, "image_url" | "title" | "description" | "alt_text">;

export type Page<T> = { items: T[]; total: number; limit: number; offset: number };

/** Website links shown in the public navbar and footer. Empty means "not shown". */
export type SiteProfile = { instagram_url: string; facebook_url: string; tiktok_url: string; x_url: string; youtube_url: string; whatsapp_channel_url: string };
