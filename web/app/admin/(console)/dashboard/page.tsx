"use client";

import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { EventHeader, PageTitle, shareVotePage } from "@/components/admin/event-header";
import { VotesLine } from "@/components/admin/charts";
import { Button } from "@/components/admin/ui/button";
import { Icon } from "@/components/admin/ui/icon";
import { ErrorNote, Loading } from "@/components/admin/ui/misc";
import { useToast } from "@/components/admin/ui/toast";
import { adminAPI } from "@/lib/admin/admin-api";
import { copyText, eatHour, timeAgo } from "@/lib/admin/format";
import { keys, publicVoteURL, useEdition } from "@/lib/admin/hooks";

export default function DashboardPage() {
  const { edition } = useEdition();
  const toast = useToast();
  const [copied, setCopied] = useState(false);
  const [table, setTable] = useState(false);
  const stats = useQuery({ queryKey: keys.stats(edition.id), queryFn: () => adminAPI.stats(edition.id), refetchInterval: 30_000 });
  const url = publicVoteURL(edition.slug);

  return (
    <div className="flex flex-col gap-5">
      <PageTitle>Vote Page Dashboard</PageTitle>
      <EventHeader />

      {stats.data && (
        <section className="grid grid-cols-2 gap-4 lg:grid-cols-4" aria-label="Totals">
          {[["Total votes", stats.data.total_votes, "how_to_vote"], ["Voters", stats.data.voters, "group"], ["Categories", stats.data.categories, "category"], ["Nominees", stats.data.nominees, "diversity_3"]].map(([label, value, icon]) => (
            <div key={label as string} className="card flex items-center gap-3 p-4">
              <span className="flex h-10 w-10 items-center justify-center rounded-md bg-info-bg text-secondary"><Icon name={icon as string} className="text-headline-md" /></span>
              <div><p className="text-body-sm text-muted-text">{label}</p><p className="text-headline-md tabular-nums text-primary">{(value as number).toLocaleString()}</p></div>
            </div>
          ))}
        </section>
      )}

      <section className="card flex flex-col gap-5 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Icon name="analytics" className="text-headline-md text-secondary" />
            <h2 className="text-headline-sm text-primary">Recent Votes</h2>
            <span className="text-body-sm text-muted-text">per hour, last 15 hours (EAT)</span>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => setTable((v) => !v)} className="rounded-full px-3 py-1 text-label-sm text-secondary hover:bg-info-bg">{table ? "Show chart" : "Show table"}</button>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-surface-subtle px-3 py-1 text-label-sm text-muted-text">
              <Icon name="schedule" className="text-label-md" />Updated {timeAgo(stats.data?.generated_at_utc)}
            </span>
          </div>
        </div>
        {stats.isPending ? <Loading /> : stats.error ? <ErrorNote error={stats.error} /> : table ? (
          <div className="max-h-64 overflow-auto rounded-md border border-outline">
            <table className="w-full text-left text-body-sm">
              <thead className="bg-surface-subtle text-label-sm uppercase text-muted-text"><tr><th className="px-4 py-2">Hour (EAT)</th><th className="px-4 py-2 text-right">Votes</th></tr></thead>
              <tbody className="divide-y divide-outline">{stats.data.votes_by_hour.map((p) => <tr key={p.hour_utc}><td className="px-4 py-2">{eatHour(p.hour_utc)}</td><td className="px-4 py-2 text-right tabular-nums">{p.votes}</td></tr>)}</tbody>
            </table>
          </div>
        ) : <VotesLine points={stats.data.votes_by_hour} />}
      </section>

      <section className="card flex flex-col gap-4 p-6">
        <div>
          <h2 className="mb-1 text-headline-sm text-primary">Share Your Vote Page</h2>
          <p className="text-body-sm text-muted-text">Share your public ballot link with voters across social channels or embed it on your site.</p>
        </div>
        <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
          <div className="flex flex-1 items-center rounded border border-outline bg-surface-subtle px-3.5 py-2.5">
            <Icon name="link" className="mr-2.5 text-title-md text-muted-text" />
            <input readOnly value={url} aria-label="Public vote page link" onFocus={(e) => e.target.select()} className="w-full border-0 bg-transparent p-0 text-body-md text-on-surface focus:ring-0" />
          </div>
          <Button icon={copied ? "check" : "content_copy"} onClick={async () => {
            if (await copyText(url)) { setCopied(true); setTimeout(() => setCopied(false), 1800); } else toast("Copy failed. Select the link and copy it.", "error");
          }}>{copied ? "Copied!" : "Copy link"}</Button>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <Button variant="secondary" icon="share" onClick={() => void shareVotePage(edition.name, edition.slug, toast)}>Share</Button>
          <a className="inline-flex items-center gap-1.5 rounded bg-surface-subtle px-4 py-2 text-label-md text-on-surface hover:bg-surface-muted" target="_blank" rel="noopener noreferrer" href={`https://wa.me/?text=${encodeURIComponent(`Vote in the ${edition.name}: ${url}`)}`}>
            <Icon name="chat" className="text-label-lg" />WhatsApp
          </a>
          <a className="inline-flex items-center gap-1.5 rounded bg-surface-subtle px-4 py-2 text-label-md text-on-surface hover:bg-surface-muted" target="_blank" rel="noopener noreferrer" href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(`Vote in the ${edition.name}`)}&url=${encodeURIComponent(url)}`}>
            <Icon name="campaign" className="text-label-lg" />X / Twitter
          </a>
          <a className="inline-flex items-center gap-1.5 rounded bg-surface-subtle px-4 py-2 text-label-md text-on-surface hover:bg-surface-muted" target="_blank" rel="noopener noreferrer" href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`}>
            <Icon name="thumb_up" className="text-label-lg" />Facebook
          </a>
        </div>
      </section>
    </div>
  );
}
