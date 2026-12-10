"use client";

import * as React from "react";
import Image from "next/image";
import Link from "next/link";
import { SponsorLogo } from "@/components/sponsor-logo";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { getPlainText, publicAPI, type PublicSiteContent } from "@/lib/public-api";
import { PageTitle, StatePanel } from "@/components/public-shell";
import { defaultFAQs, defaultPublicPages } from "@/lib/default-content";
import { Markdown, MarkdownInline } from "@/components/markdown";
import { looksLikeFileName } from "@/lib/file-name";

function useActiveEdition() {
  const editions = useQuery({ queryKey: ["public", "editions"], queryFn: publicAPI.editions, retry: false });
  return { ...editions, edition: editions.data?.find((item) => item.status === "active") ?? editions.data?.[0] };
}

function DirectoryState({ pending, error, children }: { pending: boolean; error: boolean; children: React.ReactNode }) {
  if (pending) return <StatePanel>Loading published information…</StatePanel>;
  if (error) return <StatePanel kind="error">This information is temporarily unavailable. Please try again later.</StatePanel>;
  return <>{children}</>;
}

export function CategoryDirectory() {
  const active = useActiveEdition();
  const categories = useQuery({ queryKey: ["public", "categories", active.edition?.id], queryFn: () => publicAPI.categories(active.edition!.id), enabled: Boolean(active.edition), retry: false });
  return <main className="directory-page"><PageTitle kicker="KEA Awards">Categories</PageTitle>
    <DirectoryState pending={active.isPending || (Boolean(active.edition) && categories.isPending)} error={active.isError || categories.isError}>
      {!active.edition ? <Placeholder title="Categories" /> : categories.data?.length ? <div className="directory-grid">{categories.data.map((category) => <article className="directory-card" key={category.id}>
        {category.image_url && <Image src={category.image_url} alt="" width={640} height={360} unoptimized />}
        <p className="eyebrow">{active.edition!.year} awards</p><h2>{category.name}</h2>{category.description && <p>{category.description}</p>}
        <Link href={`/nominees?edition=${encodeURIComponent(active.edition!.id)}#category-${category.id}`}>View nominees</Link>
      </article>)}</div> : <Placeholder title="Categories" />}
    </DirectoryState>
  </main>;
}

export function NomineeDirectory() {
  const active = useActiveEdition();
  const [editionID, setEditionID] = useEditionParam(active.edition?.id);
  const categories = useQuery({ queryKey: ["public", "categories", editionID], queryFn: () => publicAPI.categories(editionID), enabled: Boolean(editionID), retry: false });
  const nominees = useQuery({ queryKey: ["public", "nominees", editionID], queryFn: () => publicAPI.nominees(editionID), enabled: Boolean(editionID), retry: false });
  const requestedCategory = useSearchParams().get("category");
  const [filter, setFilter] = React.useState(requestedCategory || "all");
  const edition = active.data?.find((item) => item.id === editionID);
  const groups = (categories.data ?? []).map((category) => ({ category, entries: (nominees.data ?? []).filter((nominee) => nominee.category_id === category.id) })).filter((group) => group.entries.length > 0);
  const shown = filter === "all" ? groups : groups.filter((group) => group.category.id === filter);
  return <main className="directory-page nominees-page"><PageTitle kicker="KEA Awards">Nominees</PageTitle>
    <div className="nominees-intro">
      <p>{edition ? `The nominees for the ${edition.name}` : "The nominees for the Koboko Entertainment Awards"}, from the Kakwa communities of Uganda, South Sudan and the DR Congo. Open a category to see who is nominated.</p>
      {active.data && active.data.length > 1 && <div className="nominees-years" role="group" aria-label="Edition">{active.data.map((item) => <button type="button" key={item.id} aria-pressed={item.id === editionID} onClick={() => { setEditionID(item.id); setFilter("all"); }}>{item.year}</button>)}</div>}
    </div>
    <DirectoryState pending={active.isPending || (Boolean(editionID) && (categories.isPending || nominees.isPending))} error={active.isError || categories.isError || nominees.isError}>
      {!editionID || !groups.length ? <Placeholder title="Nominees" /> : <>
        <div className="nominees-filters" role="group" aria-label="Filter by category">
          <button type="button" aria-pressed={filter === "all"} onClick={() => setFilter("all")}>All categories</button>
          {groups.map(({ category }) => <button type="button" key={category.id} aria-pressed={filter === category.id} onClick={() => setFilter(category.id)}>{category.name}</button>)}
        </div>
        <div className="nominees-accordion">{shown.map(({ category, entries }, index) => <details key={category.id} id={`category-${category.id}`} open={filter !== "all" || index === 0}>
          <summary><span className="nominees-category-name">{category.name}</span><span className="nominees-count">{entries.length} {entries.length === 1 ? "nominee" : "nominees"}</span><span className="nominees-chevron" aria-hidden="true" /></summary>
          {category.description && <p className="nominees-category-copy">{category.description}</p>}
          <h3 className="nominees-label">Nominees</h3>
          <ul className="nominee-tiles">{entries.map((nominee) => {
            const image = nominee.images?.[0];
            const title = nominee.work_title || nominee.name;
            return <li key={nominee.id}><Link className="nominee-tile" href={`/nominees/${encodeURIComponent(nominee.id)}?edition=${encodeURIComponent(editionID)}`}>
              <span className="nominee-tile-photo">{image ? <Image src={image.url} alt="" fill sizes="(max-width: 760px) 33vw, 190px" unoptimized /> : <span aria-hidden="true">{nominee.name.trim().charAt(0) || "K"}</span>}</span>
              <strong>{title}</strong>
              {nominee.work_title && <span>{nominee.name}</span>}
            </Link></li>;
          })}</ul>
        </details>)}</div>
      </>}
    </DirectoryState>
  </main>;
}

