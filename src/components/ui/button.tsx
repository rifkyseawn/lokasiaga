import type { ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/format";

export type ButtonVariant = "default" | "secondary" | "outline" | "ghost" | "destructive" | "simulation";
export type ButtonSize = "default" | "sm" | "icon";

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const variantClasses: Record<ButtonVariant, string> = {
  default: "bg-topbar text-white hover:bg-slate-800 shadow-2xs",
  secondary: "bg-slate-100 text-slate-900 hover:bg-slate-200/80",
  outline: "border border-slate-200 bg-white text-slate-800 hover:bg-slate-50 hover:text-slate-950",
  ghost: "bg-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-950",
  destructive: "bg-p1-fg text-white hover:bg-red-800 shadow-2xs",
  simulation: "border border-amber-300 bg-amber-50 text-amber-950 hover:bg-amber-100",
};

const sizeClasses: Record<ButtonSize, string> = {
  default: "min-h-11 px-4 py-2 text-sm",
  sm: "min-h-9 px-3 py-1.5 text-xs",
  icon: "h-9 w-9 p-0",
};

export function Button({
  className,
  variant = "default",
  size = "default",
  type = "button",
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      data-slot="button"
      className={cn(
        "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-xl font-semibold transition-[background-color,color,border-color,transform] duration-150 ease-out active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-p3-fg disabled:pointer-events-none disabled:opacity-55",
        variantClasses[variant],
        sizeClasses[size],
        className,
      )}
      {...props}
    />
  );
}
