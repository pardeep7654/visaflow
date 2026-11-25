"use client";

import { useState, useTransition } from "react";
import type { FieldValues, Path, UseFormReturn } from "react-hook-form";
import type { ActionResult } from "@/lib/action-result";

/**
 * Bridges React Hook Form (client validation) and a Server Action (which
 * re-validates). Maps server field errors back onto the form and exposes a
 * form-level error message.
 */
export function useServerForm<TValues extends FieldValues, TOutput, TData>(
  form: UseFormReturn<TValues, unknown, TOutput>,
  action: (values: TOutput) => Promise<ActionResult<TData>>,
  options: { onSuccess?: (data: TData, message?: string) => void } = {},
) {
  const [pending, startTransition] = useTransition();
  const [formError, setFormError] = useState<{ message: string; code?: string } | null>(null);

  const onSubmit = form.handleSubmit((values) => {
    setFormError(null);
    startTransition(async () => {
      try {
        const result = await action(values);
        if (result.ok) {
          options.onSuccess?.(result.data, result.message);
          return;
        }
        if (result.fieldErrors) {
          for (const [field, message] of Object.entries(result.fieldErrors)) {
            if (field in form.getValues()) form.setError(field as Path<TValues>, { message });
          }
        }
        setFormError({ message: result.error, code: result.code });
      } catch {
        // Actions used with this hook return results instead of redirecting,
        // so a throw here is a network or runtime failure.
        setFormError({ message: "Network error. Check your connection and try again." });
      }
    });
  });

  return { onSubmit, pending, formError, setFormError };
}
