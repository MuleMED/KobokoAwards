// Vote page themes: shared by the admin Theme settings and the public vote page.
import type { VoteBackground, VoteTemplate } from "@/lib/admin/types";

export const VOTE_TEMPLATES: { value: VoteTemplate; label: string; hint: string }[] = [
  { value: "cards", label: "Card Pills", hint: "Compact cards with nominee image and details" },
  { value: "progress", label: "Progress", hint: "Simple text list with progress bars, no images" },
  { value: "grid", label: "Grid Gallery", hint: "Large photo grid, image-forward layout" },
];

export const VOTE_BACKGROUNDS: { value: VoteBackground; label: string; css: string }[] = [
  { value: "none", label: "None", css: "none" },
  { value: "gradient", label: "Grey gradient", css: "linear-gradient(135deg, #e5e5e5 0%, #9a9a9a 100%)" },
  { value: "ocean", label: "Ocean", css: "linear-gradient(135deg, #17a597 0%, #1b3a6b 60%, #111b3d 100%)" },
  { value: "wave", label: "Wave", css: "radial-gradient(120% 80% at 0% 100%, #a855f7 0%, transparent 55%), radial-gradient(90% 70% at 100% 0%, #38bdf8 0%, transparent 60%), linear-gradient(135deg, #4338ca, #6d28d9)" },
  { value: "stripes", label: "Stripes", css: "repeating-linear-gradient(125deg, #14b8a6 0 22px, #ec4899 22px 44px)" },
  { value: "sunset", label: "Sunset", css: "linear-gradient(135deg, #fb923c 0%, #ef4444 55%, #b91c1c 100%)" },
  { value: "purple", label: "Purple", css: "linear-gradient(135deg, #8b5cf6 0%, #5b21b6 100%)" },
  { value: "rainbow", label: "Rainbow", css: "linear-gradient(135deg, #ef4444, #f59e0b, #22c55e, #3b82f6, #a855f7)" },
];

export const backgroundCSS = (value?: string | null) => VOTE_BACKGROUNDS.find((b) => b.value === value)?.css ?? "none";
