"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { adminAPI } from "@/lib/admin/admin-api";
import { PUBLIC_SITE_URL } from "@/lib/admin/api";
import { fromEATInput } from "@/lib/admin/format";
import { keys } from "@/lib/admin/hooks";
import type { Edition } from "@/lib/admin/types";
import { cn } from "@/lib/utils";
import { Button } from "./ui/button";
import { Modal } from "./ui/modal";

const slugify = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80);

/** Name, web address, year and voting window for a new vote page. Voting starts as scheduled. */
export function CreateVotePageForm({ onCreated, onCancel }: { onCreated: (edition: Edition) => void; onCancel?: () => void }) {
  const client = useQueryClient();
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugTouched, setSlugTouched] = useState(false);
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [description, setDescription] = useState("");
  const [opens, setOpens] = useState("");
  const [closes, setCloses] = useState("");
  const finalSlug = slugTouched ? slug : slugify(name);
  const badOrder = Boolean(opens && closes && opens >= closes);
  const badYear = !/^\d{4}$/.test(year);
  const create = useMutation({
    mutationFn: () => adminAPI.createEdition({ name: name.trim(), slug: finalSlug, year: Number(year), description: description.trim() || null, voting_opens_at_utc: fromEATInput(opens), voting_closes_at_utc: fromEATInput(closes) }),
    onSuccess: async (edition) => { await client.invalidateQueries({ queryKey: keys.editions }); onCreated(edition); },
  });
  const invalid = !name.trim() || !finalSlug || badYear || badOrder;
  return (
    <form className="flex flex-col gap-4" onSubmit={(e) => { e.preventDefault(); if (!invalid) create.mutate(); }}>
      <label className="flex flex-col gap-1.5"><span className="label">Vote page name</span>
        <input className="field" required value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Koboko Entertainment Awards 2027" />
      </label>
      <label className="flex flex-col gap-1.5"><span className="label">Web address</span>
        <span className="flex items-center overflow-hidden rounded border border-outline bg-surface-subtle">
          <span className="whitespace-nowrap border-r border-outline px-3 py-2.5 text-body-sm text-muted-text">{PUBLIC_SITE_URL.replace(/^https?:\/\//, "")}/vote/</span>
          <input className="min-w-0 flex-1 border-0 bg-surface-card px-3 py-2.5 text-body-md focus:ring-0" value={finalSlug} onChange={(e) => { setSlugTouched(true); setSlug(slugify(e.target.value)); }} placeholder="kea-2027" />
        </span>
      </label>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <label className="flex flex-col gap-1.5"><span className="label">Year</span>
          <input className={cn("field", badYear && "border-danger-solid")} inputMode="numeric" maxLength={4} value={year} onChange={(e) => setYear(e.target.value.replace(/\D/g, ""))} />
        </label>
        <label className="flex flex-col gap-1.5 sm:col-span-1"><span className="label">Voting opens (EAT)</span><input type="datetime-local" className="field" value={opens} onChange={(e) => setOpens(e.target.value)} /></label>
        <label className="flex flex-col gap-1.5 sm:col-span-1"><span className="label">Voting closes (EAT)</span><input type="datetime-local" className={cn("field", badOrder && "border-danger-solid")} value={closes} onChange={(e) => setCloses(e.target.value)} /></label>
      </div>
      {badOrder && <p className="text-body-sm text-on-danger-bg">Closing time must be after opening time.</p>}
      <label className="flex flex-col gap-1.5"><span className="label">Description <span className="font-normal text-muted-text">(optional)</span></span>
        <textarea className="field" rows={2} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Shown under the name on the public vote page." />
      </label>
      <p className="text-body-sm text-muted-text">The page starts with voting <strong>scheduled</strong> and no categories. Add categories and nominees in Manage, then open voting when you are ready.</p>
      {create.error && <p role="alert" className="rounded-sm bg-danger-bg px-3 py-2 text-body-sm text-on-danger-bg">{(create.error as Error).message}</p>}
      <div className="flex justify-end gap-2.5 border-t border-outline pt-4">
        {onCancel && <Button variant="outline" onClick={onCancel}>Cancel</Button>}
        <Button type="submit" icon="add" busy={create.isPending} disabled={invalid}>Create vote page</Button>
      </div>
    </form>
  );
}

export function CreateVotePageModal({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (edition: Edition) => void }) {
  return (
    <Modal open={open} title="Create a vote page" onClose={onClose} size="lg">
      {open && <CreateVotePageForm onCancel={onClose} onCreated={(edition) => { onCreated(edition); onClose(); }} />}
    </Modal>
  );
}
