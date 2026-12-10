"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { EventHeader, PageTitle } from "@/components/admin/event-header";
import { Button } from "@/components/admin/ui/button";
import { Icon } from "@/components/admin/ui/icon";
import { ConfirmDialog, Modal } from "@/components/admin/ui/modal";
import { Avatar, Badge, ErrorNote, ImagePicker, Loading, Switch } from "@/components/admin/ui/misc";
import { useToast } from "@/components/admin/ui/toast";
import { adminAPI } from "@/lib/admin/admin-api";
import { PUBLIC_SITE_URL, USE_MOCK_API } from "@/lib/admin/api";
import { fromEATInput, toEATInput } from "@/lib/admin/format";
import { keys, useAdmin, useEdition } from "@/lib/admin/hooks";
import type { Admin, Edition, EditionUpdate, SiteProfile, VoteBackground, VoteTemplate } from "@/lib/admin/types";
import { backgroundCSS, VOTE_BACKGROUNDS, VOTE_TEMPLATES } from "@/lib/vote-theme";
import { cn } from "@/lib/utils";

type Tab = "general" | "theme" | "advanced";
const TABS: [Tab, string, string][] = [["general", "tune", "General"], ["theme", "palette", "Theme"], ["advanced", "warning", "Advanced"]];

function useSaveEdition() {
  const { edition } = useEdition();
  const client = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: (input: EditionUpdate) => adminAPI.updateEdition(edition.id, input),
    onSuccess: (updated) => { client.setQueryData(keys.editions, (list: Edition[] | undefined) => list?.map((x) => (x.id === updated.id ? updated : x))); toast("Settings saved."); },
    onError: (e) => toast((e as Error).message, "error"),
  });
}

export default function SettingsPage() {
  const [tab, setTab] = useState<Tab>("general");
  useEffect(() => {
    const hash = { admin: "general", appearance: "theme", danger: "advanced" }[window.location.hash.slice(1)] ?? window.location.hash.slice(1);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- open the tab named in the URL after hydration
    if ((TABS.map((t) => t[0]) as string[]).includes(hash)) setTab(hash as Tab);
  }, []);
  const choose = (t: Tab) => { setTab(t); history.replaceState(null, "", `#${t}`); };
  return (
    <div className="flex flex-col gap-5">
      <PageTitle>Vote Page Settings</PageTitle>
      <EventHeader />
      <div className="flex items-center gap-6 overflow-x-auto border-b border-outline" role="tablist" aria-label="Settings sections">
        {TABS.map(([t, icon, label]) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => choose(t)} className={cn("inline-flex shrink-0 items-center gap-2 border-b-2 pb-3 text-label-md transition-colors", tab === t ? "border-secondary text-secondary" : "border-transparent text-muted-text hover:text-primary")}>
            <Icon name={icon} className="text-label-lg" />{label}
          </button>
        ))}
      </div>
      {tab === "general" && <><General /><LiveEvent /><WebsiteLinks /><Admins /></>}
      {tab === "theme" && <Theme />}
      {tab === "advanced" && <Advanced />}
    </div>
  );
}

