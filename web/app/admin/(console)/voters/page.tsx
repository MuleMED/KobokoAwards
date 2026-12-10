"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { EventHeader, PageTitle } from "@/components/admin/event-header";
import { Button } from "@/components/admin/ui/button";
import { Icon } from "@/components/admin/ui/icon";
import { ConfirmDialog } from "@/components/admin/ui/modal";
import { Badge, EmptyState, ErrorNote, Loading } from "@/components/admin/ui/misc";
import { useToast } from "@/components/admin/ui/toast";
import { adminAPI } from "@/lib/admin/admin-api";
import { downloadFile, eat, toCSV } from "@/lib/admin/format";
import { keys, useEdition } from "@/lib/admin/hooks";
import type { Voter } from "@/lib/admin/types";
import { cn } from "@/lib/utils";

type Filter = "all" | "active" | "flagged" | "blocked";

export default function VotersPage() {
  const { edition } = useEdition();
  const client = useQueryClient();
  const toast = useToast();
  const voters = useQuery({ queryKey: keys.voters(edition.id), queryFn: () => adminAPI.voters(edition.id) });
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [blocking, setBlocking] = useState<Voter | null>(null);

  const update = useMutation({
    mutationFn: ({ id, input }: { id: string; input: Partial<Pick<Voter, "status" | "flagged">> }) => adminAPI.updateVoter(id, input),
    onSuccess: (v) => { client.setQueryData(keys.voters(edition.id), (list: Voter[] | undefined) => list?.map((x) => (x.id === v.id ? v : x))); setBlocking(null); toast(v.status === "blocked" ? "Voter blocked." : "Voter updated."); },
    onError: (e) => toast((e as Error).message, "error"),
  });

  const rows = useMemo(() => (voters.data ?? [])
    .filter((v) => filter === "all" || (filter === "flagged" ? v.flagged : v.status === filter))
    .filter((v) => v.email.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => (b.last_vote_at_utc ?? "").localeCompare(a.last_vote_at_utc ?? "")), [voters.data, filter, query]);

  function exportLog() {
    const csv = toCSV([["email", "votes", "first_vote_eat", "last_vote_eat", "status", "flagged"], ...(voters.data ?? []).map((v) => [v.email, v.votes, eat(v.first_vote_at_utc), eat(v.last_vote_at_utc), v.status, v.flagged ? "yes" : "no"])]);
    downloadFile(`${edition.slug}-voter-log.csv`, csv);
  }

  const counts = { all: voters.data?.length ?? 0, active: voters.data?.filter((v) => v.status === "active").length ?? 0, flagged: voters.data?.filter((v) => v.flagged).length ?? 0, blocked: voters.data?.filter((v) => v.status === "blocked").length ?? 0 };

  return (
    <div className="flex flex-col gap-5">
      <PageTitle>Voters</PageTitle>
      <EventHeader />
      <article className="card p-6">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-outline pb-5">
          <div>
            <div className="mb-1 flex items-center gap-2.5"><Icon name="group" className="text-headline-md text-secondary" /><h2 className="text-headline-sm text-primary">Verified Voter Directory</h2></div>
            <p className="text-body-sm text-muted-text">Google-verified voters for this edition. Review flagged entries, block abuse, or export the voter log.</p>
          </div>
          <Button icon="download" onClick={exportLog} disabled={!voters.data?.length}>Export Voter Log</Button>
        </header>

        <div className="flex flex-wrap items-center justify-between gap-3 py-4">
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Filter voters">
            {(["all", "active", "flagged", "blocked"] as Filter[]).map((f) => (
              <button key={f} role="tab" aria-selected={filter === f} type="button" onClick={() => setFilter(f)} className={cn("rounded-full px-3.5 py-1.5 text-label-md capitalize", filter === f ? "bg-primary text-on-primary" : "border border-outline bg-surface-card text-on-surface hover:bg-surface-subtle")}>
                {f} <span className="opacity-70">{counts[f]}</span>
              </button>
            ))}
          </div>
          <label className="flex items-center gap-2 rounded border border-outline bg-surface-subtle px-3 py-1.5">
            <Icon name="search" className="text-title-md text-muted-text" />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by email…" aria-label="Search voters" className="w-52 border-0 bg-transparent p-0 text-body-md focus:ring-0" />
          </label>
        </div>

        {voters.isPending ? <Loading /> : voters.error ? <ErrorNote error={voters.error} /> : !rows.length ? (
          <EmptyState icon="how_to_reg" title={voters.data.length ? "No voters match" : "No voters yet"}>{voters.data.length ? "Try another filter or search." : "Voters appear here after they sign in with Google and cast a vote."}</EmptyState>
        ) : (
          <div className="overflow-x-auto rounded-md border border-outline">
            <table className="w-full min-w-[860px] text-left">
              <thead className="border-b border-outline bg-surface-subtle text-label-sm uppercase text-muted-text">
                <tr><th className="px-4 py-3">Voter</th><th className="px-4 py-3 text-right">Votes</th><th className="px-4 py-3">First vote</th><th className="px-4 py-3">Last vote</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Actions</th></tr>
              </thead>
              <tbody className="divide-y divide-outline text-body-sm">
                {rows.map((v) => (
                  <tr key={v.id} className={cn(v.status === "blocked" && "bg-danger-bg/30")}>
                    <td className="px-4 py-3 text-label-md text-primary">{v.email}{v.flagged && <Badge tone="warning" className="ml-2"><Icon name="flag" className="text-label-sm" />Flagged</Badge>}</td>
                    <td className="px-4 py-3 text-right tabular-nums">{v.votes}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-muted-text">{eat(v.first_vote_at_utc)}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-muted-text">{eat(v.last_vote_at_utc)}</td>
                    <td className="px-4 py-3">{v.status === "active" ? <Badge tone="success">Active</Badge> : <Badge tone="danger">Blocked</Badge>}</td>
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" variant="outline" icon={v.flagged ? "flag_circle" : "flag"} onClick={() => update.mutate({ id: v.id, input: { flagged: !v.flagged } })}>{v.flagged ? "Unflag" : "Flag"}</Button>
                        {v.status === "active"
                          ? <Button size="sm" variant="danger" icon="block" onClick={() => setBlocking(v)}>Block</Button>
                          : <Button size="sm" variant="success" icon="check" onClick={() => update.mutate({ id: v.id, input: { status: "active" } })}>Unblock</Button>}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </article>
      <ConfirmDialog open={!!blocking} title="Block this voter?" confirmLabel="Block voter" busy={update.isPending}
        message={<>{blocking?.email} will not be able to vote again in this edition. Votes they already cast stay counted unless the backend team removes them.</>}
        onConfirm={() => blocking && update.mutate({ id: blocking.id, input: { status: "blocked" } })} onClose={() => setBlocking(null)} />
    </div>
  );
}
