/** Profile links a nominee can have. The order here is the order the icons appear in. Keep in step with nomineePlatforms in api/admin.go. */
export const PLATFORMS = [
  { key: "youtube", label: "YouTube", placeholder: "https://youtube.com/@channel" },
  { key: "spotify", label: "Spotify", placeholder: "https://open.spotify.com/artist/…" },
  { key: "apple_music", label: "Apple Music", placeholder: "https://music.apple.com/…" },
  { key: "audiomack", label: "Audiomack", placeholder: "https://audiomack.com/…" },
  { key: "boomplay", label: "Boomplay", placeholder: "https://www.boomplay.com/artists/…" },
  { key: "tiktok", label: "TikTok", placeholder: "https://www.tiktok.com/@name" },
  { key: "instagram", label: "Instagram", placeholder: "https://instagram.com/name" },
  { key: "facebook", label: "Facebook", placeholder: "https://facebook.com/name" },
  { key: "x", label: "X (Twitter)", placeholder: "https://x.com/name" },
  { key: "website", label: "Website", placeholder: "https://…" },
] as const;

export type Platform = (typeof PLATFORMS)[number]["key"];

export const LINK_PATTERN = /^https?:\/\/[^\s]+\.[^\s]+$/;

/** The links that are set, in display order. */
export function filledLinks(links: Partial<Record<string, string | undefined>> | null | undefined) {
  return PLATFORMS.flatMap((platform) => {
    const href = links?.[platform.key]?.trim();
    return href && LINK_PATTERN.test(href) ? [{ ...platform, href }] : [];
  });
}
