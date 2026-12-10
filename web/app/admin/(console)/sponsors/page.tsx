"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { EventHeader, PageTitle } from "@/components/admin/event-header";
import { Button, IconButton } from "@/components/admin/ui/button";
import { Icon } from "@/components/admin/ui/icon";
import { ConfirmDialog, Modal } from "@/components/admin/ui/modal";
import { Avatar, Badge, EmptyState, ErrorNote, ImagePicker, Loading, Switch } from "@/components/admin/ui/misc";
import { useToast } from "@/components/admin/ui/toast";
import { adminAPI } from "@/lib/admin/admin-api";
import { keys, useEdition } from "@/lib/admin/hooks";
import type { Edition, Sponsor, SponsorInput, SponsorPlacement } from "@/lib/admin/types";
import { cn } from "@/lib/utils";

const TIERS: { value: Sponsor["tier"]; label: string; hint: string }[] = [
  { value: "partner", label: "Partner", hint: "Shown first, and in the moving board under the homepage hero." },
  { value: "sponsor", label: "Sponsor", hint: "Shown after partners." },
];
const tierLabel = (t: Sponsor["tier"]) => TIERS.find((x) => x.value === t)?.label ?? t;
const host = (url?: string | null) => { try { return url ? new URL(url).host : null; } catch { return url; } };

