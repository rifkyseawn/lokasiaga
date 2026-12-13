"use client";

import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/format";

export interface SelectOption<T extends string = string> {
  value: T;
  label: string;
  description?: string;
}

export interface SelectProps<T extends string = string> {
  id?: string;
  value: T;
  options: ReadonlyArray<SelectOption<T>>;
  onValueChange: (value: T) => void;
  disabled?: boolean;
  ariaLabel?: string;
  className?: string;
}

/**
 * Accessible shadcn-style Select (custom trigger + floating listbox popover, 44px touch height).
 * Includes a visually-hidden native select mirror so form semantics and SSR option discovery work seamlessly.
 */
export function Select<T extends string = string>({
  id,
  value,
  options,
  onValueChange,
  disabled = false,
  ariaLabel,
  className,
}: SelectProps<T>) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const activeOption = options.find((opt) => opt.value === value) ?? options[0];

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  function handleTriggerKeyDown(event: KeyboardEvent<HTMLButtonElement>) {
    if (disabled) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const idx = options.findIndex((o) => o.value === value);
      const nextIdx =
        event.key === "ArrowDown"
          ? (idx + 1) % options.length
          : (idx - 1 + options.length) % options.length;
      onValueChange(options[nextIdx].value);
    }
  }

  return (
    <div ref={rootRef} data-slot="select" className={cn("relative w-full min-w-0", className)}>
      {/* Native semantic mirror for form/SSR compatibility */}
      <select
        tabIndex={-1}
        aria-hidden="true"
        value={value}
        disabled={disabled}
        onChange={(e) => onValueChange(e.target.value as T)}
        className="sr-only"
      >
        {options.map((opt) => (
          <option key={opt.value} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>

      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleTriggerKeyDown}
        className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-xl border border-slate-300/90 bg-white px-3.5 py-2 text-left text-sm font-medium text-slate-900 shadow-2xs transition-[border-color,background-color,transform] duration-150 ease-out hover:border-slate-400 hover:bg-slate-50/60 active:scale-[0.99] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-p3-fg disabled:cursor-not-allowed disabled:opacity-60"
      >
        <span className="min-w-0 truncate">{activeOption?.label ?? ""}</span>
        <ChevronDown
          className={cn(
            "h-4 w-4 shrink-0 text-slate-500 transition-transform duration-150 ease-out",
            open && "rotate-180",
          )}
          strokeWidth={2}
          aria-hidden="true"
        />
      </button>

      {open && (
        <ul
          role="listbox"
          aria-label={ariaLabel ?? "Pilihan skenario"}
          className="ui-popover-enter absolute right-0 left-0 z-30 mt-1.5 max-h-64 overflow-y-auto rounded-xl border border-slate-200 bg-white p-1 shadow-[0_12px_28px_rgba(15,23,42,0.14)]"
        >
          {options.map((opt) => {
            const selected = opt.value === value;
            return (
              <li key={opt.value} role="option" aria-selected={selected}>
                <button
                  type="button"
                  onClick={() => {
                    onValueChange(opt.value);
                    setOpen(false);
                  }}
                  className={cn(
                    "flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors duration-120 ease-out",
                    selected
                      ? "bg-slate-900 font-semibold text-white"
                      : "text-slate-800 hover:bg-slate-100",
                  )}
                >
                  <span className="min-w-0">
                    <span className="block leading-snug">{opt.label}</span>
                    {opt.description && (
                      <span
                        className={cn(
                          "mt-0.5 block text-[11px] font-normal leading-snug",
                          selected ? "text-slate-300" : "text-slate-500",
                        )}
                      >
                        {opt.description}
                      </span>
                    )}
                  </span>
                  {selected && <Check className="h-4 w-4 shrink-0" strokeWidth={2.4} aria-hidden="true" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
