"use client";

import Image from "next/image";
import Link from "next/link";
import { VotingInfoLink } from "@/components/voting-info-link";
import { SponsorLogo } from "@/components/sponsor-logo";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { getPlainText, publicAPI, type PublicEdition, type PublicSponsor } from "@/lib/public-api";
import { StatePanel } from "@/components/public-shell";
import { defaultFAQs } from "@/lib/default-content";
import { StoryTile, usePublishedStories } from "@/components/stories";
import { Markdown } from "@/components/markdown";

const queryOptions = { retry: false, staleTime: 30_000 } as const;

function useEditions() {
  return useQuery({ queryKey: ["public", "editions"], queryFn: publicAPI.editions, ...queryOptions });
}

function QueryState({ pending, error, empty }: { pending: boolean; error?: Error | null; empty?: string }) {
  if (pending) return <StatePanel>Loading published information…</StatePanel>;
  if (error) return <StatePanel kind="error">Published information is temporarily unavailable. Please try again later.</StatePanel>;
  return empty ? <StatePanel>{empty}</StatePanel> : null;
}

function activeEdition(editions: PublicEdition[] | undefined) {
  return editions?.find((edition) => edition.status === "active");
}

export function HomeJournalSection() {
  const { stories, pending, error, noEdition } = usePublishedStories();
  return (
      <section className="journal-section" id="journal" aria-labelledby="journal-title">
        <div className="editorial-section-heading"><div><h2 id="journal-title">Stories</h2></div>{stories && stories.length > 0 && <Link className="text-link journal-all-link" href="/stories">All stories</Link>}</div>
        {stories?.length
          ? <ul className="story-tiles">{stories.slice(0, 4).map((article) => <StoryTile key={article.slug} article={article} />)}</ul>
          : <QueryState pending={pending} error={error} empty={noEdition || stories ? "Published stories will appear here." : undefined}/>}
      </section>
  );
}

function PartnerMarqueeGroup({ sponsors, editionLabel }: { sponsors: PublicSponsor[]; editionLabel: string }) {
  return (
    <div className="partner-marquee-group" aria-hidden="true">
      {Array.from({ length: 3 }, (_, copy) => (
        <span className="partner-marquee-unit" key={copy}>
          <span className="marquee-title">{editionLabel}</span>
          {sponsors.map((sponsor) => sponsor.logo_url
            ? <SponsorLogo key={sponsor.id} src={sponsor.logo_url} alt="" className="marquee-logo-admin" />
            : <span className="marquee-admin-name" key={sponsor.id}>{sponsor.name}</span>)}
        </span>
      ))}
    </div>
  );
}

export function HomePartnerMarquee() {
  const editions = useEditions();
  const edition = activeEdition(editions.data);
  const sponsors = useQuery({ queryKey: ["public", "sponsors", edition?.id], queryFn: () => publicAPI.sponsors(edition!.id), enabled: Boolean(edition), ...queryOptions });
  const featuredSponsors = (sponsors.data ?? []).filter(isPartner);
  if (!edition || !featuredSponsors.length) return null;
  const editionLabel = edition.name.includes(String(edition.year)) ? edition.name : `${edition.name} ${edition.year}`;
  const sponsorWidth = 360 + featuredSponsors.length * 160;
  const duration = `${Math.max(44, Math.round((sponsorWidth * 3) / 38))}s`;
  const accessibleNames = [editionLabel, ...featuredSponsors.map((sponsor) => sponsor.name)];

  return (
    <div className="partner-marquee" role="img" aria-label={accessibleNames.join(", ")}>
      <div className="partner-marquee-track" style={{ "--marquee-duration": duration } as React.CSSProperties}>
        <PartnerMarqueeGroup sponsors={featuredSponsors} editionLabel={editionLabel} />
        <PartnerMarqueeGroup sponsors={featuredSponsors} editionLabel={editionLabel} />
      </div>
    </div>
  );
}

function safeWebsite(value?: string | null) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function SponsorMark({ sponsor }: { sponsor: PublicSponsor }) {
  const mark = sponsor.logo_url ? <span className="public-sponsor-logo-frame"><SponsorLogo src={sponsor.logo_url} alt={`${sponsor.name} logo`} className="sponsor-logo" /></span> : <span className="sponsor-name">{sponsor.name}</span>;
  const website = safeWebsite(sponsor.website_url);
  return website ? <a className="sponsor-link" href={website} target="_blank" rel="noopener noreferrer" title={`${sponsor.name} (opens in a new tab)`}>{mark}</a> : mark;
}

function isPartner(sponsor: PublicSponsor) {
  return Boolean(sponsor.level?.toLowerCase().includes("partner"));
}

