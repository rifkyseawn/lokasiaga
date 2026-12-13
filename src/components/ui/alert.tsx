import type { HTMLAttributes } from "react";
import { cn } from "@/lib/format";

export type AlertVariant = "simulation" | "critical" | "warning" | "info";

export interface AlertProps extends HTMLAttributes<HTMLDivElement> {
  variant?: AlertVariant;
}

const alertVariants: Record<AlertVariant, string> = {
  simulation: "border-amber-300 bg-amber-50/90 text-amber-950",
  critical: "border-red-200 bg-red-50/85 text-red-900",
  warning: "border-amber-200 bg-amber-50/75 text-amber-950",
  info: "border-slate-200 bg-slate-50 text-slate-800",
};

export function Alert({ className, variant = "info", ...props }: AlertProps) {
  return (
    <div
      data-slot="alert"
      className={cn("rounded-xl border px-3.5 py-2.5 text-xs leading-relaxed", alertVariants[variant], className)}
      {...props}
    />
  );
}
