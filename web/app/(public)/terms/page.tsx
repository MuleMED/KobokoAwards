import type { Metadata } from "next";
import { EditablePublicPage } from "@/components/public-directories";
import { PublicShell } from "@/components/public-shell";

export const metadata: Metadata = { title: "Terms of Service", description: "The terms that apply to the Koboko Entertainment Awards website, voting and participation." };
export default function TermsPage() { return <PublicShell><EditablePublicPage contentKey="public.terms" title="Terms of Service" kicker="Legal" /></PublicShell>; }