export default function SponsorsPage() {
  const { edition } = useEdition();
  const client = useQueryClient();
  const toast = useToast();
  const sponsors = useQuery({ queryKey: keys.sponsors(edition.id), queryFn: () => adminAPI.sponsors(edition.id) });
  const [query, setQuery] = useState("");
  const [tier, setTier] = useState<"all" | Sponsor["tier"]>("all");
  const [form, setForm] = useState<{ sponsor?: Sponsor } | null>(null);
  const [deleting, setDeleting] = useState<Sponsor | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const refresh = () => Promise.all([client.invalidateQueries({ queryKey: keys.sponsors(edition.id) }), client.invalidateQueries({ queryKey: keys.editions })]);
  const fail = (e: unknown) => toast((e as Error).message, "error");

  const update = useMutation({ mutationFn: ({ id, input }: { id: string; input: Partial<SponsorInput> }) => adminAPI.updateSponsor(id, input), onSuccess: refresh, onError: fail });
  const remove = useMutation({ mutationFn: (id: string) => adminAPI.deleteSponsor(id), onSuccess: async () => { setDeleting(null); await refresh(); toast("Sponsor deleted."); }, onError: fail });
  const placement = useMutation({
    mutationFn: (value: SponsorPlacement) => adminAPI.updateEdition(edition.id, { sponsor_placement: value }),
    onSuccess: (updated) => { client.setQueryData(keys.editions, (list: Edition[] | undefined) => list?.map((x) => (x.id === updated.id ? updated : x))); toast("Sponsor placement saved."); }, onError: fail,
  });

  const filtering = query.trim() !== "" || tier !== "all";
  const rows = useMemo(() => (sponsors.data ?? []).filter((s) => (tier === "all" || s.tier === tier) && s.name.toLowerCase().includes(query.trim().toLowerCase())).sort((a, b) => Number(!a.edition_id) - Number(!b.edition_id) || Number(b.tier === "partner") - Number(a.tier === "partner")), [sponsors.data, query, tier]);

  async function drop(targetId: string) {
    if (!dragging || dragging === targetId || filtering) return;
    const ids = (sponsors.data ?? []).map((s) => s.id).filter((id) => id !== dragging);
    ids.splice(ids.indexOf(targetId), 0, dragging);
    client.setQueryData(keys.sponsors(edition.id), (list: Sponsor[] | undefined) => list && ids.map((id) => list.find((s) => s.id === id)!));
    try { await adminAPI.reorderSponsors(edition.id, ids); } catch (e) { fail(e); }
    await refresh();
  }

  return (
    <div className="flex flex-col gap-5">
      <PageTitle>Sponsors</PageTitle>
      <EventHeader />
      <p className="-mt-2 text-body-sm text-muted-text">Sponsors on this vote page scroll across its sponsor board. Every visible sponsor, on a vote page or not, is listed on the website&apos;s Partners &amp; Sponsors page.</p>
      <section className="card flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="flex flex-wrap items-center gap-2.5">
          <Button icon="add" onClick={() => setForm({})}>Add sponsor</Button>
          <label className="flex items-center gap-2 rounded border border-outline bg-surface-subtle px-3 py-1.5">
            <Icon name="search" className="text-title-md text-muted-text" />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search sponsors..." aria-label="Search sponsors" className="w-44 border-0 bg-transparent p-0 text-body-md focus:ring-0" />
          </label>
          <select value={tier} onChange={(e) => setTier(e.target.value as typeof tier)} aria-label="Filter by type" className="rounded border border-outline bg-surface-card py-2 pl-3 pr-8 text-body-md focus:border-secondary focus:ring-0">
            <option value="all">Partners &amp; sponsors</option>{TIERS.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </div>
        <div className="flex items-center gap-2.5">
          <span className="text-label-sm text-muted-text">Display on:</span>
          <div className="inline-flex items-center gap-1 rounded border border-outline bg-surface-subtle p-1" role="radiogroup" aria-label="Sponsor placement">
            {([["hero", "Hero banner"], ["footer", "Footer"], ["both", "Both"]] as const).map(([v, label]) => (
              <button key={v} role="radio" aria-checked={edition.sponsor_placement === v} type="button" disabled={placement.isPending} onClick={() => placement.mutate(v)} className={cn("rounded-sm px-2.5 py-1 text-label-sm", edition.sponsor_placement === v ? "bg-primary text-on-primary" : "text-muted-text hover:text-primary")}>{label}</button>
            ))}
          </div>
        </div>
      </section>
      {!filtering && (sponsors.data?.length ?? 0) > 1 && <p className="-mt-2 text-body-sm text-muted-text">Partners always appear before sponsors. Drag cards to change the order within each group.</p>}

      {sponsors.isPending ? <Loading /> : sponsors.error ? <ErrorNote error={sponsors.error} /> : !rows.length ? (
        <div className="card"><EmptyState icon="handshake" title={sponsors.data.length ? "No sponsors match" : "No sponsors yet"}>{sponsors.data.length ? "Try another search or type." : "Add your first sponsor to show it on the public website."}</EmptyState></div>
      ) : (
        <section className="grid grid-cols-1 items-stretch gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {rows.map((s) => (
            <article key={s.id} draggable={!filtering} onDragStart={() => setDragging(s.id)} onDragEnd={() => setDragging(null)} onDragOver={(e) => e.preventDefault()} onDrop={() => void drop(s.id)}
              className={cn("card flex h-full flex-col justify-between gap-4 p-5", !s.visible && "opacity-70", dragging === s.id && "opacity-40")}>
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  {!filtering && <Icon name="drag_indicator" className="cursor-grab text-title-md text-muted-text" />}
                  <Avatar src={s.logo_url} name={s.name} className="h-14 w-14 rounded-md bg-white object-contain" />
                  <div className="min-w-0">
                    <h3 className="truncate text-title-md text-primary">{s.name}</h3>
                    <div className="mt-1 flex flex-wrap gap-1.5"><Badge tone={s.tier === "partner" ? "info" : "warning"}>{tierLabel(s.tier)}</Badge>{!s.visible && <Badge>Hidden</Badge>}{!s.edition_id && <Badge>Not on this vote page</Badge>}</div>
                  </div>
                </div>
                <Switch size="sm" checked={s.visible} label={`Show ${s.name} on the website`} onChange={(v) => update.mutate({ id: s.id, input: { visible: v } })} />
              </div>
              <div className="flex items-center justify-between border-t border-outline pt-3">
                {s.website_url ? (
                  <a href={s.website_url} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 items-center gap-1.5 truncate text-label-sm text-secondary hover:underline"><Icon name="link" className="text-label-md" /><span className="truncate">{host(s.website_url)}</span></a>
                ) : <span className="text-label-sm text-muted-text">No website</span>}
                <div className="flex items-center gap-1">
                  {s.edition_id
                    ? <IconButton icon="remove_from_queue" label={`Take ${s.name} off this vote page's scrolling board`} onClick={() => update.mutate({ id: s.id, input: { edition_id: null } })} />
                    : <Button size="sm" variant="outline" onClick={() => update.mutate({ id: s.id, input: { edition_id: edition.id } })}>Add to board</Button>}
                  <IconButton icon="edit" label={`Edit ${s.name}`} onClick={() => setForm({ sponsor: s })} />
                  <IconButton icon="delete" tone="danger" label={`Delete ${s.name}`} onClick={() => setDeleting(s)} />
                </div>
              </div>
            </article>
          ))}
        </section>
      )}

      {form && <SponsorModal sponsor={form.sponsor} onClose={() => setForm(null)} onSaved={async (msg) => { setForm(null); await refresh(); toast(msg); }} />}
      <ConfirmDialog open={!!deleting} title="Delete sponsor?" confirmLabel="Delete sponsor" busy={remove.isPending}
        message={<>“{deleting?.name}” will be removed from the website. To take it down for a while instead, switch its visibility off.</>}
        onConfirm={() => deleting && remove.mutate(deleting.id)} onClose={() => setDeleting(null)} />
    </div>
  );
}

