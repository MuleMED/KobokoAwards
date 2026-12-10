"use client";

import { useRef, useState } from "react";
import { adminAPI } from "@/lib/admin/admin-api";
import { cn } from "@/lib/utils";
import { Icon } from "./icon";
import { useToast } from "./toast";

export function Switch({ checked, onChange, label, size = "md", disabled }: { checked: boolean; onChange: (value: boolean) => void; label: string; size?: "sm" | "md"; disabled?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} title={label} disabled={disabled} onClick={() => onChange(!checked)}
      className={cn("flex shrink-0 rounded-full transition-colors duration-state-change disabled:opacity-50", checked ? "justify-end bg-primary" : "justify-start bg-outline-strong", size === "md" ? "h-6 w-12 p-1" : "h-5 w-9 p-0.5")}>
      <span className={cn("rounded-full bg-white shadow-sm", size === "md" ? "h-4 w-4" : "h-4 w-4")} />
    </button>
  );
}

export function Avatar({ src, name, className }: { src?: string | null; name: string; className?: string }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]?.toUpperCase()).join("") || "?";
  if (src) {
    // eslint-disable-next-line @next/next/no-img-element -- uploaded images may be data: or backend URLs
    return <img src={src} alt="" className={cn("h-9 w-9 shrink-0 rounded-full border border-outline object-cover", className)} />;
  }
  return <span aria-hidden="true" className={cn("flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-muted text-label-sm font-semibold text-primary", className)}>{initials}</span>;
}

export function Badge({ tone = "neutral", children, className }: { tone?: "neutral" | "info" | "success" | "warning" | "danger"; children: React.ReactNode; className?: string }) {
  const tones = { neutral: "bg-surface-subtle text-on-surface-subtle", info: "bg-info-bg text-on-info-bg", success: "bg-success-bg text-on-success-bg", warning: "bg-warning-bg text-on-warning-bg", danger: "bg-danger-bg text-on-danger-bg" };
  return <span className={cn("inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-label-sm", tones[tone], className)}>{children}</span>;
}

/** Upload area that sends the file to /admin/uploads and returns its URL. */
export function ImagePicker({ value, onChange, label, hint = "PNG or JPG up to 15 MB", shape = "round" }: { value?: string | null; onChange: (url: string | null) => void; label: string; hint?: string; shape?: "round" | "square" }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  async function pick(file?: File) {
    if (!file) return;
    if (!/^image\/(png|jpe?g|webp)$/.test(file.type)) return toast("Choose a PNG, JPG or WebP image.", "error");
    if (file.size > 15 * 1024 * 1024) return toast("The image is larger than 15 MB.", "error");
    setBusy(true);
    try { onChange((await adminAPI.upload(file)).url); } catch (e) { toast((e as Error).message, "error"); } finally { setBusy(false); if (input.current) input.current.value = ""; }
  }
  return (
    <div className="flex flex-col gap-1.5">
      <span className="label">{label}</span>
      <div
        role="button" tabIndex={0} onClick={() => input.current?.click()} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); input.current?.click(); } }}
        onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void pick(e.dataTransfer.files[0]); }}
        className="flex cursor-pointer items-center gap-4 rounded-md border border-dashed border-outline-strong bg-surface-subtle/60 p-4 transition-colors hover:bg-surface-subtle">
        {value ? (
          // eslint-disable-next-line @next/next/no-img-element -- preview of an uploaded image
          <img src={value} alt="" className={cn("h-14 w-14 shrink-0 border border-outline object-cover", shape === "round" ? "rounded-full" : "rounded-md bg-white object-contain")} />
        ) : (
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-outline bg-surface-card text-secondary">
            <Icon name={busy ? "progress_activity" : "photo_camera"} className={cn("text-headline-md", busy && "animate-spin")} />
          </span>
        )}
        <div className="min-w-0 flex-1">
          <p className="text-label-md text-primary">{busy ? "Uploading…" : value ? "Replace image" : "Upload an image"}</p>
          <p className="text-body-sm text-muted-text">{hint}. Click or drop a file.</p>
        </div>
        {value && <button type="button" onClick={(e) => { e.stopPropagation(); onChange(null); }} className="rounded px-2 py-1 text-label-sm text-on-danger-bg hover:bg-danger-bg">Remove</button>}
      </div>
      <input ref={input} type="file" accept="image/png,image/jpeg,image/webp" className="hidden" onChange={(e) => void pick(e.target.files?.[0])} />
    </div>
  );
}

export function EmptyState({ icon, title, children }: { icon: string; title: string; children?: React.ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 py-12 text-center">
      <span className="flex h-12 w-12 items-center justify-center rounded-lg bg-info-bg text-secondary"><Icon name={icon} className="text-headline-lg" /></span>
      <h3 className="text-headline-sm text-primary">{title}</h3>
      {children && <div className="text-body-md text-muted-text">{children}</div>}
    </div>
  );
}

export function Loading({ label = "Loading…" }: { label?: string }) {
  return <div className="flex items-center justify-center gap-2 py-16 text-body-md text-muted-text"><Icon name="progress_activity" className="animate-spin" />{label}</div>;
}

export function ErrorNote({ error }: { error: unknown }) {
  return <div className="rounded-md border border-on-danger-bg/20 bg-danger-bg px-4 py-3 text-body-sm text-on-danger-bg">{(error as Error)?.message ?? "Something went wrong."}</div>;
}
