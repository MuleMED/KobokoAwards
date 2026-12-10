"use client";

// Public ballot: a standalone page (no site navbar) built from the festive voting design
// (announcement banner, hero card, search + category filter, status notice, gold category
// pills, photo cards with a vote bar, sponsors by tier). Styles: app/(public)/vote/vote.css.
// The server decides eligibility; the UI only reflects it.
import Image from "next/image";
import { backgroundCSS } from "@/lib/vote-theme";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQueries, useQuery, useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { eatDate, nomineeLabel, votingAPI, VotingAPIError, type Eligibility, type VoteConfirmation, type VoteTally, type VotingCategory, type VotingNominee, type VotingStatus } from "@/lib/voting-api";
import { StatePanel } from "@/components/public-shell";
import { publicAPI, type PublicSponsor } from "@/lib/public-api";
import { MarkdownInline } from "@/components/markdown";
import { PLATFORM_COLOR, PlatformIcon } from "@/components/platform-icon";
import { filledLinks } from "@/lib/nominee-links";

function inAppBrowser() { return /WhatsApp|FBAN|FBAV|Instagram|TikTok|Line\//i.test(navigator.userAgent); }
const clockListeners = new Set<() => void>();
let clockValue = Date.now();
let clockTimer: ReturnType<typeof setInterval> | null = null;
function subscribeClock(listener: () => void) {
  clockListeners.add(listener);
  if (!clockTimer) clockTimer = setInterval(() => { clockValue = Date.now(); clockListeners.forEach((notify) => notify()); }, 1000);
  return () => { clockListeners.delete(listener); if (clockListeners.size === 0 && clockTimer) { clearInterval(clockTimer); clockTimer = null; } };
}
const getClock = () => clockValue;

type Selection = { category: string; nominee: string; key: string; categoryName?: string; nomineeName?: string };
type Confirmation = VoteConfirmation & { category: string; nominee: string; nominee_id?: string };
type State = VotingStatus["state"];

// The countdown is information only: the server decides. It never goes below zero, and once it reaches
// zero the page asks the server again (see the effect in VotingPageContent).
function countdownText(deadline: number | undefined, clock: number) {
  if (!deadline || clock <= 0) return "";
  const seconds = Math.max(0, Math.ceil((deadline - clock) / 1000));
  if (seconds === 0) return "";
  return `next vote in ${Math.floor(seconds / 3600)}h ${String(Math.floor((seconds % 3600) / 60)).padStart(2, "0")}m`;
}

function reasonFor(eligibility: Eligibility, clock: number) {
  const next = eligibility.next_eligible_at_utc;
  const countdown = countdownText(eligibility.deadline_ms, clock);
  const reasons: Record<string, string> = {
    cooldown: next ? `You can vote again after ${eatDate(next)}${countdown ? ` · ${countdown}` : ""}.` : "This category is in its 24 hour cooldown period.",
    paused: "Voting is temporarily paused.",
    not_open: "Voting has not opened yet.",
    closed: "Voting is closed.",
    voter_inactive: "This voter account cannot submit a vote.",
  };
  return reasons[eligibility.reason] ?? "You are not eligible to vote in this category right now.";
}

const ICONS = {
  lock: "M6 22q-.8 0-1.4-.6T4 20V10q0-.8.6-1.4T6 8h1V6q0-2.1 1.5-3.5T12 1q2.1 0 3.5 1.5T17 6v2h1q.8 0 1.4.6T20 10v10q0 .8-.6 1.4T18 22Zm6-5q.8 0 1.4-.6T14 15q0-.8-.6-1.4T12 13q-.8 0-1.4.6T10 15q0 .8.6 1.4T12 17ZM9 8h6V6q0-1.3-.9-2.1T12 3q-1.3 0-2.1.9T9 6Z",
  campaign: "M18 11v2h4v-2h-4Zm-2 6.6c1 .7 2.2 1.6 3.2 2.4l1.2-1.6-3.2-2.4-1.2 1.6ZM20.4 5.6 19.2 4c-1 .8-2.2 1.7-3.2 2.4l1.2 1.6c1-.7 2.2-1.6 3.2-2.4ZM4 9a2 2 0 0 0-2 2v2a2 2 0 0 0 2 2h1v4h2v-4h1l5 3V6L8 9H4Zm11.5 3c0-1.3-.6-2.5-1.5-3.4v6.8c.9-.9 1.5-2.1 1.5-3.4Z",
  close: "M19 6.4 17.6 5 12 10.6 6.4 5 5 6.4 10.6 12 5 17.6 6.4 19 12 13.4 17.6 19 19 17.6 13.4 12 19 6.4Z",
  search: "M9.5 3a6.5 6.5 0 0 1 5.2 10.4l5.4 5.4-1.4 1.4-5.4-5.4A6.5 6.5 0 1 1 9.5 3Zm0 2a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9Z",
  tune: "M3 17v2h6v-2H3ZM3 5v2h10V5H3Zm10 16v-2h8v-2h-8v-2h-2v6h2ZM7 9v2H3v2h4v2h2V9H7Zm14 4v-2H11v2h10Zm-6-4h2V7h4V5h-4V3h-2v6Z",
  refresh: "M17.7 6.3A8 8 0 1 0 19.7 14h-2.1A6 6 0 1 1 12 6c1.7 0 3.1.7 4.2 1.8L13 11h7V4l-2.3 2.3Z",
  schedule: "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm0 18a8 8 0 1 1 0-16 8 8 0 0 1 0 16Zm.5-13H11v6l5.2 3.2.8-1.3-4.5-2.7V7Z",
  share: "M18 16.1c-.8 0-1.4.3-2 .8l-7.1-4.2c.1-.2.1-.5.1-.7s0-.5-.1-.7L16 7.2a3 3 0 1 0-1-2.2c0 .2 0 .5.1.7L8 9.8a3 3 0 1 0 0 4.4l7.1 4.2c-.1.2-.1.4-.1.6a2.9 2.9 0 1 0 3-2.9Z",
  logout: "m17 7-1.4 1.4 2.6 2.6H8v2h10.2l-2.6 2.6L17 17l5-5-5-5ZM4 5h8V3H4a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h8v-2H4V5Z",
  login: "M11 7 9.6 8.4l2.6 2.6H2v2h10.2l-2.6 2.6L11 17l5-5-5-5Zm9 12h-8v2h8a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2h-8v2h8v14Z",
  check: "M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4L9 16.2Z",
} as const;
function Icon({ name }: { name: keyof typeof ICONS }) {
  return <svg className="kv-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d={ICONS[name]} /></svg>;
}

const TIER_ORDER = ["Partner", "Sponsor"];
function SponsorsFooter({ editionId, editionName }: { editionId: string; editionName?: string }) {
  const sponsors = useQuery({ queryKey: ["public", "sponsors", editionId], queryFn: () => publicAPI.sponsors(editionId), retry: false });
  const groups = useMemo(() => {
    const map = new Map<string, PublicSponsor[]>();
    for (const sponsor of [...(sponsors.data ?? [])].sort((a, b) => a.display_order - b.display_order)) {
      const level = sponsor.level?.trim() || "Partner";
      map.set(level, [...(map.get(level) ?? []), sponsor]);
    }
    const rank = (level: string) => (TIER_ORDER.indexOf(level) + 1 || TIER_ORDER.length + 1);
    return [...map.entries()].sort((a, b) => rank(a[0]) - rank(b[0]));
  }, [sponsors.data]);
  if (!groups.length) return null;
  return <footer className="kv-sponsors" aria-labelledby="kv-sponsors-title">
    <div className="kv-sponsors-head"><h2 id="kv-sponsors-title">Official Partners &amp; Sponsors</h2>{editionName && <span>{editionName}</span>}</div>
    <div className="kv-tiers">
      {groups.map(([level, items]) => <div key={level} className="kv-tier">
        <h3>{items.length > 1 && !level.endsWith("s") ? `${level}s` : level}</h3>
        {items.map((sponsor) => {
          const inner = <><span className="kv-sponsor-logo">{sponsor.logo_url ? <Image src={sponsor.logo_url} alt="" fill unoptimized sizes="36px" /> : <span aria-hidden="true">{initial(sponsor.name)}</span>}</span><span>{sponsor.name}</span></>;
          return sponsor.website_url ? <a key={sponsor.id} className="kv-sponsor" href={sponsor.website_url} target="_blank" rel="noopener noreferrer">{inner}</a> : <div key={sponsor.id} className="kv-sponsor">{inner}</div>;
        })}
      </div>)}
    </div>
  </footer>;
}

const initial = (name: string) => name.replace(/\[[^\]]*\]\s*/g, "").trim().charAt(0).toUpperCase() || "K";

