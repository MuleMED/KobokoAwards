import type { Metadata } from "next";
import { CategoryDirectory } from "@/components/public-directories";
import { PublicShell } from "@/components/public-shell";

export const metadata: Metadata = { title: "Categories", description: "Explore published Koboko Entertainment Awards categories." };
export default function CategoriesPage() { return <PublicShell><CategoryDirectory /></PublicShell>; }
