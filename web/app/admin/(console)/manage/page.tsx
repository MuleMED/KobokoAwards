"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { PageTitle } from "@/components/admin/event-header";
import { Button, buttonClass, IconButton } from "@/components/admin/ui/button";
import { Icon } from "@/components/admin/ui/icon";
import { ConfirmDialog, Modal } from "@/components/admin/ui/modal";
import { Avatar, Badge, EmptyState, ErrorNote, ImagePicker, Loading } from "@/components/admin/ui/misc";
import { useToast } from "@/components/admin/ui/toast";
import { adminAPI } from "@/lib/admin/admin-api";
import { downloadFile, timeAgo } from "@/lib/admin/format";
import { keys, publicVoteURL, useCategories, useEdition, useNominees } from "@/lib/admin/hooks";
import type { Category, Edition, Nominee, NomineeDetail, NomineeKind, NomineeLinks } from "@/lib/admin/types";
import { Markdown } from "@/components/markdown";
import { PLATFORM_COLOR, PlatformIcon } from "@/components/platform-icon";
import { filledLinks, LINK_PATTERN, PLATFORMS, type Platform } from "@/lib/nominee-links";
import { cn } from "@/lib/utils";

const KINDS: { value: NomineeKind; label: string }[] = [{ value: "artist", label: "Artists" }, { value: "song", label: "Songs" }, { value: "album", label: "Albums" }];

