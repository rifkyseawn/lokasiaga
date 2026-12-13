import type { HTMLAttributes } from "react";
import { cn } from "@/lib/format";

export type BadgeVariant =
  | "critical"
  | "warning"
  | "safe"
  | "info"
  | "simulation"
  | "vona"
  | "neutral";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

const variantClasses: Record<BadgeVariant, string> = {
  critical: "bg-red-600 text-white",
  warning: "bg-amber-50 text-amber-900 ring-1 ring-amber-200/90",
  safe: "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200/90",
  info: "bg-blue-50 text-blue-800 ring-1 ring-blue-200/90",
  simulation: "bg-amber-100 text-amber-950 ring-1 ring-amber-400/90",
  vona: "bg-orange-50 text-orange-900 ring-1 ring-orange-200/95",
  neutral: "bg-slate-100 text-slate-700 ring-1 ring-slate-200/80",
};

export function Badge({ className, variant = "neutral", ...props }: BadgeProps) {
  return (
    <span
      data-slot="badge"
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold leading-tight tabular-nums",
        variantClasses[variant],
        className,
      )}
      {...props}
    />
  );
}