function NomineePhoto({ nominee, sizes, className }: { nominee: VotingNominee; sizes: string; className: string }) {
  const image = nominee.images?.[0];
  return <span className={className}>{image ? <Image src={image.url} alt={image.alt_text ?? ""} fill unoptimized sizes={sizes} /> : <span className="kv-initial" aria-hidden="true">{initial(nominee.work_title ?? nominee.name)}</span>}</span>;
}

/** Tap a nominee: a large photo card with the category and name, prev/next through the category,
 *  the vote count and share. Arrow keys and swipes move between nominees; Escape closes. */
function NomineeModal({ category, nominees, startId, tallies, votedFor, hasVoted, canVote, onClose, onVote }: {
  category: VotingCategory; nominees: VotingNominee[]; startId: string; tallies?: VoteTally; votedFor?: string; hasVoted: boolean; canVote: boolean;
  onClose: () => void; onVote: (nominee: VotingNominee) => void;
}) {
  const [index, setIndex] = useState(() => Math.max(0, nominees.findIndex((nominee) => nominee.id === startId)));
  const [shared, setShared] = useState(false);
  const [touchX, setTouchX] = useState<number | null>(null);
  const nominee = nominees[Math.min(index, nominees.length - 1)];
  const count = nominees.length;
  const go = (step: number) => { setShared(false); setIndex((current) => (current + step + count) % count); };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      if (event.key === "ArrowRight") go(1);
      if (event.key === "ArrowLeft") go(-1);
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = ""; };
  });
  const tally = tallies?.items.find((item) => item.nominee_id === nominee.id);
  const label = nomineeLabel(nominee);
  const mine = votedFor === nominee.id;
  const share = async () => {
    const url = `${window.location.origin}${window.location.pathname}?category=${encodeURIComponent(category.id)}`;
    try { if (navigator.share) await navigator.share({ title: `Vote for ${label}`, text: `${label} · ${category.name}`, url }); else { await navigator.clipboard.writeText(url); setShared(true); } } catch { /* dismissed */ }
  };
  return <div className="kv-backdrop" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    <section role="dialog" aria-modal="true" aria-labelledby="nominee-title" className="kv-nominee"
      onTouchStart={(event) => setTouchX(event.touches[0].clientX)}
      onTouchEnd={(event) => { if (touchX === null) return; const dx = event.changedTouches[0].clientX - touchX; if (Math.abs(dx) > 50 && count > 1) go(dx < 0 ? 1 : -1); setTouchX(null); }}>
      <div className="kv-nominee-photo">
        <NomineePhoto key={nominee.id} nominee={nominee} sizes="(max-width: 640px) 100vw, 480px" className="kv-photo" />
        <button type="button" className="kv-nominee-close" aria-label="Close" onClick={onClose}><Icon name="close" /></button>
        <div className="kv-nominee-caption">
          <p>{category.name}</p>
          <h2 id="nominee-title">{nominee.work_title ? <>{nominee.work_title}<span>{nominee.name}</span></> : nominee.name}</h2>
          {mine && <span className="kv-nominee-voted"><Icon name="check" />Your vote</span>}
        </div>
      </div>
      <div className="kv-nominee-body">
        {nominee.bio && <p className="kv-nominee-bio"><MarkdownInline text={nominee.bio} /></p>}
        {filledLinks(nominee.links).length > 0 && <ul className="kv-nominee-links" aria-label={`${nominee.name} online`}>{filledLinks(nominee.links).map((link) => <li key={link.key}>
          <a href={link.href} target="_blank" rel="noopener noreferrer" aria-label={`${nominee.name} on ${link.label}`} title={link.label} style={{ color: PLATFORM_COLOR[link.key] }}><PlatformIcon platform={link.key} /></a>
        </li>)}</ul>}
        {count > 1 && <div className="kv-nominee-nav">
          <button type="button" className="kv-nominee-arrow" aria-label="Previous nominee" onClick={() => go(-1)}><svg className="kv-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M15.4 7.4 14 6l-6 6 6 6 1.4-1.4L10.8 12z" /></svg></button>
          <div className="kv-nominee-dots" aria-label={`Nominee ${index + 1} of ${count}`} role="img">{nominees.map((item, i) => <span key={item.id} className={i === index ? "is-current" : undefined} />)}</div>
          <button type="button" className="kv-nominee-arrow" aria-label="Next nominee" onClick={() => go(1)}><svg className="kv-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M8.6 16.6 10 18l6-6-6-6-1.4 1.4 4.6 4.6z" /></svg></button>
        </div>}
        <div className="kv-nominee-actions">
          {canVote && !hasVoted ? <button type="button" className="kv-nominee-vote" onClick={() => onVote(nominee)}>Vote for {nominee.work_title ?? nominee.name}</button>
            : tally ? <p className="kv-nominee-stats"><svg className="kv-icon" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M5 9h3v11H5zm5.5-5h3v16h-3zM16 13h3v7h-3z" /></svg><strong>{tally.votes.toLocaleString()}</strong> {tally.votes === 1 ? "vote" : "votes"}<span>{Math.round(tally.percentage)}%</span></p>
            : <p className="kv-nominee-stats">{hasVoted ? "You have voted in this category" : "Vote counts are not public"}</p>}
          <button type="button" className="kv-nominee-share" aria-label={shared ? "Link copied" : `Share ${label}`} title={shared ? "Link copied" : "Share"} onClick={() => void share()}><Icon name={shared ? "check" : "share"} /></button>
        </div>
      </div>
    </section>
  </div>;
}

