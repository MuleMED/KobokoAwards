"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import Image from "next/image";
import { useState } from "react";
import { adminAPI } from "@/lib/admin/admin-api";
import { copyText, eat } from "@/lib/admin/format";
import { keys, publicVoteURL, useEdition } from "@/lib/admin/hooks";
import type { VotingState } from "@/lib/admin/types";
import { Button, buttonClass } from "@/components/admin/ui/button";
import { Icon } from "@/components/admin/ui/icon";
import { ConfirmDialog } from "@/components/admin/ui/modal";
import { Avatar } from "@/components/admin/ui/misc";
import { useToast } from "@/components/admin/ui/toast";
import { cn } from "@/lib/utils";

const STATE_STYLE: Record<VotingState, string> = {
  open: "bg-success-bg text-on-success-bg",
  paused: "bg-warning-bg text-on-warning-bg",
  scheduled: "bg-info-bg text-on-info-bg",
  closed: "bg-danger-bg text-on-danger-bg",
};

export function PageTitle({ children, actions }: { children: React.ReactNode; actions?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-headline-lg text-primary">{children}</h1>
      {actions}
    </div>
  );
}

export async function shareVotePage(name: string, slug: string, toast: ReturnType<typeof useToast>) {
  const url = publicVoteURL(slug);
  if (navigator.share) {
    try { await navigator.share({ title: name, text: `Vote in the ${name}`, url }); return; } catch (e) { if ((e as Error).name === "AbortError") return; }
  }
  const copied = await copyText(url);
  toast(copied ? "Vote page link copied." : `Copy this link: ${url}`, copied ? "success" : "error");
}

/** The vote page card shown at the top of each section: status, close/open voting, share, view. */
export function EventHeader() {
  const { edition } = useEdition();
  const client = useQueryClient();
  const toast = useToast();
  const [confirm, setConfirm] = useState<VotingState | null>(null);
  const mutation = useMutation({
    mutationFn: (state: VotingState) => adminAPI.setVotingState(edition.id, state),
    onSuccess: (updated) => {
      client.setQueryData(keys.editions, (list: typeof edition[] | undefined) => list?.map((x) => (x.id === updated.id ? updated : x)));
      // The server only counts votes between the opening and closing times, so "open" before the opening time waits for it.
      toast(updated.voting_state === "open" ? "Voting is open." : updated.voting_state === "scheduled" ? `Voting will open at ${eat(updated.voting_opens_at_utc)}. Change the opening time in Settings to open sooner.` : updated.voting_state === "paused" ? "Voting is paused." : "Voting is closed.");
      setConfirm(null);
    },
    onError: (e) => toast((e as Error).message, "error"),
  });
  const open = edition.voting_state === "open";

  return (
    <section className="card no-print flex flex-wrap items-center justify-between gap-4 p-4">
      <div className="flex min-w-0 items-center gap-4">
        {edition.logo_url ? <Image src={edition.logo_url} alt="" width={48} height={48} className="h-12 w-12 shrink-0 rounded-md border border-outline bg-primary object-contain p-1" /> : <Avatar name={edition.name} className="h-12 w-12 rounded-md" />}
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-headline-sm text-primary">{edition.name}</h2>
            <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-label-sm uppercase", STATE_STYLE[edition.voting_state])}>
              <span className="h-1.5 w-1.5 rounded-full bg-current" />{edition.voting_state}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-body-sm text-muted-text">
            <Icon name="verified_user" className="text-label-md" /><span>Google sign-in</span>
            <span aria-hidden="true">•</span>
            <Icon name="schedule" className="text-label-md" /><span>Closes {eat(edition.voting_closes_at_utc)}</span>
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2.5">
        {open ? (
          <>
            <Button variant="outline" icon="pause" onClick={() => setConfirm("paused")}>Pause</Button>
            <Button variant="danger" icon="lock" onClick={() => setConfirm("closed")}>Close voting</Button>
          </>
        ) : (
          <Button variant="success" icon="lock_open" onClick={() => setConfirm("open")}>Open voting</Button>
        )}
        <div className="inline-flex items-center overflow-hidden rounded border border-secondary/40 bg-surface-card">
          <button type="button" onClick={() => void shareVotePage(edition.name, edition.slug, toast)} className="inline-flex items-center gap-1.5 px-3.5 py-2 text-label-md text-secondary transition-colors hover:bg-info-bg">
            <Icon name="share" className="text-label-lg" />Share
          </button>
          <a href={publicVoteURL(edition.slug)} target="_blank" rel="noopener noreferrer" className={cn(buttonClass("ghost"), "rounded-none border-l border-secondary/40 text-secondary hover:bg-info-bg")}>
            <Icon name="open_in_new" className="text-label-lg" />View
          </a>
        </div>
      </div>
      <ConfirmDialog
        open={!!confirm}
        title={confirm === "open" ? "Open voting?" : confirm === "paused" ? "Pause voting?" : "Close voting?"}
        message={confirm === "open" ? "Voters will be able to cast votes on the public vote page straight away." : confirm === "paused" ? "Voters will not be able to vote until you open voting again. Votes already cast are kept." : "Voting will stop for everyone and the tallies will be frozen. You can open voting again later."}
        confirmLabel={confirm === "open" ? "Open voting" : confirm === "paused" ? "Pause voting" : "Close voting"}
        tone={confirm === "open" ? "primary" : "danger"}
        busy={mutation.isPending}
        onConfirm={() => confirm && mutation.mutate(confirm)}
        onClose={() => setConfirm(null)}
      />
    </section>
  );
}