function SponsorLogoRow({ id, label, items }: { id: string; label: string; items: PublicSponsor[] }) {
  if (!items.length) return null;
  return <div className="sponsor-group" aria-labelledby={id}>
    <h3 className="sponsor-group-label" id={id}>{label}</h3>
    <ul className="sponsor-row">{items.map((sponsor) => <li className="sponsor-item" key={sponsor.id}><SponsorMark sponsor={sponsor} /></li>)}</ul>
  </div>;
}

export function PublicSponsorStrip() {
  // Every visible sponsor, whether or not it is on a vote page.
  const sponsors = useQuery({ queryKey: ["public", "sponsors", "all"], queryFn: publicAPI.allSponsors, ...queryOptions });
  const published = sponsors.data ?? [];
  const partners = published.filter(isPartner);
  const sponsorItems = published.filter((sponsor) => !isPartner(sponsor));
  const emptyMessage = "Partner logos will appear here once sponsors are published.";
  const isPending = sponsors.isPending;
  const hasError = Boolean(sponsors.error);
  return <section className="sponsor-section" aria-labelledby="sponsor-title">
    <div className="editorial-section-heading"><div><h2 id="sponsor-title">Partners &amp; sponsors</h2></div></div>
    {isPending ? <div className="sponsor-empty" role="status">Loading published partners…</div> : null}
    {hasError ? <div className="sponsor-empty" role="alert">Published partner information is temporarily unavailable.</div> : null}
    {published.length ? <div className="sponsor-groups">
      <SponsorLogoRow id="sponsor-partners-label" label="Partners" items={partners} />
      <SponsorLogoRow id="sponsor-sponsors-label" label="Sponsors" items={sponsorItems} />
    </div> : (!isPending && !hasError) ? <div className="sponsor-empty">{emptyMessage}</div> : null}
  </section>;
}

