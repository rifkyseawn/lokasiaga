"use client";

import type { ReactNode } from "react";
import { Check } from "lucide-react";
import { cn } from "@/lib/format";

export interface CheckboxFieldProps {
  checked?: boolean;
  defaultChecked?: boolean;
  disabled?: boolean;
  onCheckedChange?: (checked: boolean) => void;
  children: ReactNode;
  className?: string;
}

/**
 * Accessible shadcn-style Checkbox field with >=44px mobile touch target.
 * Uses a visually-hidden native checkbox input for full keyboard, form, and screen-reader fidelity.
 */
export function CheckboxField({
  checked,
  defaultChecked,
  disabled = false,
  onCheckedChange,
  children,
  className,
}: CheckboxFieldProps) {
  return (
    <label
      data-slot="checkbox-field"
      className={cn(
        "group relative flex min-h-11 cursor-pointer items-center gap-3 rounded-xl border border-slate-200/80 bg-slate-50/75 px-3 py-2 text-sm transition-[background-color,border-color,transform] duration-150 ease-out hover:border-slate-300 hover:bg-white active:scale-[0.99] has-[:checked]:border-slate-900/25 has-[:checked]:bg-white has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-p3-fg",
        disabled && "pointer-events-none opacity-60",
        className,
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        defaultChecked={defaultChecked}
        disabled={disabled}
        onChange={(event) => onCheckedChange?.(event.target.checked)}
        className="peer sr-only"
      />
      <span
        aria-hidden="true"
        data-slot="checkbox-indicator"
        className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-slate-300 bg-white text-transparent shadow-2xs transition-[background-color,border-color,color,transform] duration-150 ease-out peer-checked:border-slate-900 peer-checked:bg-slate-900 peer-checked:text-white group-active:scale-95"
      >
        <Check className="h-3.5 w-3.5" strokeWidth={2.6} />
      </span>
      <span className="min-w-0 flex-1 wrap-anywhere text-slate-800">{children}</span>
    </label>
  );
}
