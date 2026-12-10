// Finds web and email addresses in plain story text so the website can show
// them as links. Shared with the admin so editors see exactly which addresses
// will become clickable.
//
// Only http(s) and mailto links are ever produced: text such as
// "javascript:..." is left as plain text.

export type TextPart =
  | { kind: "text"; text: string }
  | { kind: "link"; text: string; href: string };

const LINK_PATTERN = /\b(?:https?:\/\/|www\.)[^\s<>"]+|\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gi;
// Punctuation that usually ends a sentence rather than the address.
const TRAILING = /[.,;:!?'")\]}…]+$/;

function toHref(raw: string): string | null {
  if (raw.includes("@") && !/^(?:https?:\/\/|www\.)/i.test(raw)) {
    return `mailto:${raw}`;
  }
  try {
    const url = new URL(/^www\./i.test(raw) ? `https://${raw}` : raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.hostname.includes(".")) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** Splits text into plain runs and links, in order. */
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(LINK_PATTERN)) {
    let raw = match[0];
    const trailing = raw.match(TRAILING)?.[0] ?? "";
    // Keep a closing bracket that belongs to the address, e.g. a Wikipedia link.
    let keep = raw.length - trailing.length;
    if (trailing.startsWith(")") && raw.slice(0, keep).includes("(")) keep += 1;
    raw = raw.slice(0, keep);
    const href = toHref(raw);
    if (!href) continue;
    const start = match.index ?? 0;
    if (start > last) parts.push({ kind: "text", text: text.slice(last, start) });
    parts.push({ kind: "link", text: raw, href });
    last = start + raw.length;
  }
  if (last < text.length) parts.push({ kind: "text", text: text.slice(last) });
  return parts;
}

/** The distinct links found in text, in order of appearance. */
export function findLinks(text: string): { text: string; href: string }[] {
  const seen = new Set<string>();
  const out: { text: string; href: string }[] = [];
  for (const part of splitLinks(text)) {
    if (part.kind === "link" && !seen.has(part.href)) {
      seen.add(part.href);
      out.push({ text: part.text, href: part.href });
    }
  }
  return out;
}
