"use client";

import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/format";

export interface TabDefinition<T extends string> {
  key: T;
  label: string;
}

export interface TabsProps<T extends string> {
  ariaLabel: string;
  tabs: ReadonlyArray<TabDefinition<T>>;
  activeKey: T;
  onChange: (key: T) => void;
  children: (ids: { tabId: (key: T) => string; panelId: (key: T) => string }) => ReactNode;
}

/**
 * Accessible shadcn-style Tabs with keyboard roving navigation and smooth sliding active indicator.
 */
export function Tabs<T extends string>({
  ariaLabel,
  tabs,
  activeKey,
  onChange,
  children,
}: TabsProps<T>) {
  const id = useId();
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const activeIndex = Math.max(0, tabs.findIndex((t) => t.key === activeKey));

  function moveTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const next =
      event.key === "Home"
        ? 0
        : event.key === "End"
          ? tabs.length - 1
          : event.key === "ArrowLeft"
            ? (index + tabs.length - 1) % tabs.length
            : event.key === "ArrowRight"
              ? (index + 1) % tabs.length
              : null;
    if (next === null) return;
    event.preventDefault();
    onChange(tabs[next].key);
    refs.current[next]?.focus();
  }

  const tabId = (key: T) => `${id}-tab-${key}`;
  const panelId = (key: T) => `${id}-panel-${key}`;

  return (
    <div data-slot="tabs" className="flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        role="tablist"
        aria-label={ariaLabel}
        className="relative grid shrink-0 border-b border-slate-200/80 bg-white px-3 sm:px-5"
        style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
      >
        {tabs.map(({ key, label }, index) => {
          const isActive = activeKey === key;
          return (
            <button
              key={key}
              ref={(node) => {
                refs.current[index] = node;
              }}
              type="button"
              role="tab"
              id={tabId(key)}
              aria-controls={panelId(key)}
              aria-selected={isActive}
              tabIndex={isActive ? 0 : -1}
              onClick={() => onChange(key)}
              onKeyDown={(event) => moveTab(event, index)}
              className={cn(
                "relative min-h-11 min-w-0 cursor-pointer px-1 text-sm font-semibold transition-colors duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-p3-fg",
                isActive ? "text-slate-950" : "text-slate-500 hover:bg-slate-50 hover:text-slate-900",
              )}
            >
              <span>{label}</span>
            </button>
          );
        })}
        {/* Compositor-only sliding active tab indicator */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-3 bottom-0 left-3 h-[2.5px] sm:right-5 sm:left-5"
        >
          <span
            className="block h-full rounded-full bg-topbar transition-transform duration-180 ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{
              width: `${100 / tabs.length}%`,
              transform: `translateX(${activeIndex * 100}%)`,
            }}
          />
        </span>
      </div>
      {children({ tabId, panelId })}
    </div>
  );
}