export function AwardsExplorer() {
  const editions = useEditions();
  const search = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const requestedID = search.get("edition");
  const edition = requestedID ? editions.data?.find((item) => item.id === requestedID) : activeEdition(editions.data);
  const invalidEdition = Boolean(requestedID && editions.data && !edition);
  const categories = useQuery({ queryKey: ["public", "categories", edition?.id], queryFn: () => publicAPI.categories(edition!.id), enabled: Boolean(edition), ...queryOptions });
  const nominees = useQuery({ queryKey: ["public", "nominees", edition?.id], queryFn: () => publicAPI.nominees(edition!.id), enabled: Boolean(edition), ...queryOptions });
  const winners = useQuery({ queryKey: ["public", "winners", edition?.id], queryFn: () => publicAPI.winners(edition!.id), enabled: Boolean(edition), ...queryOptions });

  function chooseEdition(id: string) {
    router.replace(id ? `${pathname}?edition=${encodeURIComponent(id)}` : pathname, { scroll: false });
  }

  function chooseYear(year: number) {
    const match = editions.data?.find((item) => item.year === year && item.status === "active") ?? editions.data?.find((item) => item.year === year);
    if (match) chooseEdition(match.id);
  }

  const editionYears = Array.from(new Set((editions.data ?? []).map((item) => item.year))).sort((a, b) => b - a);
  const displayedYears = editionYears;

  return (
    <section className="awards-explorer" aria-labelledby="awards-page-title">
      <div className="awards-page-heading"><p className="eyebrow">Koboko Entertainment Awards</p><h1 className="awards-page-title" id="awards-page-title">{edition ? `${edition.name} · ${edition.year}` : "Awards"}</h1><p className="awards-intro">Koboko&apos;s biggest night in entertainment, celebrating music, film, comedy, fashion and dance from Salia Musala: the Kakwa communities of Uganda, South Sudan and the DR Congo.</p></div>
      <div className="edition-year-tabs" id="editions" role="tablist" aria-label="Awards year">
        {displayedYears.map((year) => {
          const matchingEdition = editions.data?.find((item) => item.year === year && item.status === "active") ?? editions.data?.find((item) => item.year === year);
          const selected = Boolean(edition && edition.year === year);
          return matchingEdition ? <button key={year} type="button" role="tab" aria-selected={selected} onClick={() => chooseYear(year)}>{year}</button> : <span key={year} role="tab" aria-selected={selected} aria-disabled="true">{year}</span>;
        })}
      </div>
      {invalidEdition && <StatePanel>This edition is not available for public viewing.</StatePanel>}
      {!edition && !invalidEdition && <QueryState pending={editions.isPending} error={editions.error} empty="No public edition data is available yet."/>}
      {edition && <>
        <div className="edition-context"><p className="eyebrow">{edition.status === "archived" ? "Past edition" : "Current edition"}</p><h2>{edition.name} <span>{edition.year}</span></h2></div>
        {categories.isError || nominees.isError ? <StatePanel kind="error">Award information could not be loaded. Please try again later.</StatePanel> : null}
        {categories.isPending || nominees.isPending ? <StatePanel>Loading published categories…</StatePanel> : null}
        {categories.data && nominees.data && categories.data.length === 0 && <StatePanel>No published categories are available for this edition.</StatePanel>}
        {categories.data && nominees.data && categories.data.length > 0 && <>
          <dl className="awards-glance">
            <div><dt>Categories</dt><dd>{categories.data.length}</dd></div>
            <div><dt>Nominees</dt><dd>{nominees.data.length}</dd></div>
            <div><dt>Countries</dt><dd>3</dd></div>
            <div><dt>Genres</dt><dd>5</dd></div>
          </dl>
          <section className="awards-steps" aria-labelledby="awards-steps-title">
            <h2 id="awards-steps-title">How the awards work</h2>
            <ol>
              <li><strong>Nominations</strong><span>KEA confirms the nominees in each category.</span></li>
              <li><strong>Public voting</strong><span>Fans sign in with Google and vote once per category every 24 hours. Voting is free.</span></li>
              <li><strong>Review</strong><span>Voting closes, counts are frozen and KEA reviews the results.</span></li>
              <li><strong>Winners</strong><span>Confirmed winners are announced and published on this website.</span></li>
            </ol>
          </section>
          <section className="awards-categories" id="categories" aria-labelledby="awards-categories-title">
            <div className="awards-categories-head"><h2 id="awards-categories-title">Categories</h2><Link className="text-link" href={`/nominees?edition=${encodeURIComponent(edition.id)}`}>See all nominees</Link></div>
            <ul>{categories.data.map((category) => {
              const entries = nominees.data.filter((nominee) => nominee.category_id === category.id);
              const kind = category.nominee_kind === "song" ? "Song" : category.nominee_kind === "album" ? "Album" : "Artist";
              return <li key={category.id} id={`category-${category.id}`} className="awards-category-card">
                <div className="awards-category-faces" aria-hidden="true">{entries.slice(0, 4).map((nominee) => {
                  const image = nominee.images?.[0];
                  return <span key={nominee.id}>{image ? <Image src={image.url} alt="" fill unoptimized sizes="44px"/> : nominee.name.trim().charAt(0) || "K"}</span>;
                })}</div>
                <p className="awards-category-kind">{kind} · {entries.length} {entries.length === 1 ? "nominee" : "nominees"}</p>
                <h3>{category.name}</h3>
                {entries.length ? <p className="awards-category-names">{entries.slice(0, 3).map((nominee) => nominee.work_title || nominee.name).join(", ")}{entries.length > 3 ? ` and ${entries.length - 3} more` : ""}</p> : <p className="awards-category-names">Nominees will be announced soon.</p>}
                <Link className="awards-category-link" href={`/nominees?edition=${encodeURIComponent(edition.id)}&category=${encodeURIComponent(category.id)}`}>See nominees<span className="sr-only"> for {category.name}</span></Link>
              </li>;
            })}</ul>
          </section>
          <div className="awards-actions"><VotingInfoLink className="button button-red" openLabel="Vote now" /><Link className="text-link" href="/rules">Rules &amp; Guidelines</Link></div>
        </>}
        {winners.data?.published && winners.data.items.length > 0 ? <section className="published-winners" id="published-winners" aria-labelledby="published-winners-title"><p className="eyebrow">Official results</p><h2 id="published-winners-title">Confirmed winners</h2><div>{winners.data.items.map((winner) => <article key={winner.category_id}><span>{winner.category}</span><strong>{winner.nominee}</strong></article>)}</div></section> : <p className="results-note">Winner announcements follow staff review and publication.</p>}
      </>}
    </section>
  );
}

export function AboutFAQs() {
  const editions = useEditions();
  const edition = activeEdition(editions.data);
  const faqs = useQuery({ queryKey: ["public", "faqs", edition?.id], queryFn: () => publicAPI.faqs(edition!.id), enabled: Boolean(edition), ...queryOptions });
  if (editions.isPending || (edition && faqs.isPending)) return <QueryState pending error={null}/>;
  const list: { question: string; answer: unknown }[] = faqs.data?.length ? faqs.data : defaultFAQs;
  return <div className="faq-list">{list.map((faq, index) => <details key={`${faq.question}-${index}`}><summary>{faq.question}<span aria-hidden="true">＋</span></summary><Markdown text={getPlainText(faq.answer)} /></details>)}</div>;
}
