"use client";

import { keepPreviousData, useInfiniteQuery, useMutation, useQueryClient, type InfiniteData } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { EventHeader, PageTitle } from "@/components/admin/event-header";
import { Button } from "@/components/admin/ui/button";
import { Icon } from "@/components/admin/ui/icon";
import { ConfirmDialog } from "@/components/admin/ui/modal";
import { Badge, EmptyState, ErrorNote, Loading } from "@/components/admin/ui/misc";
import { useToast } from "@/components/admin/ui/toast";
import { adminAPI } from "@/lib/admin/admin-api";
import { USE_MOCK_API, apiFetch } from "@/lib/admin/api";
import { API_BASE } from "@/lib/api";
import { downloadFile, eat } from "@/lib/admin/format";
import { keys, useEdition } from "@/lib/admin/hooks";
import type { Voter, VoterFilter, VoterPage } from "@/lib/admin/types";
import { cn } from "@/lib/utils";

type Filter = VoterFilter;

/** The search box, settled for 300 ms before it is sent to the server. */
function useSettled(value: string, ms = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => { const t = setTimeout(() => setSettled(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return settled;
}

export default function VotersPage() {
  const { edition } = useEdition();
  const client = useQueryClient();
  const toast = useToast();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const q = useSettled(query.trim().toLowerCase());
  // Pages of 100 from the server (keyset cursor). Millions of voters never reach the browser at once.
  const voters = useInfiniteQuery({
    queryKey: [...keys.voters(edition.id), filter, q],
    queryFn: ({ pageParam }) => adminAPI.voters(edition.id, { cursor: pageParam, filter, q }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor,
    placeholderData: keepPreviousData,
  });
  const [blocking, setBlocking] = useState<Voter | null>(null);

  const update = useMutation({
    mutationFn: ({ id, input }: { id: string; input: Partial<Pick<Voter, "status" | "flagged">> }) => adminAPI.updateVoter(id, input),
    onSuccess: (v) => {
      // Only the status and flag change; the vote numbers on this page stay as listed.
      client.setQueriesData({ queryKey: keys.voters(edition.id) }, (data: InfiniteData<VoterPage> | undefined) => data && {
        ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.map((x) => (x.id === v.id ? { ...x, status: v.status, flagged: v.flagged } : x)) })),
      });
      void client.invalidateQueries({ queryKey: keys.voters(edition.id) });
      setBlocking(null); toast(v.status === "blocked" ? "Voter blocked." : "Voter updated.");
    },
    onError: (e) => toast((e as Error).message, "error"),
  });

  const rows = voters.data?.pages.flatMap((p) => p.items) ?? [];
  // Every first page carries the vote page's tab counts; the previous answer stays on screen while a new filter loads.
  const counts: Record<Filter, number> = voters.data?.pages[0]?.counts ?? { all: 0, active: 0, flagged: 0, blocked: 0 };
  const [exporting, setExporting] = useState(false);

  async function exportLog() {
    const path = adminAPI.votersExportPath(edition.id, { filter, q });
    if (!USE_MOCK_API) { // a plain download link: the browser streams the file to disk
      const link = document.createElement("a");
      link.href = `${API_BASE}${path}`;
      link.download = `${edition.slug}-voter-log.csv`;
      link.click();
      return;
    }
    setExporting(true);
    try { downloadFile(`${edition.slug}-voter-log.csv`, await (await apiFetch(path)).text()); } finally { setExporting(false); }
  }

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
          <Button icon="download" onClick={() => void exportLog()} busy={exporting} disabled={!counts.all}>Export Voter Log</Button>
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
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Email starts with…" aria-label="Search voters" className="w-52 border-0 bg-transparent p-0 text-body-md focus:ring-0" />
          </label>
        </div>

        {voters.isPending ? <Loading /> : voters.error ? <ErrorNote error={voters.error} /> : !rows.length ? (
          <EmptyState icon="how_to_reg" title={counts.all ? "No voters match" : "No voters yet"}>{counts.all ? "Try another filter, or the start of an email address." : "Voters appear here after they sign in with Google and cast a vote."}</EmptyState>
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
            {voters.hasNextPage && <div className="border-t border-outline p-3 text-center">
              <Button variant="outline" icon="expand_more" busy={voters.isFetchingNextPage} onClick={() => void voters.fetchNextPage()}>Show more voters</Button>
            </div>}
          </div>
        )}
      </article>
      <ConfirmDialog open={!!blocking} title="Block this voter?" confirmLabel="Block voter" busy={update.isPending}
        message={<>{blocking?.email} will not be able to vote again in this edition. Votes they already cast stay counted unless the backend team removes them.</>}
        onConfirm={() => blocking && update.mutate({ id: blocking.id, input: { status: "blocked" } })} onClose={() => setBlocking(null)} />
    </div>
  );
}
