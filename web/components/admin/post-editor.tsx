"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Button, buttonClass } from "@/components/admin/ui/button";
import { Icon } from "@/components/admin/ui/icon";
import { Badge, ImagePicker } from "@/components/admin/ui/misc";
import { useToast } from "@/components/admin/ui/toast";
import { adminAPI } from "@/lib/admin/admin-api";
import { fromEATInput, toEATInput } from "@/lib/admin/format";
import { keys, publicStoryURL } from "@/lib/admin/hooks";
import type { Post, PostInput } from "@/lib/admin/types";
import { cn } from "@/lib/utils";

const TOOLS: [string, string, string, string, string, boolean][] = [
  ["format_bold", "Bold", "**", "**", "bold text", false],
  ["format_italic", "Italic", "*", "*", "italic text", false],
  ["format_list_bulleted", "Bulleted list", "- ", "", "", true],
  ["link", "Link", "[", "](https://)", "link text", false],
  ["format_quote", "Quote", "> ", "", "", true],
];

const empty: PostInput = { slug: "", title: "", excerpt: "", body: "", cover_image_url: null, post_type: "news", status: "draft", visibility: "public", pinned: false, publish_at_utc: null };

/** Very small markdown → paragraphs/headings/lists/quotes preview. Text only: no HTML is injected. */
function Preview({ text }: { text: string }) {
  const blocks = text.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean);
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*|\*[^*]+\*|\[[^\]]+\]\([^)]+\))/g).map((part, i) => {
    if (/^\*\*.+\*\*$/.test(part)) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (/^\*.+\*$/.test(part)) return <em key={i}>{part.slice(1, -1)}</em>;
    const link = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (link) return <span key={i} className="text-secondary underline">{link[1]}</span>;
    return part;
  });
  if (!blocks.length) return <p className="text-muted-text">Nothing to preview yet.</p>;
  return (
    <div className="flex flex-col gap-3 text-body-md text-on-surface">
      {blocks.map((b, i) => {
        if (b.startsWith("## ")) return <h3 key={i} className="text-headline-sm text-primary">{inline(b.slice(3))}</h3>;
        if (b.startsWith("# ")) return <h2 key={i} className="text-headline-md text-primary">{inline(b.slice(2))}</h2>;
        if (b.startsWith("> ")) return <blockquote key={i} className="border-l-4 border-festive-amber pl-4 italic">{inline(b.replace(/^> ?/gm, ""))}</blockquote>;
        if (/^- /m.test(b)) return <ul key={i} className="list-disc pl-6">{b.split("\n").map((l, j) => <li key={j}>{inline(l.replace(/^- /, ""))}</li>)}</ul>;
        if (/^!\[/.test(b)) return <p key={i} className="text-body-sm text-muted-text">[Image: {b.match(/!\[([^\]]*)\]/)?.[1] || "image"}]</p>;
        return <p key={i}>{inline(b)}</p>;
      })}
    </div>
  );
}

