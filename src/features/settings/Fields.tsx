import type { ReactNode } from "react";
import { hintId } from "./fieldIds";

/** A labelled form control with an optional hint under it. */
export function Field({
  label,
  hint,
  htmlFor,
  children,
}: {
  label: string;
  hint?: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1 text-sm font-medium">
      <label htmlFor={htmlFor} className="text-muted-foreground">
        {label}
      </label>
      {children}
      {hint && (
        <span id={hintId(htmlFor)} className="text-muted-foreground text-xs">
          {hint}
        </span>
      )}
    </div>
  );
}

export const inputClass =
  "h-11 rounded-md border border-input bg-background px-3 text-sm shadow-sm focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none";
