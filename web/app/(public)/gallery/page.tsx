import type { Metadata } from "next";
import { PublicGallery } from "@/components/public-directories";
import { PublicShell } from "@/components/public-shell";

export const metadata: Metadata = { title: "Gallery", description: "Photographs and highlights from Koboko Entertainment Awards events." };

export default function GalleryPage() { return <PublicShell><PublicGallery /></PublicShell>; }
