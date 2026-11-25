"use client";

import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormAlert } from "@/components/shared/form-alert";
import { FormField, describedBy } from "@/components/shared/form-field";
import { useServerForm } from "@/hooks/use-server-form";
import type { ActionResult } from "@/lib/action-result";
import { forgotPasswordSchema } from "@/lib/validations/auth";
import { forgotPasswordAction, resendVerificationAction } from "@/features/auth/actions";

const VARIANTS = {
  "forgot-password": {
    action: forgotPasswordAction,
    submit: "Send reset link",
    pending: "Sending…",
    success: "If an account exists for that email, a password reset link is on its way. It expires in 1 hour.",
  },
  "resend-verification": {
    action: resendVerificationAction,
    submit: "Resend verification email",
    pending: "Sending…",
    success: "If that account still needs verification, a new link is on its way.",
  },
} satisfies Record<string, { action: (v: { email: string }) => Promise<ActionResult>; submit: string; pending: string; success: string }>;

/** Single-email forms whose response is deliberately generic (no account enumeration). */
export function EmailRequestForm({ variant }: { variant: keyof typeof VARIANTS }) {
  const config = VARIANTS[variant];
  const [done, setDone] = useState(false);
  const form = useForm({ resolver: zodResolver(forgotPasswordSchema), defaultValues: { email: "" } });
  const { errors } = form.formState;
  const { onSubmit, pending, formError } = useServerForm(form, config.action, {
    onSuccess: () => setDone(true),
  });

  if (done) return <FormAlert tone="success">{config.success}</FormAlert>;

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4">
      {formError ? <FormAlert>{formError.message}</FormAlert> : null}
      <FormField id="email" label="Email" error={errors.email?.message}>
        <Input
          id="email"
          type="email"
          autoComplete="email"
          inputMode="email"
          placeholder="you@agency.in"
          className="h-10"
          aria-invalid={!!errors.email}
          aria-describedby={describedBy("email", errors.email?.message)}
          {...form.register("email")}
        />
      </FormField>
      <Button type="submit" size="lg" className="h-10 w-full" disabled={pending}>
        {pending ? <Loader2 className="animate-spin" /> : null}
        {pending ? config.pending : config.submit}
      </Button>
    </form>
  );
}
