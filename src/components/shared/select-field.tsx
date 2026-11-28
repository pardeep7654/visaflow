"use client";

import { Controller, type Control, type FieldValues, type Path } from "react-hook-form";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FormField } from "./form-field";

const NONE = "__none__";

/**
 * React Hook Form + shadcn Select. `noneLabel` adds an empty option that maps
 * to "" (schemas turn "" into null).
 */
export function SelectField<T extends FieldValues>({
  control,
  name,
  label,
  options,
  error,
  noneLabel,
  optional,
  hint,
  className,
  placeholder,
  disabled,
}: {
  control: Control<T>;
  name: Path<T>;
  label: string;
  options: readonly { value: string; label: string }[];
  error?: string;
  noneLabel?: string;
  optional?: boolean;
  hint?: string;
  className?: string;
  placeholder?: string;
  disabled?: boolean;
}) {
  const id = `field-${String(name)}`;
  return (
    <FormField id={id} label={label} optional={optional} error={error} hint={hint} className={className}>
      <Controller
        control={control}
        name={name}
        render={({ field }) => (
          <Select
            value={field.value ? String(field.value) : noneLabel ? NONE : ""}
            onValueChange={(v) => field.onChange(v === NONE ? "" : v)}
            disabled={disabled}
          >
            <SelectTrigger id={id} className="h-9! w-full" aria-invalid={!!error} onBlur={field.onBlur}>
              <SelectValue placeholder={placeholder ?? "Select"} />
            </SelectTrigger>
            <SelectContent>
              {noneLabel ? <SelectItem value={NONE}>{noneLabel}</SelectItem> : null}
              {options.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      />
    </FormField>
  );
}
