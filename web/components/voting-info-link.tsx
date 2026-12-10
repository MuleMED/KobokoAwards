"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { votingAPI } from "@/lib/voting-api";

/** Link to the vote page. Its label follows the voting state: open, closed, or neither yet. */
export function VotingInfoLink({ className = "text-link", children = "Voting information", openLabel, closedLabel = "Voting closed" }: { className?: string; children?: React.ReactNode; openLabel?: React.ReactNode; closedLabel?: React.ReactNode }) {
  const status = useQuery({ queryKey: ["voting", "status"], queryFn: () => votingAPI.status(), retry: false, refetchInterval: 5000 });
  const state = status.data?.state;
  const closed = state === "closed";
  return <Link className={closed ? `${className} is-closed` : className} href="/vote" data-voting-state={state}>
    {closed ? closedLabel : state === "open" && openLabel ? openLabel : children}
  </Link>;
}
