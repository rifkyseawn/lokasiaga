"use client";

import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/format";

export interface CollapsibleCardProps {
  open: boolean;
  onToggle: () => void;
  trigger: ReactNode;
  toggleLabel?: string;
  children: ReactNode;
  className?: string;
  contentClassName?: string;
}

/**
 * Accessible shadcn-style Collapsible card with compositor-only reveal animation.
 */
export function CollapsibleCard({
  open,
  onToggle,
  trigger,
  toggleLabel,
  children,
  className,
  contentClassName,
}: CollapsibleCardProps) {
  return (
    <div data-slot="collapsible" data-state={open ? "open" : "closed"} className={cn("rounded-xl ring-1", className)}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex min-h-10 w-full cursor-pointer items-start justify-between gap-2 px-3 py-2 text-left transition-colors duration-150 ease-out active:scale-[0.995] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-p3-fg"
      >
        <div className="min-w-0 flex-1">{trigger}</div>
        <span className="mt-0.5 inline-flex shrink-0 items-center gap-0.5 text-[11px] font-semibold text-slate-700">
          {toggleLabel && <span>{toggleLabel}</span>}
          <ChevronDown
            className={cn(
              "h-3.5 w-3.5 text-slate-500 transition-transform duration-150 ease-out",
              open && "rotate-180",
            )}
            strokeWidth={2}
            aria-hidden="true"
          />
        </span>
      </button>
      {open && (
        <div className={cn("ui-reveal-enter px-3 pb-2.5", contentClassName)}>
          {children}
        </div>
      )}
    </div>
  );
}
