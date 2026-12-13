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
  critical: "bg-red-50 text-red-700 ring-1 ring-red-200/80",
  warning: "bg-amber-50 text-amber-800 ring-1 ring-amber-200/80",
  safe: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200/80",
  info: "bg-slate-100 text-slate-700 ring-1 ring-slate-200/80",
  simulation: "bg-slate-100 text-slate-700 ring-1 ring-amber-300/80",
  vona: "bg-slate-100 text-slate-700 ring-1 ring-slate-200/80",
  neutral: "bg-slate-100 text-slate-700",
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