// Keep a requested edition selection in the URL so profile links remain stable.
function useEditionParam(fallback?: string): [string, (value: string) => void] {
  const search = useSearchParams();
  const router = useRouter();
  return [search.get("edition") || fallback || "", (next) => router.replace(`?edition=${encodeURIComponent(next)}`, { scroll: false })];
}

export function PublishedResults() {
  const active = useActiveEdition();
  const results = useQuery({ queryKey: ["public", "winners", active.edition?.id], queryFn: () => publicAPI.winners(active.edition!.id), enabled: Boolean(active.edition), retry: false });
  return <main className="directory-page"><PageTitle kicker="KEA Awards">Results</PageTitle>
    <DirectoryState pending={active.isPending || (Boolean(active.edition) && results.isPending)} error={active.isError || results.isError}>
      {!active.edition ? <Placeholder title="Results" /> : results.data?.published ? <div className="directory-grid">{results.data.items.map((winner) => <article className="directory-card" key={`${winner.category_id}-${winner.nominee_id}`}><p className="eyebrow">{winner.category}</p><h2>{winner.nominee}</h2></article>)}</div> : <StatePanel>Results have not been published by KEA yet.</StatePanel>}
    </DirectoryState>
  </main>;
}

export function SponsorDirectory() {
  // Sponsors are listed whether or not they are on a vote page.
  const sponsors = useQuery({ queryKey: ["public", "sponsors", "all"], queryFn: publicAPI.allSponsors, retry: false });
  const published = sponsors.data ?? [];
  const partners = published.filter((item) => item.level?.toLowerCase().includes("partner"));
  const sponsorItems = published.filter((item) => !item.level?.toLowerCase().includes("partner"));
  const renderCards = (items: typeof published) => <div className="public-sponsor-grid">{items.map((sponsor) => <article className="public-sponsor-card" key={sponsor.id}>
    <div className="public-sponsor-card-mark">{sponsor.logo_url && <SponsorLogo src={sponsor.logo_url} alt={`${sponsor.name} logo`} />}</div>
    <div className="public-sponsor-card-copy"><p className="eyebrow">{sponsor.level || "KEA supporter"}</p><h3>{sponsor.name}</h3>{sponsor.description && <p>{sponsor.description}</p>}{sponsor.website_url && <a href={sponsor.website_url} target="_blank" rel="noopener noreferrer">Visit website <span aria-hidden="true">↗</span></a>}</div>
  </article>)}</div>;
  return <main className="directory-page sponsor-directory"><PageTitle kicker="With thanks">Sponsors &amp; partners</PageTitle>
    <DirectoryState pending={sponsors.isPending} error={sponsors.isError}>
      {!published.length ? <Placeholder title="Sponsors & partners" /> : <>
        {partners.length > 0 && <section className="public-sponsor-group" aria-labelledby="partners-heading"><div className="public-sponsor-group-heading"><p className="eyebrow">With thanks</p><h2 id="partners-heading">Partners</h2><p>Organizations working alongside KEA.</p></div>{renderCards(partners)}</section>}
        {sponsorItems.length > 0 && <section className="public-sponsor-group" aria-labelledby="sponsors-heading"><div className="public-sponsor-group-heading"><p className="eyebrow">Your support matters</p><h2 id="sponsors-heading">Sponsors</h2><p>Supporters helping make the awards possible.</p></div>{renderCards(sponsorItems)}</section>}
      </>}
    </DirectoryState>
  </main>;
}