export default function ManagePage() {
  const { edition } = useEdition();
  const client = useQueryClient();
  const toast = useToast();
  const categories = useCategories(edition.id);
  const nominees = useNominees(edition.id);
  const [newName, setNewName] = useState("");
  const [newKind, setNewKind] = useState<NomineeKind>("artist");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [editingCategory, setEditingCategory] = useState<Category | null>(null);
  const [deletingCategory, setDeletingCategory] = useState<Category | null>(null);
  const [nomineeForm, setNomineeForm] = useState<{ category: Category; nominee?: Nominee } | null>(null);
  const [deletingNominee, setDeletingNominee] = useState<Nominee | null>(null);
  const importInput = useRef<HTMLInputElement>(null);

  const refresh = () => Promise.all([
    client.invalidateQueries({ queryKey: keys.categories(edition.id) }),
    client.invalidateQueries({ queryKey: keys.nominees(edition.id) }),
    client.invalidateQueries({ queryKey: keys.editions }),
    client.invalidateQueries({ queryKey: keys.results(edition.id) }),
    client.invalidateQueries({ queryKey: keys.stats(edition.id) }),
  ]);
  const fail = (e: unknown) => toast((e as Error).message, "error");

  const addCategory = useMutation({
    mutationFn: () => adminAPI.createCategory(edition.id, { name: newName.trim(), nominee_kind: newKind }),
    onSuccess: async (cat) => { setNewName(""); await refresh(); toast(`Added “${cat.name}”.`); }, onError: fail,
  });
  const removeCategory = useMutation({
    mutationFn: (id: string) => adminAPI.deleteCategory(id),
    onSuccess: async () => { setDeletingCategory(null); await refresh(); toast("Category deleted."); }, onError: fail,
  });
  const removeNominee = useMutation({
    mutationFn: (id: string) => adminAPI.deleteNominee(id),
    onSuccess: async () => { setDeletingNominee(null); await refresh(); toast("Nominee removed."); }, onError: fail,
  });
  // A nominee with votes cannot be deleted (the votes are kept); withdrawing takes them out of voting.
  const withdraw = useMutation({
    mutationFn: (n: Nominee) => adminAPI.updateNominee(n.id, { withdrawn: !n.withdrawn }),
    onSuccess: async (n) => { await refresh(); toast(n.withdrawn ? `“${n.name}” withdrawn from voting. Their votes are kept.` : `“${n.name}” is back in voting.`); }, onError: fail,
  });
  const publish = useMutation({
    mutationFn: () => adminAPI.publishEdition(edition.id),
    onSuccess: (updated) => { client.setQueryData(keys.editions, (list: Edition[] | undefined) => list?.map((x) => (x.id === updated.id ? updated : x))); toast("Changes published to the vote page."); }, onError: fail,
  });

  async function reorder(category: string, ids: string[]) {
    client.setQueryData(keys.nominees(edition.id), (list: Nominee[] | undefined) => list?.map((n) => (ids.includes(n.id) ? { ...n, display_order: ids.indexOf(n.id) } : n)).sort((a, b) => a.display_order - b.display_order));
    try { await adminAPI.reorderNominees(category, ids); } catch (e) { fail(e); }
    await refresh();
  }

  function exportJSON() {
    const data = (categories.data ?? []).map((c) => ({ name: c.name, description: c.description, nominee_kind: c.nominee_kind, nominees: (nominees.data ?? []).filter((n) => n.category_id === c.id).map(({ name, work_title, bio, image_url, details }) => ({ name, work_title, bio, image_url, details })) }));
    downloadFile(`${edition.slug}-categories.json`, JSON.stringify({ edition: edition.name, exported_at_utc: new Date().toISOString(), categories: data }, null, 2), "application/json");
  }

  async function importJSON(file?: File) {
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as { categories?: { name: string; description?: string; nominee_kind?: NomineeKind; nominees?: Partial<Nominee>[] }[] };
      if (!Array.isArray(parsed.categories)) throw new Error("The file has no “categories” list. Use a file made with Export.");
      let count = 0;
      for (const c of parsed.categories) {
        if (!c?.name) continue;
        const cat = await adminAPI.createCategory(edition.id, { name: String(c.name), description: c.description ?? null, nominee_kind: KINDS.some((k) => k.value === c.nominee_kind) ? c.nominee_kind! : "artist" });
        for (const n of c.nominees ?? []) {
          if (!n?.name) continue;
          await adminAPI.createNominee(cat.id, { name: String(n.name), work_title: n.work_title ?? null, bio: n.bio ?? null, image_url: n.image_url ?? null, details: Array.isArray(n.details) ? n.details : [] });
        }
        count += 1;
      }
      toast(`Imported ${count} categor${count === 1 ? "y" : "ies"}.`);
    } catch (e) { fail(e); } finally { if (importInput.current) importInput.current.value = ""; await refresh(); }
  }

  const cats = categories.data ?? [];
  return (
    <div className="flex flex-col gap-5">
      <PageTitle>Manage Categories &amp; Nominees</PageTitle>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <form className="flex flex-wrap items-center gap-2.5" onSubmit={(e) => { e.preventDefault(); if (newName.trim()) addCategory.mutate(); }}>
          <div className="inline-flex items-center overflow-hidden rounded border border-outline bg-surface-card">
            <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Create Category" aria-label="New category name" className="w-48 border-0 px-3.5 py-2 text-body-md placeholder:text-muted-text focus:ring-0" />
            <select value={newKind} onChange={(e) => setNewKind(e.target.value as NomineeKind)} aria-label="Nominee type" className="border-0 border-l border-outline bg-surface-subtle py-2 pl-3 pr-8 text-body-sm focus:ring-0">
              {KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
            </select>
            <button type="submit" disabled={!newName.trim() || addCategory.isPending} className="bg-primary px-3.5 py-2 text-label-md text-on-primary disabled:bg-muted-text">Add Category</button>
          </div>
          <Button variant="soft" icon="upload" onClick={() => importInput.current?.click()}>Import</Button>
          <Button variant="soft" icon="download" onClick={exportJSON} disabled={!cats.length}>Export</Button>
          <input ref={importInput} type="file" accept="application/json,.json" className="hidden" onChange={(e) => void importJSON(e.target.files?.[0])} />
        </form>
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="text-body-sm text-muted-text">{edition.has_unpublished_changes ? <Badge tone="warning">Unpublished changes</Badge> : `Published ${timeAgo(edition.published_at_utc)}`}</span>
          <a href={publicVoteURL(edition.slug)} target="_blank" rel="noopener noreferrer" className={buttonClass("soft")}><Icon name="visibility" className="text-label-lg" />Preview</a>
          <Button icon="publish" busy={publish.isPending} disabled={!edition.has_unpublished_changes} onClick={() => publish.mutate()}>Publish changes</Button>
        </div>
      </div>

      <p className="text-label-sm text-muted-text">{cats.length} categor{cats.length === 1 ? "y" : "ies"} · {nominees.data?.length ?? 0} nominees</p>

      {categories.isPending || nominees.isPending ? <Loading /> : categories.error || nominees.error ? <ErrorNote error={categories.error ?? nominees.error} /> : !cats.length ? (
        <div className="card"><EmptyState icon="category" title="No categories yet">Create your first category above, then add nominees to it.</EmptyState></div>
      ) : cats.map((cat) => (
        <CategoryBlock key={cat.id} category={cat} nominees={(nominees.data ?? []).filter((n) => n.category_id === cat.id)}
          collapsed={collapsed.has(cat.id)}
          onToggle={() => setCollapsed((s) => { const n = new Set(s); if (n.has(cat.id)) n.delete(cat.id); else n.add(cat.id); return n; })}
          onEdit={() => setEditingCategory(cat)} onDelete={() => setDeletingCategory(cat)}
          onAdd={() => setNomineeForm({ category: cat })} onEditNominee={(n) => setNomineeForm({ category: cat, nominee: n })} onDeleteNominee={setDeletingNominee} onWithdrawNominee={(n) => withdraw.mutate(n)}
          onReorder={(ids) => void reorder(cat.id, ids)} />
      ))}

      {editingCategory && <CategoryModal category={editingCategory} onClose={() => setEditingCategory(null)} onSaved={async () => { setEditingCategory(null); await refresh(); toast("Category saved."); }} />}
      {nomineeForm && <NomineeModal {...nomineeForm} onClose={() => setNomineeForm(null)} onSaved={async (msg) => { setNomineeForm(null); await refresh(); toast(msg); }} />}
      <ConfirmDialog open={!!deletingCategory} title="Delete category?" confirmLabel="Delete category" busy={removeCategory.isPending}
        message={<>“{deletingCategory?.name}” and its {(nominees.data ?? []).filter((n) => n.category_id === deletingCategory?.id).length} nominees will be deleted. This cannot be undone. A category that already has votes cannot be deleted.</>}
        confirmText="DELETE" onConfirm={() => deletingCategory && removeCategory.mutate(deletingCategory.id)} onClose={() => setDeletingCategory(null)} />
      <ConfirmDialog open={!!deletingNominee} title="Remove nominee?" confirmLabel="Remove nominee" busy={removeNominee.isPending}
        message={<>“{deletingNominee?.name}” will be removed from this category. This cannot be undone. A nominee who already has votes cannot be deleted; withdraw them instead.</>}
        onConfirm={() => deletingNominee && removeNominee.mutate(deletingNominee.id)} onClose={() => setDeletingNominee(null)} />
    </div>
  );
}

