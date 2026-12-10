import type { Metadata } from "next";
import { EditablePublicPage } from "@/components/public-directories";
import { PublicShell } from "@/components/public-shell";

export const metadata: Metadata = { title: "Cookie Policy", description: "The cookies and browser storage used by the Koboko Entertainment Awards website." };
export default function CookiesPage() { return <PublicShell><EditablePublicPage contentKey="public.cookies" title="Cookie Policy" kicker="Legal" /></PublicShell>; }
