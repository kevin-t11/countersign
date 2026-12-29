"use client";

import { useId, type ComponentProps } from "react";
import { Input, type InputProps } from "@/components/motion/input";
import { cn } from "@/lib/utils";

type Extra = { label: string; hint?: string };

const LABEL = "block px-0 text-ui font-semibold";

/** beUI's input, squared off to match the buttons, with room for a hint under it. */
export function TextField({ label, hint, className, ...props }: Omit<InputProps, "classNames" | "error"> & Extra) {
  const hintId = useId();
  return (
    <div className="space-y-1.5">
      <Input
        label={label} aria-describedby={hint ? hintId : undefined} className={className}
        classNames={{
          label: LABEL,
          field: "rounded-control border-input bg-card has-focus-visible:border-ring has-focus-visible:ring-2 has-focus-visible:ring-ring",
          input: "px-3 placeholder:text-muted-foreground sm:text-ui",
        }}
        {...props}
      />
      {hint ? <p id={hintId} className="text-caption text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function TextArea({ label, hint, className, ...props }: ComponentProps<"textarea"> & Extra) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className={LABEL}>{label}</label>
      <textarea
        id={id} rows={4} aria-describedby={hint ? `${id}-hint` : undefined}
        className={cn("field-sizing-content min-h-24 w-full min-w-0 rounded-control border border-input bg-card px-3 py-2 text-base placeholder:text-muted-foreground sm:text-ui", className)}
        {...props}
      />
      {hint ? <p id={`${id}-hint`} className="text-caption text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export function SelectField({ label, options, className, ...props }: ComponentProps<"select"> & { label: string; options: readonly { value: string; label: string }[] }) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className={LABEL}>{label}</label>
      <select id={id} className={cn("min-h-11 w-full rounded-control border border-input bg-card px-3 text-base sm:text-ui", className)} {...props}>
        {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
    </div>
  );
}

export type Option<T extends string> = { value: T; label: string };

/** A few choices side by side. Native radios, so arrow keys and form data work without extra code. */
export function Choice<T extends string>({
  label, name, options, value, defaultValue, onChange,
}: { label: string; name?: string; options: readonly Option<T>[]; value?: T; defaultValue?: T; onChange?: (value: T) => void }) {
  const fallback = useId();
  return (
    <fieldset className="min-w-0 space-y-1.5">
      <legend className="text-ui font-semibold">{label}</legend>
      <div className="flex rounded-control bg-muted p-1">
        {options.map((option) => (
          <label
            key={option.value}
            className="relative flex min-h-9 min-w-0 flex-1 items-center justify-center rounded-md px-3 text-ui font-medium text-muted-foreground transition-colors duration-150 has-checked:bg-card has-checked:text-foreground has-checked:shadow-raised has-focus-visible:outline-2 has-focus-visible:outline-ring"
          >
            <input
              type="radio" name={name ?? fallback} value={option.value} className="absolute inset-0 appearance-none rounded-md outline-none"
              {...(value === undefined ? { defaultChecked: option.value === defaultValue } : { checked: option.value === value, onChange: () => onChange?.(option.value) })}
            />
            <span className="truncate">{option.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