function CategoryBlock({ category, nominees, collapsed, onToggle, onEdit, onDelete, onAdd, onEditNominee, onDeleteNominee, onWithdrawNominee, onReorder }: {
  category: Category; nominees: Nominee[]; collapsed: boolean; onToggle: () => void; onEdit: () => void; onDelete: () => void; onAdd: () => void;
  onEditNominee: (n: Nominee) => void; onDeleteNominee: (n: Nominee) => void; onWithdrawNominee: (n: Nominee) => void; onReorder: (ids: string[]) => void;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const move = (id: string, delta: number) => {
    const ids = nominees.map((n) => n.id); const i = ids.indexOf(id); const j = i + delta;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]]; onReorder(ids);
  };
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={onToggle} aria-expanded={!collapsed} className="flex min-w-0 items-center gap-2 text-left">
          <Icon name="expand_more" className={cn("text-title-md transition-transform", collapsed && "-rotate-90")} />
          <h2 className="truncate text-headline-sm text-primary">{category.name}</h2>
          <Badge>{KINDS.find((k) => k.value === category.nominee_kind)?.label}</Badge>
          <span className="text-body-sm text-muted-text">{nominees.length}</span>
        </button>
        <div className="flex items-center gap-1.5">
          <IconButton icon="edit" label={`Edit ${category.name}`} onClick={onEdit} />
          <IconButton icon="delete" tone="danger" label={`Delete ${category.name}`} onClick={onDelete} />
        </div>
      </div>
      {!collapsed && (
        <div className="divide-y divide-outline overflow-hidden rounded-lg border border-outline bg-surface-card shadow-sm">
          {nominees.map((n, i) => (
            <div key={n.id} draggable onDragStart={() => setDragging(n.id)} onDragEnd={() => { setDragging(null); setOver(null); }}
              onDragOver={(e) => { e.preventDefault(); setOver(n.id); }}
              onDrop={() => { if (!dragging || dragging === n.id) return; const ids = nominees.map((x) => x.id).filter((x) => x !== dragging); ids.splice(ids.indexOf(n.id) + (nominees.findIndex((x) => x.id === dragging) < i ? 1 : 0), 0, dragging); onReorder(ids); }}
              className={cn("flex items-center justify-between gap-3 px-4 py-3", dragging === n.id && "opacity-50", over === n.id && dragging && dragging !== n.id && "bg-info-bg")}>
              <div className="flex min-w-0 items-center gap-3">
                <Icon name="drag_indicator" className="cursor-grab text-title-md text-muted-text" />
                <Avatar src={n.image_url} name={n.name} />
                <div className="min-w-0">
                  <p className={cn("truncate text-label-lg text-primary", n.withdrawn && "text-muted-text line-through")}>{n.work_title ? `${n.work_title} — ${n.name}` : n.name}</p>
                  {n.withdrawn && <p className="text-body-sm text-danger">Withdrawn: hidden from voting and the public, votes kept</p>}
                  {n.details.length > 0 && <p className="truncate text-body-sm text-muted-text">{n.details.map((d) => `${d.label}: ${d.value}`).join(" · ")}</p>}
                  {filledLinks(n.links).length > 0 && <p className="mt-0.5 flex items-center gap-1" aria-label={`Links: ${filledLinks(n.links).map((l) => l.label).join(", ")}`}>{filledLinks(n.links).map((l) => <span key={l.key} title={l.label} style={{ color: PLATFORM_COLOR[l.key] }}><PlatformIcon platform={l.key} className="h-4 w-4" /></span>)}</p>}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <IconButton icon="arrow_upward" label={`Move ${n.name} up`} disabled={i === 0} onClick={() => move(n.id, -1)} className="hidden sm:block" />
                <IconButton icon="arrow_downward" label={`Move ${n.name} down`} disabled={i === nominees.length - 1} onClick={() => move(n.id, 1)} className="hidden sm:block" />
                <IconButton icon="edit" label={`Edit ${n.name}`} onClick={() => onEditNominee(n)} />
                <IconButton icon={n.withdrawn ? "undo" : "person_off"} label={n.withdrawn ? `Reinstate ${n.name}` : `Withdraw ${n.name} from voting`} onClick={() => onWithdrawNominee(n)} />
                <IconButton icon="delete" tone="danger" label={`Delete ${n.name}`} onClick={() => onDeleteNominee(n)} />
              </div>
            </div>
          ))}
          <button type="button" onClick={onAdd} className="flex w-full items-center justify-center gap-2 px-4 py-3 text-label-md text-primary transition-colors hover:bg-surface-subtle">
            <Icon name="add_circle" className="text-title-md" />Add nominee
          </button>
        </div>
      )}
    </section>
  );
}