export function FAQDirectory() {
  const active = useActiveEdition();
  const faqs = useQuery({ queryKey: ["public", "faqs", active.edition?.id], queryFn: () => publicAPI.faqs(active.edition!.id), enabled: Boolean(active.edition), retry: false });
  return <main className="directory-page"><PageTitle kicker="Help">Frequently asked questions</PageTitle>
    <DirectoryState pending={active.isPending || (Boolean(active.edition) && faqs.isPending)} error={active.isError || faqs.isError}>
      <div className="directory-copy">{(faqs.data?.length ? faqs.data as { question: string; answer: unknown }[] : defaultFAQs).map((faq, index) => <details className="directory-faq" key={`${faq.question}-${index}`}><summary>{faq.question}</summary><Markdown text={getPlainText(faq.answer)} /></details>)}</div>
    </DirectoryState>
  </main>;
}

export function EditablePublicPage({ contentKey, title, kicker }: { contentKey: string; title: string; kicker: string }) {
  const content = useQuery({ queryKey: ["public", "global-content"], queryFn: publicAPI.globalContent, retry: false });
  const entry: PublicSiteContent | undefined = content.data?.find((item) => item.content_key === contentKey);
  const fallback = defaultPublicPages[contentKey];
  const published = publishedPage(entry);
  const page = published ?? (fallback ? { title: fallback.title, intro: fallback.intro ?? "", body: fallback.body ?? "", items: (fallback.items ?? []) as Record<string, unknown>[] } : undefined);
  return <main className="directory-page"><PageTitle kicker={kicker}>{page?.title || title}</PageTitle>
    {content.isPending ? <StatePanel>Loading published information…</StatePanel> : !page ? <Placeholder title={title} /> : <>
      {page.intro && <p className="directory-intro"><MarkdownInline text={page.intro} /></p>}
      {page.items.length > 0 ? <div className="directory-grid">{page.items.map((item, index) => <article className="directory-card" key={`${getPlainText(item.title) || "item"}-${index}`}>
        {typeof item.image_url === "string" && item.image_url && <Image src={item.image_url} alt={getPlainText(item.alt_text) || getPlainText(item.title)} width={640} height={420} unoptimized />}
        <h2>{getPlainText(item.title) || title}</h2>{getPlainText(item.description) && <p><MarkdownInline text={getPlainText(item.description)} /></p>}
        {getPlainText(item.starts_at) && <p>{getPlainText(item.starts_at)}</p>}{getPlainText(item.venue) && <p>{getPlainText(item.venue)}</p>}
      </article>)}</div> : page.body ? <RichText text={page.body} /> : null}
    </>}
  </main>;
}

// Admin-published content wins unless it is empty or still an [EDIT IN ADMIN] draft.
function publishedPage(entry: PublicSiteContent | undefined) {
  if (!entry) return undefined;
  const sections = entry.body && typeof entry.body === "object" && !Array.isArray(entry.body) ? entry.body as Record<string, unknown> : {};
  const items = Array.isArray(sections.items) ? sections.items as Record<string, unknown>[] : [];
  const page = { title: getPlainText(entry.title), intro: getPlainText(sections.intro), body: getPlainText(sections.body), items };
  const text = [page.title, page.intro, page.body, ...items.map((item) => `${getPlainText(item.title)} ${getPlainText(item.description)}`)].join(" ");
  if (text.includes("[EDIT IN ADMIN]") || (!page.intro && !page.body && !items.length)) return undefined;
  return page;
}