function General() {
  const { edition } = useEdition();
  const save = useSaveEdition();
  const [v, setV] = useState({ name: edition.name, slug: edition.slug, description: edition.description ?? "", opens: toEATInput(edition.voting_opens_at_utc), closes: toEATInput(edition.voting_closes_at_utc), results: edition.show_public_results, nominations: edition.nominations_open, logo: edition.logo_url ?? null, cover: edition.cover_url ?? null });
  const badOrder = v.opens && v.closes && v.opens >= v.closes;
  return (
    <form className="card flex flex-col gap-5 p-6" onSubmit={(e) => { e.preventDefault(); if (!v.name.trim() || badOrder) return; save.mutate({ name: v.name.trim(), slug: v.slug.trim(), description: v.description.trim() || null, voting_opens_at_utc: fromEATInput(v.opens), voting_closes_at_utc: fromEATInput(v.closes), show_public_results: v.results, nominations_open: v.nominations, logo_url: v.logo, cover_url: v.cover }); }}>
      <div>
        <h2 className="text-headline-sm text-primary">Page settings</h2>
        <p className="text-body-sm text-muted-text">The name, address, images and voting window of this vote page.</p>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <ImagePicker label="Logo" shape="square" value={v.logo} onChange={(url) => setV({ ...v, logo: url })} hint="Square PNG or JPG, up to 15 MB" />
        <ImagePicker label="Cover image" shape="square" value={v.cover} onChange={(url) => setV({ ...v, cover: url })} hint="Wide image shown at the top of the vote page, up to 15 MB" />
      </div>
      <label className="flex flex-col gap-1.5"><span className="label">Vote Page Name</span><input className="field" value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} required /></label>
      <label className="flex flex-col gap-1.5"><span className="label">Public URL Slug</span>
        <span className="flex items-center overflow-hidden rounded border border-outline bg-surface-subtle">
          <span className="border-r border-outline px-3.5 py-2.5 text-body-md text-muted-text">{PUBLIC_SITE_URL.replace(/^https?:\/\//, "")}/vote/</span>
          <input className="flex-1 border-0 bg-surface-card px-3.5 py-2.5 text-body-md focus:ring-0" value={v.slug} onChange={(e) => setV({ ...v, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "-") })} />
        </span>
      </label>
      <label className="flex flex-col gap-1.5"><span className="label">Description</span><textarea className="field" rows={3} value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></label>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5"><span className="label">Voting opens (EAT)</span><input type="datetime-local" className="field" value={v.opens} onChange={(e) => setV({ ...v, opens: e.target.value })} /></label>
        <label className="flex flex-col gap-1.5"><span className="label">Voting closes (EAT)</span><input type="datetime-local" className={cn("field", badOrder && "border-danger-solid")} value={v.closes} onChange={(e) => setV({ ...v, closes: e.target.value })} />
          {badOrder && <span className="text-body-sm text-on-danger-bg">Closing time must be after opening time.</span>}</label>
      </div>
      <label className="flex items-center justify-between gap-4 rounded-md bg-surface-subtle px-4 py-3">
        <span><span className="label block">Show live results to the public</span><span className="text-body-sm text-muted-text">Provisional vote counts appear on the public results page while voting is open.</span></span>
        <Switch checked={v.results} label="Show live results to the public" onChange={(x) => setV({ ...v, results: x })} />
      </label>
      <label className="flex items-center justify-between gap-4 rounded-md bg-surface-subtle px-4 py-3">
        <span><span className="label block">Public nominations</span><span className="text-body-sm text-muted-text">Show the nomination form to visitors.</span></span>
        <Switch checked={v.nominations} label="Public nominations" onChange={(x) => setV({ ...v, nominations: x })} />
      </label>
      <div className="flex justify-end border-t border-outline pt-4"><Button type="submit" busy={save.isPending} disabled={!v.name.trim() || !!badOrder}>Save Changes</Button></div>
    </form>
  );
}

const SOCIAL_FIELDS: [keyof SiteProfile, string, string][] = [
  ["instagram_url", "Instagram", "https://instagram.com/…"],
  ["facebook_url", "Facebook", "https://facebook.com/…"],
  ["tiktok_url", "TikTok", "https://tiktok.com/@…"],
  ["x_url", "X", "https://x.com/…"],
  ["youtube_url", "YouTube", "https://youtube.com/@…"],
  ["whatsapp_channel_url", "WhatsApp Channel invitation", "https://whatsapp.com/channel/…"],
];

/** Social links shown in the website's top bar; the WhatsApp link also drives the navbar's WhatsApp Channel button. */
function WebsiteLinks() {
  const profile = useQuery({ queryKey: keys.siteProfile, queryFn: adminAPI.siteProfile });
  if (profile.isPending) return <Loading />;
  if (profile.error) return <ErrorNote error={profile.error} />;
  return <WebsiteLinksForm initial={profile.data} />;
}

