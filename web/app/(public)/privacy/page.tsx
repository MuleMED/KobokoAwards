import type { Metadata } from "next";
import { EditablePublicPage } from "@/components/public-directories";
import { PublicShell } from "@/components/public-shell";

export const metadata: Metadata = { title: "Privacy Policy", description: "How the Koboko Entertainment Awards collects, uses and protects personal information." };
export default function PrivacyPage() { return <PublicShell><EditablePublicPage contentKey="public.privacy" title="Privacy Policy" kicker="Legal" /></PublicShell>; }
