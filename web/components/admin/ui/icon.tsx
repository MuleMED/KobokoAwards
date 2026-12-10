import { cn } from "@/lib/utils";

/** Material Symbols icon. Decorative unless `label` is given. */
export function Icon({ name, className, label }: { name: string; className?: string; label?: string }) {
  return (
    <span className={cn("material-symbols-outlined", className)} aria-hidden={label ? undefined : true} aria-label={label} role={label ? "img" : undefined}>
      {name}
    </span>
  );
}
