"use client";

import "./newspaper.css";
import Image from "next/image";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { getPlainText, publicAPI, type PublicArticle } from "@/lib/public-api";
import { StatePanel } from "@/components/public-shell";
import { Markdown, MarkdownInline } from "@/components/markdown";

const queryOptions = { retry: false, staleTime: 30_000 } as const;

/** Lead story text shown on the front page before "Continue reading". */
const LEAD_PREVIEW_CHARS = 900;
/** Stories stacked in the sidebar; any further ones go in the row below. */
const SIDEBAR_COUNT = 3;

function storyHref(slug: string) {
  return `/stories/${encodeURIComponent(slug)}`;
}

function storyDate(value?: string | null) {
  if (!value) return null;
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Kampala" }).format(new Date(value));
}

/** Published stories of the active edition, newest first. */
export function usePublishedStories() {
  const editions = useQuery({ queryKey: ["public", "editions"], queryFn: publicAPI.editions, ...queryOptions });
  const edition = editions.data?.find((item) => item.status === "active");
  const articles = useQuery({ queryKey: ["public", "journal", edition?.id], queryFn: () => publicAPI.articles(edition!.id), enabled: Boolean(edition), ...queryOptions });
  const sorted = articles.data ? [...articles.data].sort((a, b) => Date.parse(b.published_at ?? "") - Date.parse(a.published_at ?? "")) : undefined;
  return {
    edition,
    stories: sorted,
    pending: editions.isPending || Boolean(edition && articles.isPending),
    error: editions.error ?? (edition ? articles.error : null),
    noEdition: Boolean(editions.data && !edition),
  };
}

/* ------------------------------------------------------------------ */
/* Homepage: a compact, even row of story tiles.                       */
/* ------------------------------------------------------------------ */

export function StoryTile({ article }: { article: PublicArticle }) {
  const date = storyDate(article.published_at);
  return (
    <li>
      <Link className="story-tile" href={storyHref(article.slug)}>
        <span className="story-tile-photo">
          {article.cover_image_url
            ? <Image src={article.cover_image_url} alt="" fill unoptimized sizes="(max-width: 600px) 100vw, (max-width: 1100px) 50vw, 25vw" />
            : <span className="story-tile-type" aria-hidden="true">KEA<br />Stories</span>}
        </span>
        {(article.category || date) && <span className="story-tile-meta">{[article.category, date].filter(Boolean).join(" · ")}</span>}
        <strong>{article.title}</strong>
      </Link>
    </li>
  );
}

/* ------------------------------------------------------------------ */
/* Stories pages: a newspaper front page.                              */
/* ------------------------------------------------------------------ */

function storyParagraphs(body: unknown) {
  return getPlainText(body).split(/\n\s*\n/).map((part) => part.trim()).filter(Boolean);
}

/** The first paragraphs of a story, cut near `limit` characters on a word boundary. */
function previewParagraphs(paragraphs: string[], limit: number) {
  const out: string[] = [];
  let used = 0;
  for (const text of paragraphs) {
    if (used + text.length <= limit) { out.push(text); used += text.length; continue; }
    const room = limit - used;
    if (room > 160 || out.length === 0) {
      const cut = text.slice(0, Math.max(room, 160));
      out.push(`${cut.slice(0, cut.lastIndexOf(" ") > 0 ? cut.lastIndexOf(" ") : cut.length)}…`);
    }
    return { paragraphs: out, truncated: true };
  }
  return { paragraphs: out, truncated: false };
}

function Byline({ article }: { article: PublicArticle }) {
  const date = storyDate(article.published_at);
  const parts = [article.byline, date].filter(Boolean);
  return parts.length ? <p className="np-byline">{parts.join(" · ")}</p> : null;
}

/** The paper itself: masthead and double rule, then the page content. */
function NewspaperSheet({ masthead, children }: { masthead: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="np-page">
      <div className="np-sheet">
        <header className="np-head">
          <p className="np-kicker">Koboko Entertainment Awards</p>
          {masthead}
        </header>
        {children}
      </div>
    </div>
  );
}

function LeadStory({ article }: { article: PublicArticle }) {
  const { paragraphs, truncated } = previewParagraphs(storyParagraphs(article.body), LEAD_PREVIEW_CHARS);
  return (
    <article className="np-lead">
      {article.cover_image_url && <Link className="np-hero" href={storyHref(article.slug)} tabIndex={-1} aria-hidden="true">
        <Image src={article.cover_image_url} alt="" fill unoptimized priority sizes="(max-width: 700px) 100vw, 640px" />
      </Link>}
      <header className="np-lead-head">
        {article.category && <p className="np-tag">{article.category}</p>}
        <h2 className="np-headline"><Link href={storyHref(article.slug)}>{article.title}</Link></h2>
        <Byline article={article} />
      </header>
      {article.excerpt && <p className="np-standfirst"><MarkdownInline text={article.excerpt} /></p>}
      {paragraphs.length > 0 && <Markdown className="np-columns" text={paragraphs.join("\n\n")} />}
      {(truncated || paragraphs.length === 0) && <p className="np-continue"><Link href={storyHref(article.slug)}>Continue reading</Link></p>}
    </article>
  );
}

