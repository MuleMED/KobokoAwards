"use client";

import { useQuery } from "@tanstack/react-query";
import { createContext, useContext } from "react";
import { adminAPI } from "@/lib/admin/admin-api";
import { PUBLIC_SITE_URL } from "@/lib/admin/api";
import type { Admin, Edition } from "@/lib/admin/types";

export const SessionContext = createContext<Admin | null>(null);
/** The signed-in administrator. Only use inside the console layout. */
export function useAdmin(): Admin {
  const admin = useContext(SessionContext);
  if (!admin) throw new Error("useAdmin must be used inside the console layout");
  return admin;
}

export const EditionContext = createContext<{ edition: Edition; editions: Edition[]; select: (id: string) => void } | null>(null);
/** The vote page (edition) the console is managing. */
export function useEdition() {
  const value = useContext(EditionContext);
  if (!value) throw new Error("useEdition must be used inside the console layout");
  return value;
}

export const keys = {
  me: ["me"] as const,
  editions: ["editions"] as const,
  stats: (e: string) => ["stats", e] as const,
  categories: (e: string) => ["categories", e] as const,
  nominees: (e: string) => ["nominees", e] as const,
  voters: (e: string) => ["voters", e] as const,
  results: (e: string) => ["results", e] as const,
  submissions: (e: string) => ["submissions", e] as const,
  sponsors: (e: string) => ["sponsors", e] as const,
  posts: ["posts"] as const,
  post: (id: string) => ["post", id] as const,
  admins: ["admins"] as const,
  siteProfile: ["site-profile"] as const,
  gallery: ["gallery"] as const,
};

export function useCategories(edition: string) {
  return useQuery({ queryKey: keys.categories(edition), queryFn: () => adminAPI.categories(edition) });
}
export function useNominees(edition: string) {
  return useQuery({ queryKey: keys.nominees(edition), queryFn: () => adminAPI.nominees(edition) });
}

/** The public address of one vote page: each has its own /vote/{slug}. */
export function publicVoteURL(slug: string) {
  return `${PUBLIC_SITE_URL}/vote/${encodeURIComponent(slug)}`;
}
export function publicStoryURL(slug: string) {
  return `${PUBLIC_SITE_URL}/stories/${encodeURIComponent(slug)}`;
}
