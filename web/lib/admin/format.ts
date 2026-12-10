const TZ = "Africa/Kampala";

export function eat(utc?: string | null, withTime = true): string {
  if (!utc) return "—";
  return new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", ...(withTime ? { hour: "2-digit", minute: "2-digit" } : {}), timeZone: TZ }).format(new Date(utc)) + (withTime ? " EAT" : "");
}

export function eatHour(utc: string): string {
  return new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: TZ }).format(new Date(utc));
}

export function timeAgo(utc?: string | null): string {
  if (!utc) return "never";
  const seconds = Math.round((Date.now() - Date.parse(utc)) / 1000);
  if (seconds < 0) return `in ${timeUntil(-seconds)}`;
  if (seconds < 45) return "a few seconds ago";
  if (seconds < 90) return "a minute ago";
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}
function timeUntil(seconds: number) {
  const hours = Math.round(seconds / 3600);
  return hours < 24 ? `${Math.max(1, hours)} h` : `${Math.round(hours / 24)} days`;
}

/** UTC ISO → value for <input type="datetime-local"> in EAT (UTC+3, no DST). */
export function toEATInput(utc?: string | null): string {
  if (!utc) return "";
  return new Date(Date.parse(utc) + 3 * 3_600_000).toISOString().slice(0, 16);
}
/** <input type="datetime-local"> value read as EAT → UTC ISO. */
export function fromEATInput(value: string): string | null {
  if (!value) return null;
  return new Date(Date.parse(`${value}:00+03:00`)).toISOString();
}

export function downloadFile(filename: string, content: string, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function toCSV(rows: (string | number | boolean | null | undefined)[][]): string {
  const cell = (v: unknown) => {
    let s = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // stop spreadsheet formula injection
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return rows.map((r) => r.map(cell).join(",")).join("\r\n");
}

export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}
