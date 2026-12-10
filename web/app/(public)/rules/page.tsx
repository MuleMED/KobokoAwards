import type { Metadata } from "next";
import { EditablePublicPage } from "@/components/public-directories";
import { PublicShell } from "@/components/public-shell";

export const metadata: Metadata = { title: "Rules & Guidelines", description: "Eligibility, nomination requirements and voting regulations for the Koboko Entertainment Awards." };
export default function RulesPage() { return <PublicShell><EditablePublicPage contentKey="public.rules" title="Rules & Guidelines" kicker="Awards" /></PublicShell>; }