function CategoryModal({ category, onClose, onSaved }: { category: Category; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(category.name);
  const [description, setDescription] = useState(category.description ?? "");
  const [kind, setKind] = useState(category.nominee_kind);
  const toast = useToast();
  const save = useMutation({ mutationFn: () => adminAPI.updateCategory(category.id, { name: name.trim(), description: description.trim() || null, nominee_kind: kind }), onSuccess: onSaved, onError: (e) => toast((e as Error).message, "error") });
  return (
    <Modal open title="Edit Category" onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button busy={save.isPending} disabled={!name.trim()} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="flex flex-col gap-4">
        <label className="flex flex-col gap-1.5"><span className="label">Name</span><input className="field" value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label className="flex flex-col gap-1.5"><span className="label">Description</span><textarea className="field" rows={3} value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        <label className="flex flex-col gap-1.5"><span className="label">Nominees are</span>
          <select className="field" value={kind} onChange={(e) => setKind(e.target.value as NomineeKind)}>{KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}</select>
        </label>
      </div>
    </Modal>
  );
}

function NomineeModal({ category, nominee, onClose, onSaved }: { category: Category; nominee?: Nominee; onClose: () => void; onSaved: (message: string) => void }) {
  const [name, setName] = useState(nominee?.name ?? "");
  const [workTitle, setWorkTitle] = useState(nominee?.work_title ?? "");
  const [bio, setBio] = useState(nominee?.bio ?? "");
  const [bioPreview, setBioPreview] = useState(false);
  const [image, setImage] = useState<string | null>(nominee?.image_url ?? null);
  const [details, setDetails] = useState<NomineeDetail[]>(nominee?.details.length ? nominee.details : [{ label: "", value: "" }]);
  const [links, setLinks] = useState<NomineeLinks>(nominee?.links ?? {});
  const [touched, setTouched] = useState(false);
  const toast = useToast();
  const needsWork = category.nominee_kind !== "artist";
  const workLabel = category.nominee_kind === "song" ? "Song title" : "Album title";
  const badLinks = PLATFORMS.filter((p) => (links[p.key] ?? "").trim() && !LINK_PATTERN.test((links[p.key] ?? "").trim())).map((p) => p.key);
  const nameError = touched && !name.trim() ? "Enter the nominee's name." : "";
  const workError = touched && needsWork && !workTitle.trim() ? `Enter the ${workLabel.toLowerCase()}.` : "";
  const valid = Boolean(name.trim()) && (!needsWork || Boolean(workTitle.trim())) && badLinks.length === 0 && bio.length <= BIO_MAX;
  const save = useMutation({
    mutationFn: () => {
      const cleanLinks = Object.fromEntries(PLATFORMS.flatMap((p) => (links[p.key] ?? "").trim() ? [[p.key, (links[p.key] ?? "").trim()]] : []));
      const input = { name: name.trim(), work_title: needsWork ? workTitle.trim() || null : null, bio: bio.trim() || null, image_url: image, links: cleanLinks,
        details: details.filter((d) => d.label.trim() && d.value.trim()).map((d) => ({ label: d.label.trim(), value: d.value.trim() })) };
      return nominee ? adminAPI.updateNominee(nominee.id, input) : adminAPI.createNominee(category.id, input);
    },
    onSuccess: (n) => onSaved(nominee ? "Nominee saved." : `Added ${n.name} to ${category.name}.`),
    onError: (e) => toast((e as Error).message, "error"),
  });
  const submit = () => { setTouched(true); if (valid) save.mutate(); };
  // "youtube.com/@x" → "https://youtube.com/@x", so a pasted address without https:// still works.
  const tidyLink = (key: Platform) => {
    const value = (links[key] ?? "").trim();
    if (value && !/^https?:\/\//i.test(value) && /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(value)) setLinks({ ...links, [key]: `https://${value}` });
  };
  return (
    <Modal open size="lg" title={nominee ? `Edit ${nominee.name}` : "Add Nominee"} onClose={onClose}
      footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button busy={save.isPending} disabled={touched && !valid} onClick={submit}>{nominee ? "Save changes" : "Add nominee"}</Button></>}>
      <form className="flex flex-col gap-6" noValidate onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <p className="-mt-2 text-body-sm text-muted-text">Category: <strong className="text-primary">{category.name}</strong></p>

        <FormSection title="Nominee" hint="How the nominee appears on the vote page and their profile.">
          <div className={cn("grid gap-4", needsWork && "sm:grid-cols-2")}>
            <Field label={needsWork ? "Artist name" : "Name"} required error={nameError}>
              <input className="field" value={name} onChange={(e) => setName(e.target.value)} onBlur={() => setTouched(true)} placeholder="e.g. Alpha Musa" aria-invalid={Boolean(nameError)} autoFocus />
            </Field>
            {needsWork && <Field label={workLabel} required error={workError}>
              <input className="field" value={workTitle} onChange={(e) => setWorkTitle(e.target.value)} placeholder={category.nominee_kind === "song" ? "e.g. Koboko Nights" : "e.g. West Nile Stories"} aria-invalid={Boolean(workError)} />
            </Field>}
          </div>
          <ImagePicker label="Photo" shape="square" value={image} onChange={setImage} hint="Portrait or cover art. PNG, JPG or WebP up to 15 MB. It is resized automatically." />
        </FormSection>

        <FormSection title="Biography" hint="Optional. Shown on the nominee's profile.">
          <div className="flex items-center justify-between gap-3">
            <p className="text-body-sm text-muted-text">Formatting: <code>**bold**</code>, <code>*italic*</code>, <code>[link text](https://…)</code>, <code>- list item</code></p>
            <div className="flex shrink-0 rounded-md border border-outline p-0.5 text-label-sm" role="tablist" aria-label="Biography view">
              <button type="button" role="tab" aria-selected={!bioPreview} onClick={() => setBioPreview(false)} className={cn("rounded px-2.5 py-1", !bioPreview ? "bg-primary text-on-primary" : "text-muted-text")}>Write</button>
              <button type="button" role="tab" aria-selected={bioPreview} onClick={() => setBioPreview(true)} className={cn("rounded px-2.5 py-1", bioPreview ? "bg-primary text-on-primary" : "text-muted-text")}>Preview</button>
            </div>
          </div>
          {bioPreview
            ? <div className="admin-markdown min-h-[132px] rounded-md border border-outline bg-surface-subtle p-3 text-body-md">{bio.trim() ? <Markdown text={bio} /> : <p className="text-muted-text">Nothing to preview yet.</p>}</div>
            : <textarea className="field" rows={5} value={bio} onChange={(e) => setBio(e.target.value)} aria-label="Biography" placeholder="A few lines about the nominee and their work." />}
          <p className={cn("self-end text-caption", bio.length > BIO_MAX ? "text-on-danger-bg" : "text-muted-text")}>{bio.length.toLocaleString()} / {BIO_MAX.toLocaleString()}</p>
        </FormSection>

        <FormSection title="Links" hint="Optional. Each link you add shows as an icon on the nominee's profile. Leave the rest empty.">
          <div className="grid gap-3 sm:grid-cols-2">
            {PLATFORMS.map((p) => {
              const bad = badLinks.includes(p.key);
              return (
                <label key={p.key} className="flex flex-col gap-1">
                  <span className="flex items-center gap-2 text-label-sm text-on-surface">
                    <span style={{ color: PLATFORM_COLOR[p.key] }}><PlatformIcon platform={p.key} className="h-5 w-5" /></span>{p.label}
                  </span>
                  <input className="field-sm" type="url" inputMode="url" value={links[p.key] ?? ""} placeholder={p.placeholder} aria-invalid={bad}
                    onChange={(e) => setLinks({ ...links, [p.key]: e.target.value })} onBlur={() => tidyLink(p.key)} />
                  {bad && <span className="text-caption text-on-danger-bg">Enter a full address starting with https://</span>}
                </label>
              );
            })}
          </div>
        </FormSection>

        <FormSection title="Details" hint="Optional facts such as genre or record label.">
          {details.map((d, i) => (
            <div key={i} className="grid grid-cols-[1fr_1fr_auto] gap-2">
              <input className="field-sm" placeholder="Label (e.g. Genre)" aria-label="Detail label" value={d.label} onChange={(e) => setDetails(details.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
              <input className="field-sm" placeholder="Value (e.g. Afrobeat)" aria-label="Detail value" value={d.value} onChange={(e) => setDetails(details.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} />
              <IconButton icon="close" label="Remove detail" onClick={() => setDetails(details.length > 1 ? details.filter((_, j) => j !== i) : [{ label: "", value: "" }])} />
            </div>
          ))}
          <button type="button" onClick={() => setDetails([...details, { label: "", value: "" }])} className="self-start text-label-sm text-secondary hover:underline">+ Add detail</button>
        </FormSection>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}

const BIO_MAX = 2000;

function FormSection({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-3 border-t border-outline pt-5 first-of-type:border-t-0 first-of-type:pt-0">
      <legend className="sr-only">{title}</legend>
      <div><h3 className="text-title-md text-primary" aria-hidden="true">{title}</h3>{hint && <p className="text-body-sm text-muted-text">{hint}</p>}</div>
      {children}
    </fieldset>
  );
}

function Field({ label, required, error, children }: { label: string; required?: boolean; error?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="label">{label}{required && <span className="text-on-danger-bg" aria-hidden="true"> *</span>}</span>
      {children}
      {error && <span className="text-caption text-on-danger-bg" role="alert">{error}</span>}
    </label>
  );
}