function WebsiteLinksForm({ initial }: { initial: SiteProfile }) {
  const client = useQueryClient();
  const toast = useToast();
  const [v, setV] = useState(initial);
  const bad = (url: string) => Boolean(url.trim()) && !/^https?:\/\/\S+\.\S+$/i.test(url.trim());
  const save = useMutation({
    mutationFn: () => adminAPI.updateSiteProfile(v),
    onSuccess: (updated) => { client.setQueryData(keys.siteProfile, updated); setV(updated); toast("Website links saved."); },
    onError: (e) => toast((e as Error).message, "error"),
  });
  const invalid = SOCIAL_FIELDS.some(([field]) => bad(v[field]));
  return (
    <form className="card flex flex-col gap-5 p-6" onSubmit={(e) => { e.preventDefault(); if (!invalid) save.mutate(); }}>
      <div>
        <h2 className="text-headline-sm text-primary">Website links</h2>
        <p className="text-body-sm text-muted-text">Shown as icons in the website&apos;s top bar. Leave a field empty to hide that icon. The WhatsApp link is also used by the navbar&apos;s WhatsApp Channel button.</p>
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {SOCIAL_FIELDS.map(([field, label, placeholder]) => (
          <label key={field} className="flex flex-col gap-1.5"><span className="label">{label}</span>
            <input className={cn("field", bad(v[field]) && "border-danger-solid")} type="url" inputMode="url" value={v[field]} placeholder={placeholder} onChange={(e) => setV({ ...v, [field]: e.target.value })} />
            {bad(v[field]) && <span className="text-body-sm text-on-danger-bg">Enter a full address starting with https://.</span>}
          </label>
        ))}
      </div>
      <div className="flex justify-end border-t border-outline pt-4"><Button type="submit" busy={save.isPending} disabled={invalid}>Save links</Button></div>
    </form>
  );
}

function Admins() {
  const me = useAdmin();
  const client = useQueryClient();
  const toast = useToast();
  const admins = useQuery({ queryKey: keys.admins, queryFn: adminAPI.admins });
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [deleting, setDeleting] = useState<Admin | null>(null);
  const isSuper = me.role === "super_admin";
  const create = useMutation({
    mutationFn: () => adminAPI.createAdmin({ name: name.trim(), email: email.trim() }),
    onSuccess: async (a) => { setName(""); setEmail(""); setAdding(false); await client.invalidateQueries({ queryKey: keys.admins }); toast(`Invitation sent to ${a.email}.`); },
    onError: (e) => toast((e as Error).message, "error"),
  });
  const remove = useMutation({
    mutationFn: (id: string) => adminAPI.deleteAdmin(id),
    onSuccess: async () => { setDeleting(null); await client.invalidateQueries({ queryKey: keys.admins }); toast("Administrator removed."); },
    onError: (e) => toast((e as Error).message, "error"),
  });
  return (
    <section className="card flex flex-col gap-5 p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-headline-sm text-primary">Administrators</h2>
          <p className="text-body-sm text-muted-text">One Super Admin manages console access. The Super Admin can add or delete other admins, and cannot be deleted.</p>
        </div>
        {isSuper && !adding && <Button icon="person_add" onClick={() => setAdding(true)}>Add Admin</Button>}
      </div>
      {adding && (
        <form className="grid grid-cols-1 items-end gap-3 rounded-md border border-outline bg-surface-subtle p-4 md:grid-cols-3" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
          <label className="flex flex-col gap-1"><span className="text-label-sm text-primary">Full Name</span><input className="field-sm" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Full name" /></label>
          <label className="flex flex-col gap-1"><span className="text-label-sm text-primary">Email Address</span><input className="field-sm" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.org" /></label>
          <div className="flex items-center gap-2">
            <Button type="submit" busy={create.isPending} disabled={!name.trim() || !/^\S+@\S+\.\S+$/.test(email.trim())}>Send invite</Button>
            <Button variant="outline" onClick={() => setAdding(false)}>Cancel</Button>
          </div>
          <p className="text-body-sm text-muted-text md:col-span-3">They get an email to set their own password. You never choose or see it.</p>
        </form>
      )}
      {admins.isPending ? <Loading /> : admins.error ? <ErrorNote error={admins.error} /> : (
        <div className="overflow-x-auto rounded-md border border-outline">
          <table className="w-full min-w-[640px] border-collapse text-left">
            <thead><tr className="border-b border-outline bg-surface-subtle text-label-sm uppercase text-muted-text"><th className="px-4 py-3">Administrator</th><th className="px-4 py-3">Role</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Actions</th></tr></thead>
            <tbody className="divide-y divide-outline">
              {[...admins.data].sort((a, b) => Number(b.role === "super_admin") - Number(a.role === "super_admin")).map((a) => (
                <tr key={a.id} className={cn(a.role === "super_admin" && "bg-info-bg/40")}>
                  <td className="px-4 py-3.5"><div className="flex items-center gap-3">
                    <Avatar src={a.avatar_url} name={a.name} className={a.role === "super_admin" ? "bg-primary text-on-primary" : ""} />
                    <div className="flex flex-col"><span className="text-label-md text-primary">{a.name}{a.id === me.id && <span className="text-muted-text"> (you)</span>}</span><span className="text-body-sm text-muted-text">{a.email}</span></div>
                  </div></td>
                  <td className="px-4 py-3.5">{a.role === "super_admin" ? <Badge tone="warning"><Icon name="shield_person" className="text-label-sm" />Super Admin</Badge> : <Badge>Admin</Badge>}</td>
                  <td className="px-4 py-3.5">{a.status === "active" ? <Badge tone="success">Active</Badge> : <Badge tone="info">Invited</Badge>}</td>
                  <td className="px-4 py-3.5 text-right">
                    {a.role === "super_admin"
                      ? <span className="inline-flex items-center gap-1.5 rounded bg-surface-subtle px-3 py-1.5 text-label-sm text-muted-text" title="The Super Admin cannot be deleted"><Icon name="lock" className="text-label-sm" />Protected</span>
                      : isSuper ? <Button size="sm" variant="danger" icon="delete" onClick={() => setDeleting(a)}>Delete</Button> : <span className="text-body-sm text-muted-text">—</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!isSuper && <p className="text-body-sm text-muted-text">Only the Super Admin can add or remove administrators.</p>}
      <ConfirmDialog open={!!deleting} title="Remove administrator?" confirmLabel="Remove admin" busy={remove.isPending}
        message={<>{deleting?.name} ({deleting?.email}) will lose access to the admin console immediately.</>}
        onConfirm={() => deleting && remove.mutate(deleting.id)} onClose={() => setDeleting(null)} />
    </section>
  );
}

/** The awards ceremony counted down to on the homepage ("2026 Live Event"). */
function LiveEvent() {
  const { edition } = useEdition();
  const save = useSaveEdition();
  const [v, setV] = useState({ title: edition.event_title ?? "", at: toEATInput(edition.event_at_utc ?? null), venue: edition.event_venue ?? "", watch: edition.watch_url ?? "" });
  const badURL = Boolean(v.watch.trim()) && !/^https?:\/\/\S+\.\S+$/i.test(v.watch.trim());
  return (
    <form className="card flex flex-col gap-5 p-6" onSubmit={(e) => { e.preventDefault(); if (badURL) return; save.mutate({ event_title: v.title.trim() || null, event_at_utc: fromEATInput(v.at), event_venue: v.venue.trim() || null, watch_url: v.watch.trim() || null }); }}>
      <div>
        <h2 className="text-headline-sm text-primary">Live event</h2>
        <p className="text-body-sm text-muted-text">The homepage counts down to this date, with How to Watch and Add to Calendar buttons. Leave the date empty to use 31 December at 19:00 EAT.</p>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className="flex flex-col gap-1.5"><span className="label">Title</span><input className="field" value={v.title} placeholder={`${edition.year} Live Event`} onChange={(e) => setV({ ...v, title: e.target.value })} /></label>
        <label className="flex flex-col gap-1.5"><span className="label">Starts (EAT)</span><input type="datetime-local" className="field" value={v.at} onChange={(e) => setV({ ...v, at: e.target.value })} /></label>
        <label className="flex flex-col gap-1.5"><span className="label">Venue <span className="font-normal text-muted-text">(optional)</span></span><input className="field" value={v.venue} placeholder="Koboko" onChange={(e) => setV({ ...v, venue: e.target.value })} /></label>
        <label className="flex flex-col gap-1.5"><span className="label">How to Watch link <span className="font-normal text-muted-text">(optional)</span></span>
          <input className={cn("field", badURL && "border-danger-solid")} type="url" inputMode="url" value={v.watch} placeholder="https://youtube.com/…" onChange={(e) => setV({ ...v, watch: e.target.value })} />
          {badURL && <span className="text-body-sm text-on-danger-bg">Enter a full address starting with https://.</span>}
        </label>
      </div>
      <div className="flex justify-end border-t border-outline pt-4"><Button type="submit" busy={save.isPending} disabled={badURL}>Save event</Button></div>
    </form>
  );
}

const isHex = (value: string) => /^#[0-9a-f]{6}$/i.test(value);

function ColorField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const [text, setText] = useState(value);
  useEffect(() => { setText(value); }, [value]); // eslint-disable-line react-hooks/set-state-in-effect -- keep the text box in step with the swatch
  return (
    <label className="flex flex-col gap-1.5"><span className="label">{label}</span>
      <span className={cn("flex items-center gap-3 rounded border bg-surface-card px-2 py-1.5", isHex(text) ? "border-outline" : "border-danger-solid")}>
        <input type="color" aria-label={`${label} swatch`} value={isHex(value) ? value : "#000000"} onChange={(e) => onChange(e.target.value)} className="h-8 w-10 cursor-pointer rounded border-0 bg-transparent p-0" />
        <input className="w-full border-0 bg-transparent p-0 font-mono text-body-md focus:ring-0" value={text} spellCheck={false} maxLength={7}
          onChange={(e) => { const next = e.target.value.startsWith("#") ? e.target.value : `#${e.target.value}`; setText(next); if (isHex(next)) onChange(next.toLowerCase()); }} />
      </span>
    </label>
  );
}

function TemplatePreview({ template }: { template: VoteTemplate }) {
  const bar = "rounded-full bg-white/85";
  return (
    <div className="relative h-28 overflow-hidden rounded-md p-3" style={{ background: backgroundCSS("sunset") }} aria-hidden="true">
      {template === "cards" && <div className="flex flex-col gap-1.5">{[0, 1, 2].map((i) => <div key={i} className="flex items-center gap-2 rounded-full bg-white/90 p-1"><span className="h-5 w-5 rounded-full bg-orange-300" /><span className="h-1.5 w-16 rounded-full bg-neutral-300" /></div>)}</div>}
      {template === "progress" && <div className="flex flex-col gap-2.5 pt-1">{[80, 55, 30].map((w) => <div key={w} className="flex flex-col gap-1"><span className={cn(bar, "h-1.5 w-14")} /><span className="h-2 rounded-full bg-white/30"><span className={cn(bar, "block h-2")} style={{ width: `${w}%` }} /></span></div>)}</div>}
      {template === "grid" && <div className="grid grid-cols-3 gap-1.5">{[0, 1, 2, 3, 4, 5].map((i) => <span key={i} className="h-10 rounded bg-white/85" />)}</div>}
    </div>
  );
}

function Theme() {
  const { edition } = useEdition();
  const save = useSaveEdition();
  const [v, setV] = useState({ text: edition.theme_text_color ?? "#ffffff", bg: edition.theme_bg_color ?? "#3d1f18", template: (edition.theme_template ?? "grid") as VoteTemplate, background: (edition.theme_background ?? "sunset") as VoteBackground });
  const strip = useRef<HTMLDivElement>(null);
  const scroll = (dir: number) => strip.current?.scrollBy({ left: dir * 240, behavior: "smooth" });
  const valid = isHex(v.text) && isHex(v.bg);
  return (
    <form className="card flex flex-col gap-7 p-6" onSubmit={(e) => { e.preventDefault(); if (valid) save.mutate({ theme_text_color: v.text, theme_bg_color: v.bg, theme_template: v.template, theme_background: v.background }); }}>
      <section className="flex flex-col gap-3">
        <h2 className="text-headline-sm text-primary">Theme Colors</h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <ColorField label="Text Color" value={v.text} onChange={(text) => setV({ ...v, text })} />
          <ColorField label="Background Color" value={v.bg} onChange={(bg) => setV({ ...v, bg })} />
        </div>
        <p className="text-body-sm text-muted-text">These colors are applied to your live vote page. The background color shows wherever no background image is set.</p>
      </section>
      <section className="flex flex-col gap-3">
        <div><h2 className="text-headline-sm text-primary">Template</h2><p className="text-body-sm text-muted-text">Choose how nominees are displayed on your page</p></div>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3" role="radiogroup" aria-label="Template">
          {VOTE_TEMPLATES.map((t) => {
            const on = v.template === t.value;
            return (
              <button key={t.value} type="button" role="radio" aria-checked={on} onClick={() => setV({ ...v, template: t.value })}
                className={cn("relative flex flex-col gap-3 rounded-lg border-2 p-2.5 text-left transition-colors", on ? "border-primary" : "border-outline hover:border-outline-strong")}>
                <TemplatePreview template={t.value} />
                <span className="px-1 pb-1"><span className="block text-label-lg text-primary">{t.label}</span><span className="text-body-sm text-muted-text">{t.hint}</span></span>
                {on && <span className="absolute right-4 top-4 flex h-6 w-6 items-center justify-center rounded-full bg-primary text-on-primary"><Icon name="check" className="text-label-lg" /></span>}
              </button>
            );
          })}
        </div>
      </section>
      <section className="flex flex-col gap-3">
        <div><h2 className="text-headline-sm text-primary">Background Image</h2><p className="text-body-sm text-muted-text">Optionally set a background image for your vote page</p></div>
        <div className="relative">
          <button type="button" aria-label="Scroll backgrounds left" onClick={() => scroll(-1)} className="absolute left-0 top-1/2 z-10 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-outline bg-surface-card shadow"><Icon name="chevron_left" /></button>
          <div ref={strip} className="flex gap-3 overflow-x-auto scroll-smooth px-10 py-1 [scrollbar-width:none]" role="radiogroup" aria-label="Background image">
            {VOTE_BACKGROUNDS.map((b) => {
              const on = v.background === b.value;
              return (
                <button key={b.value} type="button" role="radio" aria-checked={on} title={b.label} onClick={() => setV({ ...v, background: b.value })}
                  className={cn("relative flex h-20 w-28 shrink-0 items-center justify-center rounded-md border-2 text-label-md", on ? "border-primary ring-2 ring-primary/20" : "border-outline")}
                  style={{ background: b.value === "none" ? undefined : b.css }}>
                  {b.value === "none" ? <span className="text-muted-text">None</span> : b.value === "gradient" ? <span className="text-primary">Gradient</span> : <span className="sr-only">{b.label}</span>}
                  {on && <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-primary text-on-primary"><Icon name="check" className="text-label-md" /></span>}
                </button>
              );
            })}
          </div>
          <button type="button" aria-label="Scroll backgrounds right" onClick={() => scroll(1)} className="absolute right-0 top-1/2 z-10 flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-full border border-outline bg-surface-card shadow"><Icon name="chevron_right" /></button>
        </div>
      </section>
      <div className="flex justify-end border-t border-outline pt-4"><Button type="submit" busy={save.isPending} disabled={!valid}>Save</Button></div>
    </form>
  );
}

type DangerAction = "votes" | "nominees" | "categories" | "page";
const DANGER: { action: DangerAction; title: string; text: string; button: string; superOnly?: boolean }[] = [
  { action: "votes", title: "Clear all votes", text: "Resets every count to zero by voiding the votes. The votes are kept on record with your reason, and voters can vote again straight away. Categories and nominees stay.", button: "Clear votes", superOnly: true },
  { action: "nominees", title: "Delete all nominees", text: "Removes every nominee and their images. Only possible while no votes have been cast; after that, withdraw a nominee instead.", button: "Delete nominees" },
  { action: "categories", title: "Delete all categories", text: "Removes every category with its nominees and nominations. Only possible while no votes have been cast.", button: "Delete categories" },
  { action: "page", title: "Delete this vote page", text: "Removes the page and its link, with its categories, nominees and votes. You choose whether its sponsors go too. News, the gallery and site content are never affected.", button: "Delete vote page", superOnly: true },
];

function Advanced() {
  const { edition } = useEdition();
  const me = useAdmin();
  const router = useRouter();
  const client = useQueryClient();
  const toast = useToast();
  const [action, setAction] = useState<DangerAction | null>(null);
  const [password, setPassword] = useState("");
  const [reason, setReason] = useState("");
  const [scope, setScope] = useState<"page" | "everything">("page");
  const [resetOpen, setResetOpen] = useState(false);
  const current = DANGER.find((d) => d.action === action);
  const close = () => { setAction(null); setPassword(""); setReason(""); setScope("page"); };
  const run = useMutation({
    mutationFn: async () => {
      if (action === "page") { await adminAPI.deleteEdition(edition.id, password, scope === "everything"); return null; }
      return adminAPI.clearEdition(edition.id, action!, password, reason.trim());
    },
    onSuccess: async (result) => {
      const was = action;
      close();
      if (was === "page") { await client.invalidateQueries(); toast(scope === "everything" ? "Vote page and its sponsors deleted." : "Vote page deleted. Its sponsors were kept."); router.replace("/admin/dashboard"); return; }
      await client.invalidateQueries();
      toast(was === "votes" ? `Votes cleared (${result?.deleted ?? 0} voided and kept on record).` : `${current?.title.replace("Delete all ", "").replace(/^./, (c) => c.toUpperCase())} deleted (${result?.deleted ?? 0}).`);
    },
    onError: (e) => toast((e as Error).message, "error"),
  });
  return (
    <div className="flex flex-col gap-5">
      <section className="card flex flex-col gap-1 p-6">
        <h2 className="text-headline-sm text-on-danger-bg">Danger zone</h2>
        <p className="mb-3 text-body-sm text-muted-text">Each of these is permanent and asks for your password first.</p>
        <div className="divide-y divide-outline rounded-md border border-outline">
          {DANGER.map((d) => {
            const blocked = d.superOnly && me.role !== "super_admin";
            return (
              <div key={d.action} className="flex flex-wrap items-center justify-between gap-4 p-4">
                <div className="min-w-0 flex-1">
                  <p className="text-label-lg text-primary">{d.title}</p>
                  <p className="text-body-sm text-muted-text">{d.text}{blocked && " Only the Super Admin can do this."}</p>
                </div>
                <Button variant={d.action === "page" ? "danger-solid" : "danger"} disabled={blocked} onClick={() => setAction(d.action)}>{d.button}</Button>
              </div>
            );
          })}
        </div>
      </section>
      {USE_MOCK_API && (
        <section className="card flex flex-wrap items-center justify-between gap-4 p-6">
          <div><h2 className="mb-1 text-headline-sm text-primary">Reset demo data</h2><p className="text-body-sm text-muted-text">Demo mode only: put the labelled fixture data back and sign out.</p></div>
          <Button variant="outline" onClick={() => setResetOpen(true)}>Reset demo data</Button>
        </section>
      )}
      <Modal open={!!current} title={current ? `${current.title}?` : ""} onClose={close}
        footer={<><Button variant="outline" onClick={close}>Cancel</Button><Button variant="danger-solid" busy={run.isPending} disabled={!password || (action === "votes" && reason.trim().length < 5)} onClick={() => run.mutate()}>{action === "page" ? (scope === "everything" ? "Delete everything" : "Delete vote page only") : current?.button}</Button></>}>
        <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (password && (action !== "votes" || reason.trim().length >= 5)) run.mutate(); }}>
          {action === "page" ? <>
            <p className="text-body-md text-on-surface">What should be deleted with <strong>{edition.name}</strong>? This cannot be undone.</p>
            <div className="flex flex-col gap-2" role="radiogroup" aria-label="What to delete">
              {([
                ["page", "Delete vote page only", "Removes the vote page, its categories, nominees, votes and voting settings. The number of votes removed is written to the audit log. Its sponsors are kept and stay on the Partners & Sponsors page, ready to add to another vote page."],
                ["everything", "Delete everything", "Removes the vote page and everything connected to it, including the sponsors on its scrolling board."],
              ] as const).map(([value, title, text]) => (
                <label key={value} className={cn("flex cursor-pointer gap-3 rounded-md border p-3.5 transition-colors", scope === value ? "border-danger-solid bg-danger-bg/40" : "border-outline hover:bg-surface-subtle")}>
                  <input type="radio" name="delete-scope" className="mt-1 accent-[#DC2626]" checked={scope === value} onChange={() => setScope(value)} />
                  <span><span className="block text-label-lg text-primary">{title}</span><span className="block text-body-sm text-muted-text">{text}</span></span>
                </label>
              ))}
            </div>
            <p className="text-body-sm text-muted-text">News posts, the gallery and site content do not belong to a vote page and are kept either way.</p>
          </> : <p className="text-body-md text-on-surface">{current?.text} This applies to <strong>{edition.name}</strong> and cannot be undone.</p>}
          {action === "votes" && <label className="flex flex-col gap-1.5"><span className="label">Reason (kept in the audit log)</span>
            <input className="field" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder="For example: rehearsal votes before launch" />
          </label>}
          <label className="flex flex-col gap-1.5"><span className="label">Your password</span>
            <input className="field" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
        </form>
      </Modal>
      <ConfirmDialog open={resetOpen} title="Reset demo data?" confirmLabel="Reset" message="Everything you changed in demo mode in this browser is discarded."
        onConfirm={async () => { const { resetMockData } = await import("@/mocks/admin-handler"); resetMockData(); client.clear(); router.replace("/admin/login"); }} onClose={() => setResetOpen(false)} />
    </div>
  );
}
