import type { Metadata } from "next";
import { EditablePublicPage } from "@/components/public-directories";
import { PublicShell } from "@/components/public-shell";

export const metadata: Metadata = { title: "Events & schedule", description: "View event and schedule information published by KEA." };
export default function EventsPage() { return <PublicShell><EditablePublicPage contentKey="public.events" title="Events & schedule" kicker="What's on" /></PublicShell>; }
