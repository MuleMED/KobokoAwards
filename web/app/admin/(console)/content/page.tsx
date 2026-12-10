"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useMemo, useState } from "react";
import { PageTitle } from "@/components/admin/event-header";
import { buttonClass, IconButton } from "@/components/admin/ui/button";
import { Icon } from "@/components/admin/ui/icon";
import { ConfirmDialog } from "@/components/admin/ui/modal";
import { Badge, EmptyState, ErrorNote, Loading } from "@/components/admin/ui/misc";
import { useToast } from "@/components/admin/ui/toast";
import { adminAPI } from "@/lib/admin/admin-api";
import { eat } from "@/lib/admin/format";
import { keys, publicStoryURL } from "@/lib/admin/hooks";
import type { Post } from "@/lib/admin/types";
import { cn } from "@/lib/utils";

type Tab = "all" | "news" | "journal" | "announcement" | "drafts";
const TABS: [Tab, string][] = [["all", "All"], ["news", "News"], ["journal", "Journal"], ["announcement", "Announcements"], ["drafts", "Drafts"]];
const TYPE_LABEL = { news: "News", journal: "Journal", announcement: "Announcement" } as const;
const STATUS_TONE = { published: "success", scheduled: "warning", draft: "neutral" } as const;

export default function ContentPage() {
  const client = useQueryClient();
  const toast = useToast();
  const posts = useQuery({ queryKey: keys.posts, queryFn: () => adminAPI.posts() });
  const [tab, setTab] = useState<Tab>("all");
  const [query, setQuery] = useState("");
  const [deleting, setDeleting] = useState<Post | null>(null);
  const remove = useMutation({
    mutationFn: (id: string) => adminAPI.deletePost(id),
    onSuccess: async () => { setDeleting(null); await client.invalidateQueries({ queryKey: keys.posts }); toast("Post deleted."); },
    onError: (e) => toast((e as Error).message, "error"),
  });
  const rows = useMemo(() => (posts.data ?? [])
    .filter((p) => tab === "all" || (tab === "drafts" ? p.status === "draft" : p.post_type === tab))
    .filter((p) => p.title.toLowerCase().includes(query.trim().toLowerCase())), [posts.data, tab, query]);

  return (
    <div className="flex flex-col gap-5">
      <PageTitle>Content</PageTitle>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-outline pb-3">
        <div className="flex items-center gap-2 overflow-x-auto" role="tablist">
          {TABS.map(([t, label]) => (
            <button key={t} role="tab" aria-selected={tab === t} type="button" onClick={() => setTab(t)} className={cn("shrink-0 rounded-full px-3.5 py-1.5 text-label-md", tab === t ? "bg-primary text-on-primary" : "border border-outline bg-surface-card text-on-surface hover:bg-surface-subtle")}>{label}</button>
          ))}
        </div>
        <div className="flex items-center gap-2.5">
          <label className="flex items-center gap-2 rounded border border-outline bg-surface-card px-3 py-1.5">
            <Icon name="search" className="text-title-md text-muted-text" />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search posts..." aria-label="Search posts" className="w-40 border-0 bg-transparent p-0 text-body-md focus:ring-0" />
          </label>
          <Link href="/admin/content/new" className={buttonClass()}><Icon name="add" className="text-label-lg" />New post</Link>
        </div>
      </div>
      {posts.isPending ? <Loading /> : posts.error ? <ErrorNote error={posts.error} /> : !rows.length ? (
        <div className="card"><EmptyState icon="newspaper" title={posts.data.length ? "No posts match" : "No posts yet"}>{posts.data.length ? "Try another tab or search." : "Write news, journal stories and announcements for the public website."}</EmptyState></div>
      ) : (
        <section className="card overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-left">
            <thead><tr className="border-b border-outline bg-surface-subtle text-label-sm uppercase text-muted-text">
              <th className="px-4 py-3">Post</th><th className="px-4 py-3">Type</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">Date &amp; Author</th><th className="px-4 py-3 text-right">Actions</th>
            </tr></thead>
            <tbody className="divide-y divide-outline">
              {rows.map((p) => (
                <tr key={p.id}>
                  <td className="px-4 py-3">
                    <Link href={`/admin/content/${p.id}`} className="flex items-center gap-3 hover:underline">
                      {p.cover_image_url
                        // eslint-disable-next-line @next/next/no-img-element -- uploaded cover image
                        ? <img src={p.cover_image_url} alt="" className="h-9 w-12 shrink-0 rounded border border-outline object-cover" />
                        : <span className="flex h-9 w-12 shrink-0 items-center justify-center rounded border border-outline bg-surface-subtle text-muted-text"><Icon name="image" className="text-label-lg" /></span>}
                      <span className="text-label-md text-primary">{p.title}</span>
                      {p.pinned && <Icon name="push_pin" label="Pinned" className="text-label-md text-secondary" />}
                      {p.visibility === "hidden" && <Badge>Hidden</Badge>}
                    </Link>
                  </td>
                  <td className="px-4 py-3"><Badge tone="info">{TYPE_LABEL[p.post_type]}</Badge></td>
                  <td className="px-4 py-3"><Badge tone={STATUS_TONE[p.status]} className="capitalize">{p.status}</Badge></td>
                  <td className="px-4 py-3 text-body-sm text-muted-text">{eat(p.publish_at_utc ?? p.updated_at_utc, false)} • {p.author}</td>
                  <td className="px-4 py-3">
                    <div className="flex justify-end gap-1">
                      <Link href={`/admin/content/${p.id}`} aria-label={`Edit ${p.title}`} title="Edit" className="rounded p-1.5 text-on-surface hover:bg-surface-subtle"><Icon name="edit" className="text-title-md" /></Link>
                      {p.status === "published" && p.visibility === "public"
                        ? <a href={publicStoryURL(p.slug)} target="_blank" rel="noopener noreferrer" aria-label={`View ${p.title} on the website`} title="View on website" className="rounded p-1.5 text-secondary hover:bg-info-bg"><Icon name="visibility" className="text-title-md" /></a>
                        : <span className="rounded p-1.5 text-outline-strong" title="Not live on the website"><Icon name="visibility_off" className="text-title-md" /></span>}
                      <IconButton icon="delete" tone="danger" label={`Delete ${p.title}`} onClick={() => setDeleting(p)} />
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      <ConfirmDialog open={!!deleting} title="Delete post?" confirmLabel="Delete post" busy={remove.isPending}
        message={<>“{deleting?.title}” will be deleted{deleting?.status === "published" ? " and removed from the website" : ""}. This cannot be undone.</>}
        onConfirm={() => deleting && remove.mutate(deleting.id)} onClose={() => setDeleting(null)} />
    </div>
  );
}
