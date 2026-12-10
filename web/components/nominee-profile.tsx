"use client";

import Image from "next/image";
import Link from "next/link";
import { useParams, useSearchParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { getPlainText, publicAPI } from "@/lib/public-api";
import { StatePanel } from "@/components/public-shell";
import { Markdown } from "@/components/markdown";
import { PLATFORM_COLOR, PlatformIcon } from "@/components/platform-icon";
import { filledLinks } from "@/lib/nominee-links";

export function NomineeProfile() {
  const { id } = useParams<{ id: string }>();
  const search = useSearchParams();
  const editionID = search.get("edition") ?? "";
  const editions = useQuery({ queryKey: ["public", "editions"], queryFn: publicAPI.editions, retry: false });
  const edition = editions.data?.find((item) => item.id === editionID);
  const categories = useQuery({ queryKey: ["public", "categories", editionID], queryFn: () => publicAPI.categories(editionID), enabled: Boolean(editionID), retry: false });
  const nominees = useQuery({ queryKey: ["public", "nominees", editionID], queryFn: () => publicAPI.nominees(editionID), enabled: Boolean(editionID), retry: false });
  const winners = useQuery({ queryKey: ["public", "winners", editionID], queryFn: () => publicAPI.winners(editionID), enabled: Boolean(editionID), retry: false });
  const nominee = nominees.data?.find((item) => item.id === id);
  const category = categories.data?.find((item) => item.id === nominee?.category_id);
  const winner = winners.data?.published ? winners.data.items.find((item) => item.nominee_id === id) : undefined;

  if (editions.isPending || (editionID && (categories.isPending || nominees.isPending))) return <StatePanel>Loading nominee profile…</StatePanel>;
  if (editions.isError || categories.isError || nominees.isError) return <StatePanel kind="error">Nominee information is temporarily unavailable. Please try again later.</StatePanel>;
  if (!editionID || !edition) return <StatePanel>This nominee edition is not available. <Link href="/awards">Browse awards</Link>.</StatePanel>;
  if (!nominee) return <StatePanel>This nominee is not available for public viewing. <Link href={`/awards?edition=${encodeURIComponent(edition.id)}`}>Browse this edition</Link>.</StatePanel>;

  const image = nominee.images?.[0];
  const links = filledLinks(nominee.links);
  return <main className="nominee-profile-page">
    <nav className="nominee-profile-breadcrumb" aria-label="Breadcrumb"><Link href="/awards">Awards</Link><span aria-hidden="true">/</span><Link href={`/awards?edition=${encodeURIComponent(edition.id)}#category-${nominee.category_id}`}>{edition.year} nominees</Link></nav>
    <section className="nominee-profile-hero">
      <div className="nominee-profile-image">{image ? <Image src={image.url} alt={image.alt_text || nominee.name} fill unoptimized priority sizes="(max-width: 760px) 100vw, 42vw"/> : <div className="nominee-profile-placeholder" aria-label="No nominee image published">KEA</div>}</div>
      <div className="nominee-profile-heading"><p className="eyebrow">{edition.name} · {edition.year}</p><h1>{nominee.name}</h1><p className="nominee-profile-type">Nominee</p>{category && <Link className="nominee-category-link" href={`/awards?edition=${encodeURIComponent(edition.id)}#category-${category.id}`}>{category.name}</Link>}
        {links.length > 0 && <ul className="nominee-links" aria-label={`${nominee.name} online`}>{links.map((link) => <li key={link.key}>
          <a href={link.href} target="_blank" rel="noopener noreferrer" aria-label={`${nominee.name} on ${link.label}`} title={link.label} style={{ color: PLATFORM_COLOR[link.key] }}><PlatformIcon platform={link.key} /></a>
        </li>)}</ul>}
        <dl className="nominee-profile-stats"><div><dt>Nominations</dt><dd>1</dd></div><div><dt>Wins</dt><dd>{winners.data?.published ? (winner ? "1" : "0") : "Not published"}</dd></div></dl>
      </div>
    </section>
    <section className="nominee-profile-content">
      <div><p className="eyebrow">About</p><h2>About {nominee.name}</h2>{getPlainText(nominee.bio) ? <Markdown className="rich-text" text={getPlainText(nominee.bio)} /> : <p>A biography has not been published.</p>}</div>
      <aside className="nominee-history"><p className="eyebrow">Nomination history</p><h2>{edition.name} · {edition.year}</h2><article><div><strong>{category?.name ?? "Category"}</strong><span>{winner ? "Confirmed winner" : winners.data?.published ? "Nominee" : "Results not published"}</span></div></article></aside>
    </section>
    <p className="nominee-profile-back"><Link href={`/awards?edition=${encodeURIComponent(edition.id)}#category-${nominee.category_id}`}>Back to {edition.year} nominees</Link></p>
  </main>;
}
