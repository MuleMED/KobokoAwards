"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { PageTitle } from "@/components/admin/event-header";
import { Button, IconButton } from "@/components/admin/ui/button";
import { Icon } from "@/components/admin/ui/icon";
import { ConfirmDialog, Modal } from "@/components/admin/ui/modal";
import { EmptyState, ErrorNote, Loading } from "@/components/admin/ui/misc";
import { useToast } from "@/components/admin/ui/toast";
import { adminAPI } from "@/lib/admin/admin-api";
import { keys } from "@/lib/admin/hooks";
import type { GalleryItem } from "@/lib/admin/types";
import { cn } from "@/lib/utils";

const ACCEPT = /^image\/(png|jpe?g|webp)$/;
/** Uploads get a 400px thumbnail beside them: /api/v1/files/abc.jpg -> abc_thumb.jpg. */
const thumbnailURL = (url: string) => url.replace(/^(\/api\/v1\/files\/[a-z0-9_-]+?)(\.(?:jpg|png))$/, (_, base: string, ext: string) => base.endsWith("_thumb") ? base + ext : `${base}_thumb${ext}`);

/** Photos on the website's Gallery page. Site-wide, shown in the order set here. */
export default function GalleryPage() {
  const client = useQueryClient();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const photos = useQuery({ queryKey: keys.gallery, queryFn: adminAPI.gallery });
  const [uploading, setUploading] = useState(0);
  const [editing, setEditing] = useState<GalleryItem | null>(null);
  const [deleting, setDeleting] = useState<GalleryItem | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const refresh = () => client.invalidateQueries({ queryKey: keys.gallery });
  const fail = (e: unknown) => toast((e as Error).message, "error");

  async function addFiles(files: FileList | File[] | null) {
    const list = [...(files ?? [])];
    if (!list.length) return;
    const bad = list.filter((f) => !ACCEPT.test(f.type) || f.size > 15 * 1024 * 1024);
    if (bad.length) toast(`${bad.length} file(s) skipped: use PNG, JPG or WebP up to 15 MB.`, "error");
    const good = list.filter((f) => !bad.includes(f));
    setUploading((n) => n + good.length);
    let added = 0;
    for (const file of good) {
      try {
        const { url } = await adminAPI.upload(file);
        await adminAPI.addGalleryItem({ image_url: url, title: "" /* a file name is not a caption; add one with Edit */, description: null, alt_text: null });
        added++;
      } catch (e) { fail(e); } finally { setUploading((n) => n - 1); }
    }
    if (input.current) input.current.value = "";
    await refresh();
    if (added) toast(added === 1 ? "Photo added to the gallery." : `${added} photos added to the gallery.`);
  }

  const remove = useMutation({ mutationFn: (id: string) => adminAPI.deleteGalleryItem(id), onSuccess: async () => { setDeleting(null); await refresh(); toast("Photo removed."); }, onError: fail });

  async function drop(targetId: string) {
    if (!dragging || dragging === targetId) return;
    const ids = (photos.data ?? []).map((p) => p.id).filter((id) => id !== dragging);
    ids.splice(ids.indexOf(targetId), 0, dragging);
    client.setQueryData(keys.gallery, (list: GalleryItem[] | undefined) => list && ids.map((id) => list.find((p) => p.id === id)!));
    try { await adminAPI.reorderGallery(ids); } catch (e) { fail(e); }
    await refresh();
  }

  return (
    <div className="flex flex-col gap-5">
      <PageTitle actions={<Button icon="add_photo_alternate" busy={uploading > 0} onClick={() => input.current?.click()}>Upload photos</Button>}>Gallery</PageTitle>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" multiple hidden onChange={(e) => void addFiles(e.target.files)} />
      <div role="button" tabIndex={0} onClick={() => input.current?.click()} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.current?.click(); } }}
        onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); }} onDrop={(e) => { if (!e.dataTransfer.files.length) return; e.preventDefault(); void addFiles(e.dataTransfer.files); }}
        className="card flex cursor-pointer flex-col items-center justify-center gap-2 border-dashed p-8 text-center hover:bg-surface-subtle">
        <Icon name={uploading ? "progress_activity" : "cloud_upload"} className={cn("text-[40px] text-secondary", uploading > 0 && "animate-spin")} />
        <p className="text-label-lg text-primary">{uploading ? `Uploading ${uploading} photo${uploading > 1 ? "s" : ""}…` : "Drop photos here, or click to choose"}</p>
        <p className="text-body-sm text-muted-text">PNG, JPG or WebP up to 15 MB each. Photos appear on the website&apos;s Gallery page in this order.</p>
      </div>

      {photos.isPending ? <Loading /> : photos.error ? <ErrorNote error={photos.error} /> : !photos.data.length ? (
        <div className="card"><EmptyState icon="photo_library" title="No photos yet">Upload photos from KEA events. Until you do, the website shows two sample photos.</EmptyState></div>
      ) : (
        <>
          {photos.data.length > 1 && <p className="-mt-2 text-body-sm text-muted-text">Drag photos to change their order.</p>}
          <section className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-4">
            {photos.data.map((p) => (
              <article key={p.id} draggable onDragStart={() => setDragging(p.id)} onDragEnd={() => setDragging(null)} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void drop(p.id); }}
                className={cn("card group flex flex-col overflow-hidden", dragging === p.id && "opacity-40")}>
                {/* eslint-disable-next-line @next/next/no-img-element -- uploaded photo preview */}
                <img src={thumbnailURL(p.image_url)} alt={p.alt_text || p.title} loading="lazy" onError={(e) => { if (e.currentTarget.src !== new URL(p.image_url, location.href).href) e.currentTarget.src = p.image_url; }} className="aspect-[4/3] w-full cursor-grab bg-surface-subtle object-cover" />
                <div className="flex items-start justify-between gap-2 p-3">
                  <div className="min-w-0">
                    <p className="truncate text-label-md text-primary">{p.title || <span className="text-muted-text">Untitled</span>}</p>
                    {p.description && <p className="line-clamp-2 text-body-sm text-muted-text">{p.description}</p>}
                  </div>
                  <div className="flex shrink-0 items-center">
                    <IconButton icon="edit" label={`Edit ${p.title || "photo"}`} onClick={() => setEditing(p)} />
                    <IconButton icon="delete" tone="danger" label={`Delete ${p.title || "photo"}`} onClick={() => setDeleting(p)} />
                  </div>
                </div>
              </article>
            ))}
          </section>
        </>
      )}

      {editing && <PhotoModal photo={editing} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await refresh(); toast("Photo saved."); }} />}
      <ConfirmDialog open={!!deleting} title="Remove photo?" confirmLabel="Remove photo" busy={remove.isPending}
        message={<>“{deleting?.title || "This photo"}” will be removed from the website&apos;s gallery.</>}
        onConfirm={() => deleting && remove.mutate(deleting.id)} onClose={() => setDeleting(null)} />
    </div>
  );
}