/** Renders admin-written page text as Markdown: headings, lists, quotes, bold, italic and links. */
export function RichText({ text }: { text: string }) {
  return <Markdown className="directory-copy rich-text" text={text} />;
}

type GalleryPhoto = { src: string; alt: string; title: string; description: string };

/** The public gallery: a centred heading and an even grid of photos. Selecting a photo opens it full size. */
export function PublicGallery() {
  const content = useQuery({ queryKey: ["public", "global-content"], queryFn: publicAPI.globalContent, retry: false });
  const fallback = defaultPublicPages["public.gallery"];
  const published = publishedPage(content.data?.find((item) => item.content_key === "public.gallery"));
  const page = published ?? { title: fallback.title, intro: fallback.intro ?? "", items: (fallback.items ?? []) as Record<string, unknown>[] };
  // A title or alt text that is only a file name ("Screenshot 2026 12 09 at 12.27.59") is not shown.
  const caption = (value: unknown) => { const text = getPlainText(value); return looksLikeFileName(text) ? "" : text; };
  const photos: GalleryPhoto[] = page.items.flatMap((item, index) => typeof item.image_url === "string" && item.image_url
    ? [{ src: item.image_url, title: caption(item.title), description: caption(item.description), alt: caption(item.alt_text) || caption(item.title) || `Photo ${index + 1} from the Koboko Entertainment Awards` }] : []);
  const [open, setOpen] = React.useState<number | null>(null);
  const close = React.useCallback(() => setOpen(null), []);
  const step = React.useCallback((delta: number) => setOpen((i) => (i === null ? i : (i + delta + photos.length) % photos.length)), [photos.length]);
  React.useEffect(() => {
    if (open === null) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close(); else if (event.key === "ArrowRight") step(1); else if (event.key === "ArrowLeft") step(-1); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, close, step]);
  const current = open === null ? null : photos[open];
  return <main className="gallery-page">
    <header className="gallery-head">
      <h1>{page.title || "Gallery"}</h1>
      {page.intro && <p><MarkdownInline text={page.intro} /></p>}
    </header>
    {content.isPending ? <StatePanel>Loading the gallery…</StatePanel> : photos.length === 0 ? <Placeholder title="Gallery" /> :
      <ul className="gallery-grid">{photos.map((photo, index) => <li key={`${photo.src}-${index}`}>
        <button type="button" className="gallery-tile" onClick={() => setOpen(index)} aria-label={`Open photo: ${photo.alt}`}>
          <Image src={photo.src} alt={photo.alt} fill unoptimized sizes="(max-width: 700px) 50vw, (max-width: 1100px) 33vw, 25vw" />
        </button>
      </li>)}</ul>}
    {current && <div className="gallery-lightbox" role="dialog" aria-modal="true" aria-label={current.title || current.alt} onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <figure>
        {/* eslint-disable-next-line @next/next/no-img-element -- full-size photo at its own proportions */}
        <img src={current.src} alt={current.alt} />
        {(current.title || current.description) && <figcaption>{current.title && <strong>{current.title}</strong>}{current.description && <span><MarkdownInline text={current.description} /></span>}</figcaption>}
      </figure>
      <button type="button" className="gallery-lightbox-close" aria-label="Close photo" onClick={close} autoFocus>×</button>
      {photos.length > 1 && <>
        <button type="button" className="gallery-lightbox-prev" aria-label="Previous photo" onClick={() => step(-1)}>‹</button>
        <button type="button" className="gallery-lightbox-next" aria-label="Next photo" onClick={() => step(1)}>›</button>
      </>}
    </div>}
  </main>;
}

function Placeholder({ title }: { title: string }) {
  return <StatePanel>{title} will be published here soon. Follow the KEA WhatsApp channel for the latest updates.</StatePanel>;
}