function CategorySection({ category, nominees, eligibility, signedIn, canVote, busy, clock, tallies, showShares, confirmation, failed, search, onVote, onDetails, onSignIn, onSignOut, state }: {
  category: VotingCategory; nominees: UseQueryResult<VotingNominee[]>; eligibility?: UseQueryResult<Eligibility>; signedIn: boolean; canVote: boolean; busy: boolean; clock: number;
  tallies?: VoteTally; showShares: boolean; confirmation: Confirmation | null; failed: boolean; search: string; state: State;
  onVote: (selection: Omit<Selection, "key">) => void; onDetails: (nominee: VotingNominee, category: VotingCategory) => void; onSignIn: () => void; onSignOut: () => void;
}) {
  const [shared, setShared] = useState(false);
  const voted = eligibility?.data?.reason === "cooldown";
  const blocked = signedIn && (!eligibility?.data || !eligibility.data.can_vote);
  const locked = !canVote || blocked || busy;
  const rows = (nominees.data ?? []).filter((nominee) => !search || nomineeLabel(nominee).toLowerCase().includes(search));
  const categoryVotes = tallies?.items.filter((item) => item.category_id === category.id).reduce((sum, item) => sum + item.votes, 0) ?? 0;
  if (search && nominees.data && rows.length === 0) return null;
  const share = async () => {
    const url = `${window.location.origin}${window.location.pathname}?category=${encodeURIComponent(category.id)}`;
    try { if (navigator.share) await navigator.share({ title: category.name, url }); else await navigator.clipboard.writeText(url); setShared(true); setTimeout(() => setShared(false), 2500); } catch { /* user dismissed the share sheet */ }
  };
  return <section className="kv-category" id={`category-${category.id}`} aria-labelledby={`category-title-${category.id}`}>
    <div className="kv-category-head">
      <h2 id={`category-title-${category.id}`} className="kv-pill-heading">{category.name}</h2>
      {signedIn && eligibility?.data && <span className={`kv-badge${voted ? " is-voted" : eligibility.data.can_vote ? " is-ready" : ""}`}>{voted ? "Voted ✓" : eligibility.data.can_vote ? "Not voted yet" : "Unavailable"}</span>}
    </div>
    {category.description && <p className="kv-category-description">{category.description}</p>}
    {signedIn && eligibility?.data && !eligibility.data.can_vote && state === "open" && <p className="kv-note">{reasonFor(eligibility.data, clock)}</p>}
    {signedIn && eligibility?.isError && <StatePanel kind="error">Your eligibility could not be checked. Try again before submitting a vote.</StatePanel>}
    {nominees.isPending && <p className="kv-note">Loading nominees…</p>}
    {nominees.isError && <StatePanel kind="error">Nominees could not be loaded.</StatePanel>}
    {nominees.data && nominees.data.length === 0 && <p className="kv-empty">No active nominees are available for this category.</p>}
    {rows.length > 0 && <ul className="kv-grid" aria-label={`Nominees in ${category.name}`}>
      {rows.map((nominee) => {
        const tally = showShares ? tallies?.items.find((item) => item.nominee_id === nominee.id) : undefined;
        const pct = tally ? Math.round(tally.percentage) : 0;
        const label = nomineeLabel(nominee);
        const mine = confirmation?.nominee_id === nominee.id;
        const vote = () => onVote({ category: category.id, nominee: nominee.id, categoryName: category.name, nomineeName: label });
        return <li key={nominee.id} className={`kv-card${mine ? " is-voted" : ""}`}>
          <button type="button" className="kv-card-photo" onClick={() => onDetails(nominee, category)} aria-label={`About ${label}`}>
            <NomineePhoto nominee={nominee} sizes="(max-width: 640px) 112px, 280px" className="kv-photo" />
          </button>
          <div className="kv-card-body">
            <h3 className="kv-card-title">{nominee.work_title ? <><strong>{nominee.work_title}</strong><span>{nominee.name}</span></> : <strong>{nominee.name}</strong>}</h3>
            <button type="button" className={`kv-vote-bar${mine || (canVote && !blocked) ? " has-label" : ""}`} disabled={locked} onClick={vote} aria-label={mine ? `Voted for ${label}` : `Vote for ${label} in ${category.name}`}>
              {tally && pct > 0 && <span className="kv-vote-fill" style={{ width: `${pct}%` }} aria-hidden="true" />}
              {mine ? <span className="kv-vote-label">Voted <Icon name="check" /></span> : canVote && !blocked ? <span className="kv-vote-label">Vote</span> : null}
              {tally ? <span className="kv-vote-share" title={`${tally.votes.toLocaleString()} votes`}>{pct}%</span> : <span className="kv-vote-share">{mine ? "Recorded" : "—"}</span>}
            </button>
          </div>
        </li>;
      })}
    </ul>}
    {failed && <StatePanel kind="error">Your vote could not be submitted. Eligibility is checked again by the server; refresh the page and try again.</StatePanel>}
    {confirmation && <p className="kv-confirmed" role="status"><strong>Vote recorded.</strong> Your vote for {confirmation.nominee} in {confirmation.category} was recorded at {eatDate(confirmation.cast_at_utc)}.</p>}
    <div className="kv-chips">
      <button type="button" className="kv-chip" onClick={() => void share()}><Icon name="share" />{shared ? "Link copied" : "Share"}</button>
      {state === "closed" ? <span className="kv-chip"><Icon name="lock" />Closed</span> : signedIn ? <button type="button" className="kv-chip" onClick={onSignOut}><Icon name="logout" />Sign out</button> : canVote ? <button type="button" className="kv-chip" onClick={onSignIn}><Icon name="login" />Sign in</button> : null}
      {showShares && <span className="kv-chip">{categoryVotes.toLocaleString()} {categoryVotes === 1 ? "vote" : "votes"}</span>}
    </div>
  </section>;
}