function PhotoModal({ photo, onClose, onSaved }: { photo: GalleryItem; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [v, setV] = useState({ title: photo.title, description: photo.description ?? "", alt: photo.alt_text ?? "" });
  const save = useMutation({
    mutationFn: () => adminAPI.updateGalleryItem(photo.id, { title: v.title.trim(), description: v.description.trim() || null, alt_text: v.alt.trim() || null }),
    onSuccess: onSaved, onError: (e) => toast((e as Error).message, "error"),
  });
  return (
    <Modal open title="Edit photo" onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button busy={save.isPending} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="flex flex-col gap-4">
        {/* eslint-disable-next-line @next/next/no-img-element -- uploaded photo preview */}
        <img src={photo.image_url} alt="" className="max-h-56 w-full rounded-md bg-surface-subtle object-contain" />
        <label className="flex flex-col gap-1.5"><span className="label">Caption title</span><input className="field" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} /></label>
        <label className="flex flex-col gap-1.5"><span className="label">Description <span className="font-normal text-muted-text">(optional)</span></span><textarea className="field" rows={2} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></label>
        <label className="flex flex-col gap-1.5"><span className="label">Description for screen readers <span className="font-normal text-muted-text">(optional)</span></span><input className="field" value={v.alt} placeholder="What the photo shows" onChange={(e) => setV({ ...v, alt: e.target.value })} /></label>
      </div>
    </Modal>
  );
}
