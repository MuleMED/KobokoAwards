"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Bars, Donut } from "@/components/admin/charts";
import { EventHeader, PageTitle } from "@/components/admin/event-header";
import { Button } from "@/components/admin/ui/button";
import { Icon } from "@/components/admin/ui/icon";
import { ConfirmDialog } from "@/components/admin/ui/modal";
import { Badge, EmptyState, ErrorNote, Loading } from "@/components/admin/ui/misc";
import { useToast } from "@/components/admin/ui/toast";
import { adminAPI } from "@/lib/admin/admin-api";
import { downloadFile, timeAgo, toCSV } from "@/lib/admin/format";
import { keys, useEdition } from "@/lib/admin/hooks";
import type { Edition, ResultItem } from "@/lib/admin/types";
import { cn } from "@/lib/utils";

type View = "list" | "pie" | "bar" | "table";
type Group = { id: string; name: string; items: ResultItem[]; total: number };

export default function ResultsPage() {
  const { edition } = useEdition();
  const client = useQueryClient();
  const toast = useToast();
  const [view, setView] = useState<View>("list");
  const [presenting, setPresenting] = useState(false);
  const [confirmPublish, setConfirmPublish] = useState(false);
  const results = useQuery({ queryKey: keys.results(edition.id), queryFn: () => adminAPI.results(edition.id), refetchInterval: 30_000 });

  const groups: Group[] = useMemo(() => {
    const map = new Map<string, Group>();
    for (const item of results.data?.items ?? []) {
      const g = map.get(item.category_id) ?? { id: item.category_id, name: item.category, items: [], total: 0 };
      g.items.push(item); g.total += item.votes; map.set(item.category_id, g);
    }
    return [...map.values()].map((g) => ({ ...g, items: [...g.items].sort((a, b) => b.votes - a.votes) }));
  }, [results.data]);
  const totalVotes = groups.reduce((a, g) => a + g.total, 0);
  const nomineeCount = groups.reduce((a, g) => a + g.items.length, 0);

  const publish = useMutation({
    mutationFn: () => adminAPI.publishWinners(edition.id),
    onSuccess: (updated) => { client.setQueryData(keys.editions, (list: Edition[] | undefined) => list?.map((x) => (x.id === updated.id ? updated : x))); setConfirmPublish(false); toast("Winners published on the public website."); },
    onError: (e) => toast((e as Error).message, "error"),
  });

  function exportCSV() {
    downloadFile(`${edition.slug}-results.csv`, toCSV([["category", "nominee", "votes", "percentage"], ...groups.flatMap((g) => g.items.map((i) => [g.name, i.nominee, i.votes, i.percentage.toFixed(2)]))]));
  }

  return (
    <div className="flex flex-col gap-5">
      <PageTitle>Results</PageTitle>
      <EventHeader />
      <div className="no-print flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-body-md tabular-nums text-on-surface">
            <strong className="font-semibold text-primary">{totalVotes}</strong> votes <span className="mx-1.5 text-muted-text">•</span>
            <strong className="font-semibold text-primary">{groups.length}</strong> categories <span className="mx-1.5 text-muted-text">•</span>
            <strong className="font-semibold text-primary">{nomineeCount}</strong> nominees
            {results.data?.frozen && <Badge tone="info" className="ml-2">Frozen</Badge>}
            {edition.winners_published && <Badge tone="success" className="ml-2">Winners published</Badge>}
          </p>
          <span className="text-body-sm text-muted-text">Last updated: {timeAgo(results.data?.generated_at_utc)}</span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-1 rounded border border-outline bg-surface-card p-1" role="tablist" aria-label="Results view">
            {([["list", "format_list_bulleted", "List"], ["pie", "pie_chart", "Pie"], ["bar", "bar_chart", "Bar"], ["table", "table_chart", "Table"]] as const).map(([v, icon, label]) => (
              <button key={v} role="tab" aria-selected={view === v} type="button" onClick={() => setView(v)} className={cn("inline-flex items-center gap-1.5 rounded-sm px-3 py-1.5 text-label-md", view === v ? "bg-primary text-on-primary" : "text-on-surface hover:bg-surface-subtle")}>
                <Icon name={icon} className="text-label-lg" />{label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" icon="print" onClick={() => window.print()}>Print</Button>
            <Button variant="outline" icon="download" onClick={exportCSV} disabled={!groups.length}>CSV</Button>
            <Button variant="outline" icon="present_to_all" onClick={() => setPresenting(true)} disabled={!groups.length}>Present</Button>
            {!edition.winners_published && <Button icon="emoji_events" onClick={() => setConfirmPublish(true)} disabled={!groups.length}>Publish winners</Button>}
          </div>
        </div>
      </div>

      {results.isPending ? <Loading /> : results.error ? <ErrorNote error={results.error} /> : !groups.length ? (
        <div className="card"><EmptyState icon="pie_chart" title="No results yet">Add categories and nominees on the Manage page.</EmptyState></div>
      ) : view === "table" ? (
        <div className="card overflow-x-auto">
          <table className="w-full text-left text-body-sm">
            <thead className="border-b border-outline bg-surface-subtle text-label-sm uppercase text-muted-text"><tr><th className="px-4 py-3">Category</th><th className="px-4 py-3">Rank</th><th className="px-4 py-3">Nominee</th><th className="px-4 py-3 text-right">Votes</th><th className="px-4 py-3 text-right">Share</th></tr></thead>
            <tbody className="divide-y divide-outline">
              {groups.flatMap((g) => g.items.map((item, i) => (
                <tr key={item.nominee_id}><td className="px-4 py-2.5 text-muted-text">{i === 0 ? g.name : ""}</td><td className="px-4 py-2.5 tabular-nums">{i + 1}</td><td className="px-4 py-2.5 text-label-md text-primary">{item.nominee}</td><td className="px-4 py-2.5 text-right tabular-nums">{item.votes}</td><td className="px-4 py-2.5 text-right tabular-nums">{item.percentage.toFixed(1)}%</td></tr>
              )))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid grid-cols-1 items-stretch gap-5 xl:grid-cols-2">
          {groups.map((g) => (
            <article key={g.id} className="card flex h-full break-inside-avoid flex-col gap-4 p-5">
              <header className="flex items-center justify-between gap-2 border-b border-outline pb-2">
                <h3 className="text-headline-sm text-primary">{g.name}</h3>
                <span className="shrink-0 text-body-sm tabular-nums text-muted-text">{g.total} vote{g.total === 1 ? "" : "s"} • {g.items.length} nominees</span>
              </header>
              {view === "pie" ? <Donut title={g.name} slices={g.items.map((i) => ({ label: i.nominee, value: i.votes }))} />
                : view === "bar" ? <Bars slices={g.items.map((i) => ({ label: i.nominee, value: i.votes }))} />
                : <ResultList group={g} />}
            </article>
          ))}
        </div>
      )}

      {presenting && <Presenter groups={groups} title={edition.name} onClose={() => setPresenting(false)} />}
      <ConfirmDialog open={confirmPublish} title="Publish winners?" tone="primary" confirmLabel="Publish winners" busy={publish.isPending}
        message={<>The nominee with the most votes in each category will be shown as the winner on the public website. Check the results first: this is public straight away.{edition.voting_state === "open" && <strong className="mt-2 block text-on-danger-bg">Voting is still open. Close voting before you publish winners.</strong>}</>}
        onConfirm={() => publish.mutate()} onClose={() => setConfirmPublish(false)} />
    </div>
  );
}

function ResultList({ group }: { group: Group }) {
  const top = group.items[0]?.votes ?? 0;
  return (
    <div className="flex flex-col gap-2">
      {group.items.map((item) => {
        const leading = top > 0 && item.votes === top;
        return (
          <div key={item.nominee_id} className={cn("flex items-center justify-between gap-3 rounded-md p-3", leading && "border border-secondary/20 bg-info-bg")}>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5"><span className="truncate text-label-md text-primary">{item.nominee}</span>{leading && <Icon name="emoji_events" label="Leading" className="text-label-md text-secondary" />}</div>
              <div className="mt-1.5 h-1.5 w-full max-w-[12rem] overflow-hidden rounded-full bg-surface-muted"><div className="h-full rounded-full bg-secondary" style={{ width: `${item.percentage}%` }} /></div>
            </div>
            <div className="shrink-0 text-right tabular-nums">
              <span className="block text-label-md text-primary">{item.votes}</span>
              <span className={cn("text-body-sm", leading ? "text-secondary" : "text-muted-text")}>{item.percentage.toFixed(1)}%</span>
            </div>
          </div>
        );
      })}
    </div>
  );
}

function Presenter({ groups, title, onClose }: { groups: Group[]; title: string; onClose: () => void }) {
  const [index, setIndex] = useState(0);
  const go = useCallback((d: number) => setIndex((i) => (i + d + groups.length) % groups.length), [groups.length]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); if (e.key === "ArrowRight" || e.key === " ") go(1); if (e.key === "ArrowLeft") go(-1); };
    document.addEventListener("keydown", onKey);
    document.documentElement.requestFullscreen?.().catch(() => {});
    return () => { document.removeEventListener("keydown", onKey); if (document.fullscreenElement) void document.exitFullscreen(); };
  }, [go, onClose]);
  const g = groups[index];
  const max = Math.max(1, ...g.items.map((i) => i.votes));
  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-on-festive-card p-8 text-white sm:p-14" role="dialog" aria-modal="true" aria-label="Present results">
      <div className="flex items-center justify-between text-body-sm text-white/60"><span>{title}</span><span>{index + 1} / {groups.length} · ← → to move · Esc to exit</span></div>
      <h2 className="mt-8 text-[clamp(28px,4vw,48px)] font-bold leading-tight text-festive-amber">{g.name}</h2>
      <ol className="mt-10 flex flex-1 flex-col gap-5 overflow-auto">
        {g.items.map((item, i) => (
          <li key={item.nominee_id} className="grid grid-cols-[2.5rem_minmax(0,16rem)_1fr_auto] items-center gap-4 text-[clamp(16px,1.6vw,22px)]">
            <span className="text-white/50">{i + 1}</span>
            <span className="truncate font-semibold">{item.nominee}</span>
            <span className="h-6 rounded-r bg-white/10"><span className="block h-full rounded-r bg-festive-amber transition-all duration-700" style={{ width: `${(item.votes / max) * 100}%`, minWidth: item.votes ? 4 : 0 }} /></span>
            <span className="tabular-nums">{item.votes} · {item.percentage.toFixed(1)}%</span>
          </li>
        ))}
      </ol>
      <div className="mt-6 flex justify-between">
        <button type="button" onClick={() => go(-1)} className="rounded border border-white/20 px-4 py-2 text-label-md hover:bg-white/10">Previous</button>
        <button type="button" onClick={onClose} className="rounded border border-white/20 px-4 py-2 text-label-md hover:bg-white/10">Exit</button>
        <button type="button" onClick={() => go(1)} className="rounded bg-festive-amber px-4 py-2 text-label-md text-on-festive-amber">Next</button>
      </div>
    </div>
  );
}
