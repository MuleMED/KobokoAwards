import type { Platform } from "@/lib/nominee-links";

/** Simple, recognisable marks for each platform, drawn in the current text colour. */
export function PlatformIcon({ platform, className }: { platform: Platform; className?: string }) {
  const common = { className, viewBox: "0 0 24 24", "aria-hidden": true, focusable: false } as const;
  switch (platform) {
    case "youtube":
      return <svg {...common}><rect x="2" y="5" width="20" height="14" rx="4" fill="currentColor" /><path d="M10 9v6l5-3z" fill="#fff" /></svg>;
    case "spotify":
      return <svg {...common}><circle cx="12" cy="12" r="10" fill="currentColor" /><g fill="none" stroke="#fff" strokeLinecap="round"><path d="M7 9.6c3.4-1 7-.7 10 .9" strokeWidth="1.9" /><path d="M7.6 12.6c2.8-.8 5.6-.5 8.1.8" strokeWidth="1.6" /><path d="M8.2 15.4c2.2-.6 4.3-.4 6.2.6" strokeWidth="1.3" /></g></svg>;
    case "apple_music":
      return <svg {...common}><rect x="2" y="2" width="20" height="20" rx="5" fill="currentColor" /><path d="M10 16.2V8.4l6-1.4v7.6" fill="none" stroke="#fff" strokeWidth="1.6" strokeLinejoin="round" /><circle cx="8.6" cy="16.3" r="1.7" fill="#fff" /><circle cx="14.6" cy="14.7" r="1.7" fill="#fff" /></svg>;
    case "audiomack":
      return <svg {...common}><rect x="2" y="2" width="20" height="20" rx="5" fill="currentColor" /><path d="M6 13v-2M9 15V9M12 17V7M15 15V9M18 13v-2" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" /></svg>;
    case "boomplay":
      return <svg {...common}><circle cx="12" cy="12" r="10" fill="currentColor" /><path d="M10 7.5v9l6.5-4.5z" fill="#fff" /></svg>;
    case "tiktok":
      return <svg {...common}><rect x="2" y="2" width="20" height="20" rx="5" fill="currentColor" /><path d="M13.5 6v8.2a2.7 2.7 0 1 1-2.2-2.65M13.5 6c.4 1.9 1.7 3 3.5 3.1" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" /></svg>;
    case "instagram":
      return <svg {...common}><rect x="2" y="2" width="20" height="20" rx="6" fill="currentColor" /><rect x="6" y="6" width="12" height="12" rx="4" fill="none" stroke="#fff" strokeWidth="1.7" /><circle cx="12" cy="12" r="2.8" fill="none" stroke="#fff" strokeWidth="1.7" /><circle cx="15.9" cy="8.1" r="1" fill="#fff" /></svg>;
    case "facebook":
      return <svg {...common}><circle cx="12" cy="12" r="10" fill="currentColor" /><path d="M13.2 19v-6h2l.3-2.4h-2.3V9.2c0-.7.2-1.2 1.2-1.2h1.2V5.9c-.6-.1-1.3-.1-1.9-.1-1.9 0-3.1 1.1-3.1 3.2v1.7H8.6V13h2V19z" fill="#fff" /></svg>;
    case "x":
      return <svg {...common}><rect x="2" y="2" width="20" height="20" rx="5" fill="currentColor" /><path d="m7 7 10 10M17 7 7 17" stroke="#fff" strokeWidth="1.9" strokeLinecap="round" /></svg>;
    default:
      return <svg {...common}><circle cx="12" cy="12" r="10" fill="currentColor" /><g fill="none" stroke="#fff" strokeWidth="1.4"><circle cx="12" cy="12" r="6" /><path d="M6 12h12M12 6c-2.2 2.2-2.2 9.8 0 12M12 6c2.2 2.2 2.2 9.8 0 12" /></g></svg>;
  }
}

/** Brand colours for each platform's icon. */
export const PLATFORM_COLOR: Record<Platform, string> = {
  youtube: "#ff0000", spotify: "#1db954", apple_music: "#fa2d48", audiomack: "#ffa200", boomplay: "#1f1f1f",
  tiktok: "#111111", instagram: "#d6249f", facebook: "#1877f2", x: "#111111", website: "#5b5a56",
};