function SponsorModal({ sponsor, onClose, onSaved }: { sponsor?: Sponsor; onClose: () => void; onSaved: (message: string) => void }) {
  const { edition } = useEdition();
  const toast = useToast();
  const [v, setV] = useState<SponsorInput>({ name: sponsor?.name ?? "", logo_url: sponsor?.logo_url ?? null, website_url: sponsor?.website_url ?? "", description: sponsor?.description ?? "", tier: sponsor?.tier ?? "sponsor", visible: sponsor?.visible ?? true });
  const urlOk = !v.website_url || /^https?:\/\/[^\s.]+\.[^\s]+$/i.test(v.website_url);
  const save = useMutation({
    mutationFn: () => {
      const input = { ...v, name: v.name.trim(), website_url: v.website_url?.trim() || null, description: v.description?.trim() || null };
      return sponsor ? adminAPI.updateSponsor(sponsor.id, input) : adminAPI.createSponsor(edition.id, input);
    },
    onSuccess: () => onSaved(sponsor ? "Sponsor saved." : "Sponsor added."),
    onError: (e) => toast((e as Error).message, "error"),
  });
  return (
    <Modal open title={sponsor ? "Edit Sponsor" : "Add Sponsor"} onClose={onClose} footer={<><Button variant="outline" onClick={onClose}>Cancel</Button><Button busy={save.isPending} disabled={!v.name.trim() || !urlOk} onClick={() => save.mutate()}>Save</Button></>}>
      <div className="flex flex-col gap-4">
        <label className="flex flex-col gap-1.5"><span className="label">Name</span><input className="field" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} /></label>
        <ImagePicker label="Logo" shape="square" value={v.logo_url} onChange={(url) => setV({ ...v, logo_url: url })} hint="Transparent PNG works best, up to 15 MB" />
        <div className="flex flex-col gap-1.5">
          <span className="label">Type</span>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Type">
            {TIERS.map((t) => (
              <button key={t.value} type="button" role="radio" aria-checked={v.tier === t.value} onClick={() => setV({ ...v, tier: t.value })}
                className={cn("flex flex-col items-start gap-0.5 rounded-md border p-3 text-left transition-colors", v.tier === t.value ? "border-secondary bg-info-bg/50" : "border-outline hover:bg-surface-subtle")}>
                <span className="text-label-md text-primary">{t.label}</span><span className="text-body-sm text-muted-text">{t.hint}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-4">
          <label className="flex flex-col gap-1.5"><span className="label">Website</span>
            <input className={cn("field", !urlOk && "border-danger-solid")} placeholder="https://" value={v.website_url ?? ""} onChange={(e) => setV({ ...v, website_url: e.target.value })} />
            {!urlOk && <span className="text-body-sm text-on-danger-bg">Enter a full address starting with https://</span>}
          </label>
        </div>
        <label className="flex flex-col gap-1.5"><span className="label">Description <span className="font-normal text-muted-text">(optional)</span></span><textarea className="field" rows={3} value={v.description ?? ""} onChange={(e) => setV({ ...v, description: e.target.value })} /></label>
        <label className="flex items-center justify-between gap-3 rounded-md bg-surface-subtle px-4 py-3"><span className="label">Show on the website</span><Switch checked={v.visible} label="Show on the website" onChange={(x) => setV({ ...v, visible: x })} /></label>
      </div>
    </Modal>
  );
}