export function PostEditor({ post }: { post?: Post }) {
  const router = useRouter();
  const client = useQueryClient();
  const toast = useToast();
  const [v, setV] = useState<PostInput>(post ? { ...empty, ...post } : empty);
  const [preview, setPreview] = useState(false);
  const [dirty, setDirty] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const set = (patch: Partial<PostInput>) => { setV((x) => ({ ...x, ...patch })); setDirty(true); };

  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const save = useMutation({
    mutationFn: (status: PostInput["status"]) => {
      const input: PostInput = { ...v, status, title: v.title.trim(), excerpt: v.excerpt?.trim() || null, publish_at_utc: status === "published" ? v.publish_at_utc ?? new Date().toISOString() : status === "scheduled" ? v.publish_at_utc : null };
      return post ? adminAPI.updatePost(post.id, input) : adminAPI.createPost(input);
    },
    onSuccess: async (saved) => {
      setDirty(false);
      setV({ ...empty, ...saved });
      client.setQueryData(keys.post(saved.id), saved);
      await client.invalidateQueries({ queryKey: keys.posts });
      toast(saved.status === "published" ? "Post published." : saved.status === "scheduled" ? "Post scheduled." : "Draft saved.");
      if (!post) router.replace(`/admin/content/${saved.id}`);
    },
    onError: (e) => toast((e as Error).message, "error"),
  });

  function wrap(before: string, after = "", placeholder = "text", linePrefix = false) {
    const el = area.current; if (!el) return;
    const { selectionStart: s, selectionEnd: e, value } = el;
    const selected = value.slice(s, e) || placeholder;
    const lineStart = value.lastIndexOf("\n", s - 1) + 1;
    const next = linePrefix ? value.slice(0, lineStart) + before + value.slice(lineStart) : value.slice(0, s) + before + selected + after + value.slice(e);
    set({ body: next });
    requestAnimationFrame(() => { el.focus(); const pos = linePrefix ? s + before.length : s + before.length; el.setSelectionRange(pos, pos + (linePrefix ? e - s : selected.length)); });
  }
  async function insertImage(file?: File) {
    if (!file) return;
    try { const { url } = await adminAPI.upload(file); wrap("![", `](${url})`, file.name.replace(/\.[^.]+$/, "")); } catch (e) { toast((e as Error).message, "error"); }
  }
  const imageInput = useRef<HTMLInputElement>(null);
  const scheduledMissing = v.status === "scheduled" && !v.publish_at_utc;
  const canSave = v.title.trim().length > 0;
  const live = post?.status === "published" && post.visibility === "public";

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href="/admin/content" className={buttonClass("secondary")}><Icon name="arrow_back" className="text-label-lg" />Back to Content</Link>
        <div className="flex flex-wrap items-center gap-2.5">
          {dirty && <Badge tone="warning">Unsaved changes</Badge>}
          <Button variant="outline" busy={save.isPending && save.variables === "draft"} disabled={!canSave} onClick={() => save.mutate("draft")}>Save draft</Button>
          <Button variant="soft" icon={preview ? "edit" : "visibility"} onClick={() => setPreview((p) => !p)}>{preview ? "Edit" : "Preview"}</Button>
          {live && <a href={publicStoryURL(post.slug)} target="_blank" rel="noopener noreferrer" className={buttonClass("soft")}><Icon name="open_in_new" className="text-label-lg" />View live</a>}
          <Button disabled={!canSave || scheduledMissing} busy={save.isPending && save.variables !== "draft"} onClick={() => save.mutate(v.status === "scheduled" ? "scheduled" : "published")}>{v.status === "scheduled" ? "Schedule" : post?.status === "published" ? "Update" : "Publish"}</Button>
        </div>
      </div>

      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-3">
        <section className="card flex flex-col gap-5 p-6 lg:col-span-2">
          <label className="flex flex-col gap-1.5"><span className="label">Post Title</span>
            <input className="field text-headline-sm font-bold text-primary" value={v.title} onChange={(e) => set({ title: e.target.value })} placeholder="Give the post a title" />
          </label>
          <label className="flex flex-col gap-1.5"><span className="label">Excerpt <span className="font-normal text-muted-text">(shown in lists and link previews)</span></span>
            <textarea className="field" rows={2} maxLength={280} value={v.excerpt ?? ""} onChange={(e) => set({ excerpt: e.target.value })} />
          </label>
          {preview ? (
            <div className="min-h-[18rem] rounded-md border border-outline p-5">
              <h1 className="mb-4 text-headline-lg text-primary">{v.title || "Untitled"}</h1>
              <Preview text={v.body} />
            </div>
          ) : (
            <div className="overflow-hidden rounded-md border border-outline">
              <div className="flex flex-wrap items-center gap-1.5 border-b border-outline bg-surface-subtle px-3 py-2" role="toolbar" aria-label="Formatting">
                <button type="button" title="Heading 1" onClick={() => wrap("# ", "", "", true)} className="rounded px-2 py-1 text-label-sm hover:bg-surface-muted">H1</button>
                <button type="button" title="Heading 2" onClick={() => wrap("## ", "", "", true)} className="rounded px-2 py-1 text-label-sm hover:bg-surface-muted">H2</button>
                {TOOLS.map(([icon, label, before, after, placeholder, line]) => (
                  <button key={icon} type="button" title={label} aria-label={label} onClick={() => wrap(before, after, placeholder, line)} className="rounded p-1.5 hover:bg-surface-muted"><Icon name={icon} className="text-label-lg" /></button>
                ))}
                <button type="button" title="Insert image" aria-label="Insert image" onClick={() => imageInput.current?.click()} className="rounded p-1.5 hover:bg-surface-muted"><Icon name="image" className="text-label-lg" /></button>
                <span className="ml-auto text-body-sm text-muted-text">Markdown</span>
                <input ref={imageInput} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => { void insertImage(e.target.files?.[0]); e.target.value = ""; }} />
              </div>
              <textarea ref={area} rows={16} aria-label="Post body" value={v.body} onChange={(e) => set({ body: e.target.value })} placeholder="Write the story…" className="w-full border-0 p-4 text-body-md focus:ring-0" />
            </div>
          )}
        </section>

        <aside className="card flex flex-col gap-4 p-5">
          <h2 className="border-b border-outline pb-2.5 text-headline-sm text-primary">Post Settings</h2>
          <label className="flex flex-col gap-1.5"><span className="text-label-sm text-primary">Type</span>
            <select className="field-sm" value={v.post_type} onChange={(e) => set({ post_type: e.target.value as PostInput["post_type"] })}><option value="news">News</option><option value="journal">Journal</option><option value="announcement">Announcement</option></select>
          </label>
          <label className="flex flex-col gap-1.5"><span className="text-label-sm text-primary">Status</span>
            <select className="field-sm" value={v.status} onChange={(e) => set({ status: e.target.value as PostInput["status"] })}><option value="draft">Draft</option><option value="scheduled">Scheduled</option><option value="published">Published</option></select>
          </label>
          {v.status === "scheduled" && (
            <label className="flex flex-col gap-1.5"><span className="text-label-sm text-primary">Publish at (EAT)</span>
              <input type="datetime-local" className={cn("field-sm", scheduledMissing && "border-danger-solid")} value={toEATInput(v.publish_at_utc)} onChange={(e) => set({ publish_at_utc: fromEATInput(e.target.value) })} />
              {scheduledMissing && <span className="text-body-sm text-on-danger-bg">Choose when to publish.</span>}
            </label>
          )}
          <label className="flex flex-col gap-1.5"><span className="text-label-sm text-primary">Visibility</span>
            <select className="field-sm" value={v.visibility} onChange={(e) => set({ visibility: e.target.value as PostInput["visibility"] })}><option value="public">Public</option><option value="hidden">Hidden</option></select>
          </label>
          <label className="flex flex-col gap-1.5"><span className="text-label-sm text-primary">URL slug</span>
            <input className="field-sm" value={v.slug} placeholder="made from the title" onChange={(e) => set({ slug: e.target.value })} />
          </label>
          <label className="inline-flex items-center gap-2 pt-1 text-label-sm text-primary">
            <input type="checkbox" checked={v.pinned} onChange={(e) => set({ pinned: e.target.checked })} className="rounded border-outline text-primary focus:ring-0" />Pin to top
          </label>
          <ImagePicker label="Cover image" shape="square" value={v.cover_image_url} onChange={(url) => set({ cover_image_url: url })} hint="Wide image, at least 1200 px" />
        </aside>
      </div>
    </div>
  );
}
