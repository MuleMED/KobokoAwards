"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { EventHeader, PageTitle } from "@/components/admin/event-header";
import { Button } from "@/components/admin/ui/button";
import { Icon } from "@/components/admin/ui/icon";
import { Avatar, Badge, EmptyState, ErrorNote, Loading, Switch } from "@/components/admin/ui/misc";
import { useToast } from "@/components/admin/ui/toast";
import { adminAPI } from "@/lib/admin/admin-api";
import { PUBLIC_SITE_URL } from "@/lib/admin/api";
import { copyText, timeAgo } from "@/lib/admin/format";
import { keys, useEdition } from "@/lib/admin/hooks";
import type { Edition } from "@/lib/admin/types";

export default function NominationsPage() {
  const { edition } = useEdition();
  const client = useQueryClient();
  const toast = useToast();
  const submissions = useQuery({ queryKey: keys.submissions(edition.id), queryFn: () => adminAPI.submissions(edition.id) });
  const formURL = `${PUBLIC_SITE_URL}/nominate`;

  const toggle = useMutation({
    mutationFn: (open: boolean) => adminAPI.updateEdition(edition.id, { nominations_open: open }),
    onSuccess: (updated) => { client.setQueryData(keys.editions, (list: Edition[] | undefined) => list?.map((x) => (x.id === updated.id ? updated : x))); toast(updated.nominations_open ? "Nominations are open." : "Nominations are closed."); },
    onError: (e) => toast((e as Error).message, "error"),
  });
  const review = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: "approve" | "decline" }) => adminAPI.reviewSubmission(id, decision),
    onSuccess: async (sub) => {
      toast(sub.status === "approved" ? `${sub.nominee_name} added to ${sub.category}.` : `Declined ${sub.nominee_name}.`);
      await Promise.all([keys.submissions(edition.id), keys.nominees(edition.id), keys.editions].map((queryKey) => client.invalidateQueries({ queryKey })));
    },
    onError: (e) => toast((e as Error).message, "error"),
  });

  const pending = submissions.data ?? [];
  return (
    <div className="flex flex-col gap-5">
      <PageTitle>Vote Page Nominations</PageTitle>
      <EventHeader />
      <article className="card flex flex-col gap-5 p-6">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-outline pb-5">
          <div>
            <div className="mb-1 flex items-center gap-2.5"><Icon name="diversity_3" className="text-headline-md text-secondary" /><h2 className="text-headline-sm text-primary">Allow Nominations</h2></div>
            <p className="text-body-sm text-muted-text">Allow visitors to submit nominees for your vote page categories. Approved submissions become nominees.</p>
          </div>
          <Switch checked={edition.nominations_open} disabled={toggle.isPending} label="Allow nominations" onChange={(v) => toggle.mutate(v)} />
        </header>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center gap-2 text-label-md text-muted-text"><Icon name="inbox" className="text-label-lg" />Pending Submissions ({pending.length})</div>
          <Button variant="outline" icon="content_copy" onClick={async () => toast((await copyText(formURL)) ? "Nomination form link copied." : `Copy this link: ${formURL}`)}>Copy Nomination Form Link</Button>
        </div>
        {submissions.isPending ? <Loading /> : submissions.error ? <ErrorNote error={submissions.error} /> : !pending.length ? (
          <EmptyState icon="inbox" title="No pending submissions">{edition.nominations_open ? "New public nominations will appear here for review." : "Turn on nominations to accept submissions from visitors."}</EmptyState>
        ) : (
          <div className="divide-y divide-outline rounded-md border border-outline">
            {pending.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-4 p-4">
                <div className="flex min-w-0 items-center gap-3.5">
                  <Avatar src={s.image_url} name={s.nominee_name} className="h-10 w-10" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-label-lg text-primary">{s.work_title ? `${s.work_title} — ${s.nominee_name}` : s.nominee_name}</span>
                      <Badge tone="info">{s.category}</Badge>
                    </div>
                    <p className="text-body-sm text-muted-text">Submitted by {s.submitted_by} • {timeAgo(s.submitted_at_utc)}</p>
                    {s.reason && <p className="mt-1 text-body-sm text-on-surface">“{s.reason}”</p>}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="success" icon="check" disabled={review.isPending} onClick={() => review.mutate({ id: s.id, decision: "approve" })}>Approve</Button>
                  <Button size="sm" variant="danger" icon="close" disabled={review.isPending} onClick={() => review.mutate({ id: s.id, decision: "decline" })}>Decline</Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </article>
    </div>
  );
}
