"use client";

import { useEffect, useId, useRef, useState } from "react";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { Icon } from "./icon";

export function Modal({ open, title, onClose, children, footer, size = "md" }: { open: boolean; title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; size?: "md" | "lg" }) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>("input, textarea, select, button:not([data-close])")?.focus();
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { document.removeEventListener("keydown", onKey); document.body.style.overflow = ""; previous?.focus(); };
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-primary/40 p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={panel} role="dialog" aria-modal="true" aria-labelledby={titleId} className={cn("flex max-h-[90vh] w-full flex-col overflow-hidden rounded-lg border border-outline bg-surface-card shadow-xl", size === "md" ? "max-w-lg" : "max-w-2xl")}>
        <div className="flex items-center justify-between border-b border-outline px-6 py-4">
          <h2 id={titleId} className="text-headline-md text-primary">{title}</h2>
          <button type="button" data-close aria-label="Close" onClick={onClose} className="rounded-full p-1 text-muted-text hover:bg-surface-subtle"><Icon name="close" className="text-title-md" /></button>
        </div>
        <div className="overflow-y-auto p-6">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2.5 border-t border-outline px-6 py-4">{footer}</div>}
      </div>
    </div>
  );
}

/** A confirm step for destructive or public actions. `confirmText` makes the user type a word first. */
export function ConfirmDialog({ open, title, message, confirmLabel, tone = "danger", confirmText, busy, onConfirm, onClose }: {
  open: boolean; title: string; message: React.ReactNode; confirmLabel: string; tone?: "danger" | "primary"; confirmText?: string; busy?: boolean; onConfirm: () => void; onClose: () => void;
}) {
  const [typed, setTyped] = useState("");
  const close = () => { setTyped(""); onClose(); };
  return (
    <Modal open={open} title={title} onClose={close} footer={<>
      <Button variant="outline" onClick={close}>Cancel</Button>
      <Button variant={tone === "danger" ? "danger-solid" : "primary"} busy={busy} disabled={!!confirmText && typed !== confirmText} onClick={onConfirm}>{confirmLabel}</Button>
    </>}>
      <div className="flex flex-col gap-4 text-body-md text-on-surface">
        <div>{message}</div>
        {confirmText && (
          <label className="flex flex-col gap-1.5">
            <span className="text-label-md text-primary">Type <strong>{confirmText}</strong> to confirm</span>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} className="field" autoComplete="off" />
          </label>
        )}
      </div>
    </Modal>
  );
}