function SideStory({ article, headingLevel = 3 }: { article: PublicArticle; headingLevel?: 2 | 3 }) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <article className="np-side-story">
      {article.cover_image_url && <Link className="np-side-photo" href={storyHref(article.slug)} tabIndex={-1} aria-hidden="true">
        <Image src={article.cover_image_url} alt="" fill unoptimized sizes="(max-width: 700px) 100vw, 240px" />
      </Link>}
      {article.category && <p className="np-tag">{article.category}</p>}
      <Heading className="np-side-headline"><Link href={storyHref(article.slug)}>{article.title}</Link></Heading>
      <Byline article={article} />
      {article.excerpt && <p className="np-side-text"><MarkdownInline text={article.excerpt} /></p>}
    </article>
  );
}

/** Returns to the page the reader came from; opened directly, it goes to all stories. */
function BackLink() {
  const router = useRouter();
  return (
    <button type="button" className="np-back" onClick={() => (window.history.length > 1 ? router.back() : router.push("/stories"))}>Back</button>
  );
}

function SheetState({ children, kind }: { children: React.ReactNode; kind?: "error" }) {
  return <div className="np-state"><StatePanel kind={kind}>{children}</StatePanel></div>;
}

export function StoriesIndex() {
  const { stories, pending, error, noEdition } = usePublishedStories();
  const masthead = <h1 className="np-masthead" id="stories-title">Stories</h1>;

  let content: React.ReactNode;
  if (pending) content = <SheetState>Loading published stories…</SheetState>;
  else if (error) content = <SheetState kind="error">Stories are temporarily unavailable. Please try again later.</SheetState>;
  else if (noEdition || !stories?.length) content = <SheetState>No stories have been published yet.</SheetState>;
  else {
    const [lead, ...rest] = stories;
    const side = rest.slice(0, SIDEBAR_COUNT);
    const more = rest.slice(SIDEBAR_COUNT);
    content = <>
      <div className={side.length ? "np-grid" : "np-grid np-grid-single"}>
        <div className="np-main"><LeadStory article={lead} /></div>
        {side.length > 0 && <aside className="np-sidebar" aria-label="More stories">{side.map((article) => <SideStory key={article.slug} article={article} />)}</aside>}
      </div>
      {more.length > 0 && <section className="np-more" aria-labelledby="np-more-title">
        <h2 className="np-section-rule" id="np-more-title">Earlier stories</h2>
        <div className="np-more-grid">{more.map((article) => <SideStory key={article.slug} article={article} />)}</div>
      </section>}
    </>;
  }

  return <NewspaperSheet masthead={masthead}>{content}</NewspaperSheet>;
}

export function StoryArticle() {
  const { slug } = useParams<{ slug: string }>();
  const { stories, pending, error } = usePublishedStories();
  const masthead = <p className="np-masthead"><Link href="/stories">Stories</Link></p>;
  const breadcrumb = <nav className="np-breadcrumb" aria-label="Breadcrumb"><Link href="/">Home</Link><span aria-hidden="true">/</span><Link href="/stories">Stories</Link></nav>;

  if (pending) return <NewspaperSheet masthead={masthead}>{breadcrumb}<SheetState>Loading story…</SheetState></NewspaperSheet>;
  if (error) return <NewspaperSheet masthead={masthead}>{breadcrumb}<SheetState kind="error">This story is temporarily unavailable. Please try again later.</SheetState></NewspaperSheet>;
  const decoded = decodeURIComponent(slug ?? "");
  const article = stories?.find((item) => item.slug === decoded);
  if (!article) return <NewspaperSheet masthead={masthead}>{breadcrumb}<SheetState>This story is not available. <Link href="/stories">See all stories</Link>.</SheetState></NewspaperSheet>;

  const paragraphs = storyParagraphs(article.body);
  const others = (stories ?? []).filter((item) => item.slug !== article.slug).slice(0, SIDEBAR_COUNT);
  return (
    <NewspaperSheet masthead={masthead}>
      {breadcrumb}
      <div className={others.length ? "np-grid" : "np-grid np-grid-single"}>
        <article className="np-main np-lead">
          {article.cover_image_url && <div className="np-hero"><Image src={article.cover_image_url} alt="" fill unoptimized priority sizes="(max-width: 700px) 100vw, 640px" /></div>}
          <header className="np-lead-head">
            {article.category && <p className="np-tag">{article.category}</p>}
            <h1 className="np-headline">{article.title}</h1>
            <Byline article={article} />
          </header>
          {article.excerpt && <p className="np-standfirst"><MarkdownInline text={article.excerpt} /></p>}
          {paragraphs.length ? <Markdown className="np-columns" text={paragraphs.join("\n\n")} /> : <div className="np-columns"><p>{article.excerpt ?? ""}</p></div>}
          <p className="np-continue"><BackLink /></p>
        </article>
        {others.length > 0 && <aside className="np-sidebar" aria-labelledby="story-more-title">
          <h2 className="np-section-rule" id="story-more-title">More stories</h2>
          {others.map((item) => <SideStory key={item.slug} article={item} />)}
        </aside>}
      </div>
    </NewspaperSheet>
  );
}
