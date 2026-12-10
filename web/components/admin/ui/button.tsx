import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";
import { Icon } from "./icon";

const variants = {
  primary: "bg-primary text-on-primary hover:opacity-90",
  secondary: "bg-surface-subtle text-on-surface hover:bg-surface-muted",
  outline: "border border-outline bg-surface-card text-on-surface hover:bg-surface-subtle",
  soft: "bg-info-bg text-secondary hover:bg-[#dfeafe]",
  danger: "bg-danger-bg text-on-danger-bg hover:opacity-90",
  "danger-solid": "bg-danger-solid text-on-danger-solid hover:opacity-90",
  success: "bg-success-bg text-on-success-bg hover:opacity-90",
  ghost: "text-on-surface hover:bg-surface-subtle",
} as const;

export type ButtonVariant = keyof typeof variants;

export function buttonClass(variant: ButtonVariant = "primary", size: "sm" | "md" = "md") {
  return cn(
    "inline-flex shrink-0 items-center justify-center gap-1.5 rounded font-medium transition-[opacity,background-color] duration-state-change disabled:pointer-events-none disabled:opacity-50",
    size === "md" ? "px-4 py-2 text-label-md" : "px-3 py-1.5 text-label-sm",
    variants[variant],
  );
}

type Props = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: "sm" | "md"; icon?: string; busy?: boolean };

export function Button({ variant = "primary", size = "md", icon, busy, className, children, disabled, type = "button", ...props }: Props) {
  return (
    <button type={type} className={cn(buttonClass(variant, size), className)} disabled={disabled || busy} aria-busy={busy || undefined} {...props}>
      {busy ? <Icon name="progress_activity" className="animate-spin text-label-lg" /> : icon ? <Icon name={icon} className="text-label-lg" /> : null}
      {children}
    </button>
  );
}

export function IconButton({ icon, label, tone = "default", className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: string; label: string; tone?: "default" | "danger" }) {
  return (
    <button type="button" aria-label={label} title={label} className={cn("rounded p-1.5 transition-colors duration-state-change disabled:opacity-40", tone === "danger" ? "text-danger-solid hover:bg-danger-bg" : "text-on-surface hover:bg-surface-subtle", className)} {...props}>
      <Icon name={icon} className="text-title-md" />
    </button>
  );
}