/** The ballot for one vote page (`slug`), or for the backend's default page when no slug is given. */
export function VotingPageContent({ slug }: { slug?: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const params = useSearchParams();
  const signinError = params.get("signin");
  const [filter, setFilter] = useState(params.get("category") ?? "all");
  const [search, setSearch] = useState("");
  const [menuOpen, setMenuOpen] = useState(false);
  const [noticeHidden, setNoticeHidden] = useState(false);
  const [bannerHidden, setBannerHidden] = useState(false);
  const [signInOpen, setSignInOpen] = useState(false);
  const [details, setDetails] = useState<{ categoryId: string; nomineeId: string } | null>(null);
  const [pending, setPending] = useState<Omit<Selection, "key"> | null>(null);
  const [retryKey, setRetryKey] = useState<Selection | null>(null);
  const [confirmations, setConfirmations] = useState<Record<string, Confirmation>>({});
  const embedded = useSyncExternalStore(() => () => {}, inAppBrowser, () => false);
  const clock = useSyncExternalStore(subscribeClock, getClock, () => 0);

  const status = useQuery({ queryKey: ["voting", "status", slug ?? "default"], queryFn: () => votingAPI.status(slug), retry: false, refetchInterval: 30_000 });
  const me = useQuery({ queryKey: ["voting", "me"], queryFn: votingAPI.me, retry: false });
  const categories = useQuery({ queryKey: ["voting", "categories", slug ?? "default"], queryFn: () => votingAPI.categories(slug), retry: false, enabled: status.data?.available === true });
  const list = useMemo(() => categories.data ?? [], [categories.data]);
  const nominees = useQueries({ queries: list.map((category) => ({ queryKey: ["voting", "nominees", category.id], queryFn: () => votingAPI.nominees(category.id), retry: false })) });
  const eligibility = useQueries({ queries: list.map((category) => ({ queryKey: ["voting", "eligibility", category.id, me.data?.id], queryFn: () => votingAPI.eligibility(category.id), retry: false, enabled: Boolean(me.data), refetchInterval: 30_000 })) });
  const editionId = status.data?.edition_id;
  const showResults = status.data?.show_public_results === true;
  const talliesKey = ["voting", "tallies", editionId];
  const tallies = useQuery({ queryKey: talliesKey, queryFn: () => votingAPI.tallies(editionId!), enabled: Boolean(editionId) && showResults, retry: false, refetchInterval: (query) => (query.state.data?.frozen ? false : 30_000) });

  // Live provisional results over SSE; polling above remains the fallback.
  useEffect(() => {
    if (!editionId || !showResults || typeof EventSource === "undefined") return;
    const streamURL = votingAPI.tallyStreamURL(editionId);
    if (!streamURL) return;
    const source = new EventSource(streamURL);
    source.addEventListener("tallies", (event) => {
      try { queryClient.setQueryData(["voting", "tallies", editionId], JSON.parse((event as MessageEvent<string>).data) as VoteTally); } catch { /* ignore malformed frames */ }
    });
    return () => source.close();
  }, [editionId, showResults, queryClient]);

  // When a cooldown runs out, ask the server again rather than trusting this device's clock.
  useEffect(() => {
    if (clock <= 0) return;
    eligibility.forEach((query) => {
      const deadline = query.data?.deadline_ms;
      // Only answers fetched before the deadline are stale; this cannot loop on a fresh answer.
      if (query.data && !query.data.can_vote && deadline && clock >= deadline && query.dataUpdatedAt < deadline && !query.isFetching) void query.refetch();
    });
  }, [clock, eligibility]);

  const refetchEligibility = (categoryId: string) => eligibility[list.findIndex((item) => item.id === categoryId)]?.refetch();
  const castVote = useMutation({
    mutationFn: (selection: Selection) => votingAPI.cast(selection.category, selection.nominee, selection.key),
    onSuccess: async (result, selection) => {
      const fallback: Confirmation = { ...result, category: selection.categoryName ?? "this category", nominee: selection.nomineeName ?? "your selection", nominee_id: selection.nominee };
      setConfirmations((current) => ({ ...current, [selection.category]: fallback }));
      setRetryKey(null);
      try {
        const server = await votingAPI.confirmation(result.vote_id);
        setConfirmations((current) => ({ ...current, [selection.category]: { ...server, nominee_id: server.nominee_id ?? selection.nominee } }));
      } catch { /* the vote response already confirms the submission */ }
      await Promise.all([refetchEligibility(selection.category), showResults ? tallies.refetch() : undefined]);
    },
    onError: async (_error, selection) => { await refetchEligibility(selection.category); },
  });
  const signOut = useMutation({ mutationFn: votingAPI.logout, onSettled: () => { setConfirmations({}); void queryClient.invalidateQueries({ queryKey: ["voting", "me"] }); } });

  // Resume a vote chosen before the Google round trip.
  useEffect(() => {
    if (!me.data || !status.data) return;
    const raw = sessionStorage.getItem("kea-pending-vote");
    if (!raw) return;
    sessionStorage.removeItem("kea-pending-vote");
    try { const saved = JSON.parse(raw) as Selection; if (saved.category && saved.nominee && saved.key && status.data.state === "open") castVote.mutate(saved); } catch { /* discard */ }
  }, [me.data, status.data, castVote]);
  useEffect(() => { if (status.data?.state === "closed" && !status.data.show_vote_page_when_closed) router.replace("/awards?notice=voting-closed"); }, [router, status.data?.state, status.data?.show_vote_page_when_closed]);

  if (status.isPending) return <main className="kv-board"><StatePanel>Checking voting status…</StatePanel></main>;
  if (status.isError) return <main className="kv-board"><StatePanel kind="error">Voting status is temporarily unavailable. Please try again later.</StatePanel></main>;
  if (!status.data.available) return <main className="kv-board"><StatePanel>{slug ? "This vote page does not exist or is not public yet." : "Voting is not available yet. Please check back when an edition is announced."}</StatePanel></main>;
  const data = status.data;
  const state = data.state;
  if (state === "closed" && !data.show_vote_page_when_closed) return <main className="kv-board"><StatePanel>Voting has closed. Thank you for taking part. Returning to the Awards page…</StatePanel></main>;
  // Closed: a page of its own that thanks the visitor, instead of the voting board.
  if (state === "closed") return <ClosedVotePage data={data} />;

  const signedIn = Boolean(me.data);
  const googleReady = data.google_sign_in_available !== false;
  const canVote = state === "open" && (signedIn || googleReady);
  const totalVotes = tallies.data?.items.reduce((sum, item) => sum + item.votes, 0) ?? 0;
  const votedCount = eligibility.filter((query) => query.data?.reason === "cooldown").length;
  const nextEligible = eligibility.map((query) => query.data?.deadline_ms).filter((value): value is number => Boolean(value)).sort((a, b) => a - b)[0];
  const visible = list.filter((category) => filter === "all" || category.id === filter);
  const query = search.trim().toLowerCase();
  const heading = state === "open" ? "Voting is open" : state === "paused" ? "Voting is paused" : state === "scheduled" ? "Voting has not opened" : "Voting is closed";
  const chooseFilter = (id: string) => {
    setFilter(id); setMenuOpen(false);
    window.history.replaceState(null, "", id === "all" ? window.location.pathname : `${window.location.pathname}?category=${encodeURIComponent(id)}`);
  };
  const requestVote = (selection: Omit<Selection, "key">) => { castVote.reset(); setPending(selection); };
  const confirmVote = () => {
    if (!pending) return;
    const same = retryKey?.category === pending.category && retryKey.nominee === pending.nominee;
    const selection: Selection = { ...pending, key: same ? retryKey.key : crypto.randomUUID() };
    setRetryKey(selection); setPending(null);
    if (!me.data) { sessionStorage.setItem("kea-pending-vote", JSON.stringify(selection)); window.location.assign(votingAPI.googleStartURL(window.location.pathname)); return; }
    castVote.mutate(selection);
  };
  const filterName = filter === "all" ? "Categories" : list.find((category) => category.id === filter)?.name ?? "Categories";
  // The API sends the browser back with ?signin=<reason> when Google sign-in does not finish.
  const signInFailed: Record<string, string> = {
    cancelled: "Sign-in was cancelled. Choose Sign in whenever you are ready to vote.",
    expired: "That sign-in took too long or was already used. Please sign in again.",
    failed: "Google sign-in did not complete. Please try again.",
    unverified: "Your Google email address must be verified before you can vote.",
    blocked: "This voter account cannot vote.",
    unavailable: "Google sign-in is not available right now. Please try again in a few minutes.",
  };

  const statusLine = state === "scheduled" ? (data.voting_opens_at_utc ? `Opens ${eatDate(data.voting_opens_at_utc)}` : "Opening date to be announced") : (data.voting_closes_at_utc ? `Closes ${eatDate(data.voting_closes_at_utc)}` : "Closing date to be announced");
  const bannerText = state === "open" ? (data.voting_closes_at_utc ? `Voting is open until ${eatDate(data.voting_closes_at_utc)}. Vote once in each category every 24 hours.` : "Voting is open. Vote once in each category every 24 hours.")
    : state === "paused" ? "Voting is paused by the organisers. Please check back soon."
    : state === "scheduled" ? (data.voting_opens_at_utc ? `Voting opens ${eatDate(data.voting_opens_at_utc)}.` : "The opening date will be announced soon.")
    : "Voting has closed. Thank you for taking part.";
  const allVoted = signedIn && list.length > 0 && votedCount === list.length;
  const notice: { icon: keyof typeof ICONS; title: React.ReactNode; lines: React.ReactNode[] } | null =
    state === "paused" ? { icon: "schedule", title: "Paused by the organisers", lines: ["Voting is paused. Your category cooldown continues during a pause."] }
    : state === "scheduled" ? { icon: "schedule", title: "Voting opens soon", lines: [data.voting_opens_at_utc ? `Voting opens ${eatDate(data.voting_opens_at_utc)}.` : "KEA will announce the opening date soon."] }
    : me.isPending ? null
    : me.isError && !(me.error instanceof VotingAPIError && me.error.status === 401) ? { icon: "refresh", title: "Sign-in status unavailable", lines: ["Your voter sign-in status could not be checked. Please try again later."] }
    : !signedIn && !googleReady ? { icon: "login", title: "Voting unlocks once Google sign-in is connected.", lines: ["Google voter sign-in is not configured for this preview yet. KEA voting rules require Google sign-in, so ballot submission is unavailable until the site administrator connects Google OAuth."] }
    : !signedIn ? { icon: "login", title: "Sign in with your Google account to vote", lines: [<>Tap Vote on any nominee, or <button type="button" className="kv-link" onClick={() => setSignInOpen(true)}>sign in now</button>. You can vote once in each category every 24 hours.</>] }
    : allVoted ? { icon: "refresh", title: "You have used your votes until the next day", lines: [<span key="t" className="kv-notice-time"><Icon name="schedule" />{countdownText(nextEligible, clock) ? `Come back in ${countdownText(nextEligible, clock).replace("next vote in ", "")} to vote again` : "Come back after 24 hours to vote again"}</span>, "Your Google account is how you see your votes."] }
    : { icon: "refresh", title: "Cast your vote in each category below", lines: [`${votedCount} of ${list.length} categories voted · one vote per category every 24 hours`] };

  const theme = data.theme;
  const themeStyle = theme ? {
    "--kv-text": theme.text_color, "--kv-theme-bg": theme.bg_color,
    background: theme.background === "none" ? theme.bg_color : `${backgroundCSS(theme.background)}, ${theme.bg_color}`,
  } as React.CSSProperties : undefined;
  return <div className={theme ? `kv-themed kv-tpl-${theme.template}` : undefined} style={themeStyle}>
    {!bannerHidden && <div className="kv-banner" role="region" aria-label="Announcement">
      <div className="kv-banner-inner">
        <p><Icon name="campaign" /><span>{bannerText}</span></p>
        <button type="button" className="kv-round-button" aria-label="Dismiss announcement" onClick={() => setBannerHidden(true)}><Icon name="close" /></button>
      </div>
    </div>}

    <main className="kv-board">
      <section className={`kv-hero${data.cover_url ? " has-cover" : ""}`} aria-labelledby="voting-title">
        {data.cover_url && <span className="kv-hero-cover" aria-hidden="true"><Image src={data.cover_url} alt="" fill unoptimized sizes="1160px" priority /></span>}
        <Link href="/" className="kv-hero-logo" aria-label="Koboko Entertainment Awards website"><Image src={data.logo_url || "/kea-logo.png"} width={198} height={104} alt="" priority unoptimized={Boolean(data.logo_url)} /></Link>
        <h1 id="voting-title">{data.name ?? "Koboko Entertainment Awards"}</h1>
        <p className="kv-hero-description">{data.description || "Vote for your favourites in the Koboko Entertainment Awards. Pick your favourite in each category and help crown this year's winners."}</p>
        <p className="kv-hero-meta">
          <span className="kv-tag"><span className={`kv-tag-dot${state === "open" ? " is-open" : ""}`} aria-hidden="true" />{heading}</span>
          <span className="kv-tag">{statusLine}</span>
          {showResults && <span className="kv-tag">{totalVotes.toLocaleString()} total votes</span>}
          {me.isPending ? null : signedIn ? <span className="kv-tag"><Icon name="check" />Signed in with Google</span> : googleReady ? <button type="button" className="kv-tag" onClick={() => setSignInOpen(true)}><Icon name="login" />Sign in</button> : null}
        </p>
      </section>

      {signinError && !signedIn && signInFailed[signinError] && <StatePanel kind={signinError === "cancelled" ? "info" : "error"}>{signInFailed[signinError]}</StatePanel>}

      {list.length > 0 && <div className="kv-search">
        <label className="kv-search-field"><Icon name="search" /><span className="sr-only">Find a nominee</span><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find a nominee" /></label>
        <button type="button" className="kv-filter" aria-expanded={menuOpen} aria-controls="kv-filter-menu" onClick={() => setMenuOpen((open) => !open)}><Icon name="tune" /><span>{filterName}</span></button>
        {menuOpen && <nav id="kv-filter-menu" className="kv-filter-menu" aria-label="Voting categories">
          <button type="button" aria-current={filter === "all" ? "true" : undefined} onClick={() => chooseFilter("all")}>All categories</button>
          {list.map((category, index) => {
            const voted = eligibility[index]?.data?.reason === "cooldown";
            return <button type="button" key={category.id} aria-current={filter === category.id ? "true" : undefined} onClick={() => chooseFilter(category.id)}>{category.name}{voted && <span> · Voted ✓</span>}</button>;
          })}
        </nav>}
      </div>}

      {!noticeHidden && notice && <section className="kv-notice" aria-live="polite">
        <div className="kv-notice-main">
          <span className="kv-notice-icon"><Icon name={notice.icon} /></span>
          <div className="kv-notice-copy"><p className="kv-notice-title">{notice.title}</p>{notice.lines.map((line, index) => <p key={index}>{line}</p>)}</div>
        </div>
        <button type="button" className="kv-round-button" aria-label="Dismiss notice" onClick={() => setNoticeHidden(true)}><Icon name="close" /></button>
      </section>}

    {categories.isPending && <StatePanel>Loading categories…</StatePanel>}
    {categories.isError && <StatePanel kind="error">Voting categories could not be loaded.</StatePanel>}
    {categories.data && categories.data.length === 0 && <StatePanel>No voting categories are available.</StatePanel>}
    {list.map((category, index) => visible.includes(category) && <CategorySection key={category.id} category={category} nominees={nominees[index]} eligibility={eligibility[index]} signedIn={signedIn} canVote={canVote} busy={me.isPending || castVote.isPending} clock={clock}
      tallies={tallies.data} showShares={showResults && Boolean(tallies.data)} confirmation={confirmations[category.id] ?? null} failed={castVote.isError && castVote.variables?.category === category.id} search={query} state={state}
      onVote={requestVote} onDetails={(nominee, cat) => setDetails({ categoryId: cat.id, nomineeId: nominee.id })} onSignIn={() => setSignInOpen(true)} onSignOut={() => signOut.mutate()} />)}
    {query && list.length > 0 && nominees.every((result) => result.data) && !list.some((category, index) => visible.includes(category) && nominees[index].data!.some((nominee) => nomineeLabel(nominee).toLowerCase().includes(query))) && <div className="kv-empty-card"><h2>No matching nominees</h2><p>Try clearing your search or switching back to all categories.</p></div>}

      {editionId && <SponsorsFooter editionId={editionId} editionName={data.name} />}
      <p className="kv-site-footer"><span>© Koboko Entertainment Awards</span><Link href="/">Back to the KEA website</Link></p>
    </main>

    {pending && <div className="kv-backdrop"><section role="dialog" aria-modal="true" aria-labelledby="vote-confirm-title" className="kv-dialog">
      <h2 id="vote-confirm-title">Confirm your vote</h2>
      <p>You are voting for <strong>{pending.nomineeName}</strong> in <strong>{pending.categoryName}</strong>. You can vote once in this category every 24 hours.</p>
      {!me.data && <p>You will continue with Google to verify your account, then your vote is submitted.</p>}
      {embedded && !me.data && <p>Google sign-in may not work in this in-app browser. Open this page in Chrome or your browser to continue.</p>}
      <div className="kv-dialog-actions"><button className="kv-button-light" type="button" onClick={() => setPending(null)}>Cancel</button><button className="kv-button-gold" type="button" disabled={castVote.isPending} onClick={confirmVote}>{me.data ? "Confirm vote" : "Continue with Google"}</button></div>
    </section></div>}

    {signInOpen && <div className="kv-backdrop"><section role="dialog" aria-modal="true" aria-labelledby="signin-title" className="kv-dialog">
      <h2 id="signin-title">Sign in to vote</h2>
      <p>KEA uses your verified Google account to keep one vote per category every 24 hours. We only receive your email address.</p>
      {embedded ? <><p>Google sign-in may not work in this in-app browser. Open this page in Chrome or your browser.</p><button className="kv-button-light" type="button" onClick={() => void navigator.clipboard?.writeText(window.location.href)}>Copy voting page link</button></> : null}
      <div className="kv-dialog-actions"><button className="kv-button-light" type="button" onClick={() => setSignInOpen(false)}>Not now</button><a className="kv-button-gold" href={votingAPI.googleStartURL(typeof window === "undefined" ? "/vote" : window.location.pathname)}>Continue with Google</a></div>
    </section></div>}

    {details && (() => {
      const index = list.findIndex((category) => category.id === details.categoryId);
      const category = list[index];
      const rows = nominees[index]?.data ?? [];
      if (!category || !rows.length) return null;
      const categoryEligibility = eligibility[index]?.data;
      const blocked = signedIn && (!categoryEligibility || !categoryEligibility.can_vote);
      return <NomineeModal category={category} nominees={rows} startId={details.nomineeId} tallies={showResults ? tallies.data : undefined}
        votedFor={confirmations[category.id]?.nominee_id} hasVoted={categoryEligibility?.reason === "cooldown"} canVote={canVote && !blocked && !castVote.isPending}
        onClose={() => setDetails(null)} onVote={(nominee) => { setDetails(null); requestVote({ category: category.id, nominee: nominee.id, categoryName: category.name, nomineeName: nomineeLabel(nominee) }); }} />;
    })()}
  </div>;
}

const STATE_LABEL: Record<VotingStatus["state"], string> = { open: "Voting open", paused: "Paused", scheduled: "Opens soon", closed: "Closed", unavailable: "Unavailable" };

/** /vote: the list of vote pages when there are several, otherwise the default ballot. */
export function VotePagesOrBallot() {
  const pages = useQuery({ queryKey: ["voting", "pages"], queryFn: votingAPI.pages, retry: false });
  if (pages.isPending) return <main className="kv-board"><StatePanel>Loading voting information…</StatePanel></main>;
  const list = pages.data ?? [];
  if (list.length <= 1) return <VotingPageContent slug={list[0]?.slug} />;
  return <main className="kv-board">
    <section className="kv-hero" aria-labelledby="vote-pages-title">
      <Link href="/" className="kv-hero-logo" aria-label="Koboko Entertainment Awards website"><Image src="/kea-logo.png" width={198} height={104} alt="" priority /></Link>
      <h1 id="vote-pages-title">Choose a vote page</h1>
      <p className="kv-hero-description">KEA is running more than one vote. Pick the one you want to take part in.</p>
    </section>
    <ul className="kv-pages">
      {list.map((page) => <li key={page.slug}>
        <Link className="kv-page-card" href={`/vote/${encodeURIComponent(page.slug)}`}>
          <span className="kv-page-logo"><Image src={page.logo_url || "/kea-logo.png"} alt="" fill unoptimized sizes="64px" /></span>
          <span className="kv-page-copy"><strong>{page.name}</strong>{page.description && <span>{page.description}</span>}</span>
          <span className={`kv-page-state${page.state === "open" ? " is-open" : ""}`}>{STATE_LABEL[page.state]}</span>
        </Link>
      </li>)}
    </ul>
    <p className="kv-site-footer"><span>© Koboko Entertainment Awards</span><Link href="/">Back to the KEA website</Link></p>
  </main>;
}

/** Shown instead of the voting board once voting has closed: thanks the visitor and points them to the rest of the site. */
function ClosedVotePage({ data }: { data: VotingStatus }) {
  const name = data.name ?? "Koboko Entertainment Awards";
  // Organisers can close voting early: name the closing date only once it has passed.
  const [now] = useState(() => Date.now());
  const ended = Boolean(data.voting_closes_at_utc && Date.parse(data.voting_closes_at_utc) <= now);
  return <main className="kv-closed" aria-labelledby="kv-closed-title">
    <div className="kv-closed-inner">
      <Link href="/" className="kv-closed-logo" aria-label="Koboko Entertainment Awards website">
        <Image src={data.logo_url || "/kea-logo.png"} width={198} height={104} alt="" priority unoptimized={Boolean(data.logo_url)} />
      </Link>
      <p className="kv-closed-eyebrow">{name}</p>
      <h1 id="kv-closed-title">Voting has closed</h1>
      <p className="kv-closed-lead">Thank you for visiting.{ended ? ` Voting ended on ${eatDate(data.voting_closes_at_utc!)}.` : ""} We are grateful to everyone who voted and supported the nominees.</p>
      <p>There is still plenty to discover. Meet the nominees, catch up on the latest news, and relive the best moments from KEA.</p>
      <Link href="/" className="kv-closed-primary">Explore the KEA website</Link>
      <nav className="kv-closed-links" aria-label="Explore KEA">
        <Link href="/nominees">Nominees</Link><Link href="/awards">Awards</Link><Link href="/stories">News &amp; stories</Link><Link href="/gallery">Gallery</Link><Link href="/events">Events</Link>
      </nav>
    </div>
    <p className="kv-closed-footer">© Koboko Entertainment Awards</p>
  </main>;
}
