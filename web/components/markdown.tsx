import React from "react";

/*
 * A small, safe Markdown renderer for text written in the admin console.
 * It builds React elements only (no raw HTML), so pasted markup cannot run on the site.
 *
 * Blocks: "# "/"## " (h2), "### " (h3) and "#### " (h4) headings, "- " / "* " bullets, "1. " numbered lists, "> " quotes,
 * "![alt](url)" images on their own line, and paragraphs (a single line break stays a line break).
 * Inline: **bold**, __bold__, *italic*, _italic_, ~~strike~~, `code`, [text](url) and bare web addresses.
 */

const SAFE_URL = /^(https?:\/\/|mailto:|tel:|\/(?!\/)|#)/i;

function safeHref(raw: string): string | null {
  const href = raw.trim();
  if (SAFE_URL.test(href)) return href;
  // "www.example.com" or "example.com/page": treat as a web address.
  if (/^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(href)) return `https://${href}`;
  return null;
}

function linkProps(href: string) {
  const external = /^https?:/i.test(href);
  return external ? { href, target: "_blank", rel: "noopener noreferrer nofollow ugc" } : { href };
}

const INLINE = /(\*\*[^*\n]+?\*\*|__[^_\n]+?__|~~[^~\n]+?~~|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)|(?<![\w*])\*(?!\s)[^*\n]+?(?<!\s)\*(?!\w)|(?<![\w_])_(?!\s)[^_\n]+?(?<!\s)_(?![\w_])|https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]|\b[\w.+-]+@[\w-]+\.[\w.-]+\b)/g;

/** Renders inline Markdown (bold, italic, links…) inside one line or paragraph. */
export function MarkdownInline({ text }: { text: string }) {
  return <>{renderInline(text, "i")}</>;
}

function renderInline(text: string, keyPrefix: string): React.ReactNode[] {
  const out: React.ReactNode[] = [];
  let last = 0;
  let n = 0;
  for (const match of text.matchAll(INLINE)) {
    const token = match[0];
    const start = match.index ?? 0;
    if (start > last) out.push(text.slice(last, start));
    last = start + token.length;
    const key = `${keyPrefix}-${n++}`;
    if (token.startsWith("**") || token.startsWith("__")) out.push(<strong key={key}>{renderInline(token.slice(2, -2), key)}</strong>);
    else if (token.startsWith("~~")) out.push(<s key={key}>{renderInline(token.slice(2, -2), key)}</s>);
    else if (token.startsWith("`")) out.push(<code key={key}>{token.slice(1, -1)}</code>);
    else if (token.startsWith("[")) {
      const link = token.match(/^\[([^\]]+)\]\(([^)\s]+)\)$/);
      const href = link ? safeHref(link[2]) : null;
      out.push(href ? <a key={key} {...linkProps(href)}>{renderInline(link![1], key)}</a> : token);
    } else if (token.startsWith("*") || token.startsWith("_")) out.push(<em key={key}>{renderInline(token.slice(1, -1), key)}</em>);
    else if (/^https?:/i.test(token)) out.push(<a key={key} {...linkProps(token)}>{token}</a>);
    else out.push(<a key={key} href={`mailto:${token}`}>{token}</a>);
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Line breaks inside a paragraph stay as line breaks. */
function withBreaks(text: string, key: string) {
  return text.split("\n").flatMap((line, i) => i === 0 ? renderInline(line, `${key}-${i}`) : [<br key={`${key}-br${i}`} />, ...renderInline(line, `${key}-${i}`)]);
}

/** Renders a whole Markdown document as blocks. */
export function Markdown({ text, className }: { text: string; className?: string }) {
  const lines = text.replace(/\\n/g, "\n").replace(/\r\n?/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;
  const key = () => `b${blocks.length}`;
  while (i < lines.length) {
    const line = lines[i].trim();
    if (!line) { i++; continue; }
    const heading = line.match(/^(#{1,4})\s+(.*)$/);
    if (heading) {
      // The page title is the h1, so "#" and "##" are h2, "###" is h3, "####" is h4.
      const level = Math.max(2, heading[1].length);
      const Tag = `h${level}` as "h2";
      blocks.push(<Tag key={key()}>{renderInline(heading[2], key())}</Tag>);
      i++; continue;
    }
    if (/^(---+|\*\*\*+)$/.test(line)) { blocks.push(<hr key={key()} />); i++; continue; }
    const image = line.match(/^!\[([^\]]*)\]\(([^)\s]+)\)$/);
    if (image && safeHref(image[2])) {
      // eslint-disable-next-line @next/next/no-img-element -- admin-provided images of any size
      blocks.push(<figure key={key()}><img src={safeHref(image[2])!} alt={image[1]} loading="lazy" />{image[1] && <figcaption>{image[1]}</figcaption>}</figure>);
      i++; continue;
    }
    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) quote.push(lines[i++].trim().replace(/^>\s?/, ""));
      const k = key();
      blocks.push(<blockquote key={k}><p>{withBreaks(quote.join("\n"), k)}</p></blockquote>);
      continue;
    }
    if (/^[-*•]\s+/.test(line) || /^\d+[.)]\s+/.test(line)) {
      const ordered = /^\d+[.)]\s+/.test(line);
      const marker = ordered ? /^\d+[.)]\s+/ : /^[-*•]\s+/;
      const items: string[] = [];
      while (i < lines.length && marker.test(lines[i].trim())) items.push(lines[i++].trim().replace(marker, ""));
      const k = key();
      const children = items.map((item, j) => <li key={j}>{renderInline(item, `${k}-${j}`)}</li>);
      blocks.push(ordered ? <ol key={k}>{children}</ol> : <ul key={k}>{children}</ul>);
      continue;
    }
    const paragraph: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,4}\s|>|[-*•]\s|\d+[.)]\s|!\[|---+$)/.test(lines[i].trim())) paragraph.push(lines[i++].trim());
    if (!paragraph.length) { paragraph.push(line); i++; }
    const k = key();
    blocks.push(<p key={k}>{withBreaks(paragraph.join("\n"), k)}</p>);
  }
  return <div className={className ? `markdown ${className}` : "markdown"}>{blocks}</div>;
}

/** Plain text of Markdown, for previews, meta descriptions and search. */
export function stripMarkdown(text: string) {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}(#{1,6}|>|[-*•]|\d+[.)])\s+/gm, "")
    .replace(/(\*\*|__|~~|`)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])\*(?!\s)([^*\n]+?)\*(?!\w)/g, "$1$2")
    .replace(/(^|[^\w_])_(?!\s)([^_\n]+?)_(?![\w_])/g, "$1$2");
}
