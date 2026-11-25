"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormAlert } from "@/components/shared/form-alert";
import { FormField, describedBy } from "@/components/shared/form-field";
import { PasswordInput } from "@/components/shared/password-input";
import { useServerForm } from "@/hooks/use-server-form";
import { resetPasswordSchema } from "@/lib/validations/auth";
import { resetPasswordAction } from "@/features/auth/actions";

export function ResetPasswordForm({ token }: { token: string }) {
  const router = useRouter();
  const form = useForm({
    resolver: zodResolver(resetPasswordSchema),
    defaultValues: { token, password: "", confirmPassword: "" },
  });
  const { errors } = form.formState;
  const { onSubmit, pending, formError } = useServerForm(form, resetPasswordAction, {
    onSuccess: () => router.replace("/login?reset=1"),
  });

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4">
      {formError ? (
        <FormAlert>
          {formError.message}{" "}
          {formError.code === "EXPIRED" || formError.code === "INVALID" ? (
            <Link href="/forgot-password" className="font-semibold underline underline-offset-2">
              Request a new link
            </Link>
          ) : null}
        </FormAlert>
      ) : null}
      <FormField
        id="password"
        label="New password"
        error={errors.password?.message}
        hint="10+ characters, with a letter and a number"
      >
        <PasswordInput
          id="password"
          autoComplete="new-password"
          className="h-10"
          aria-invalid={!!errors.password}
          aria-describedby={describedBy("password", errors.password?.message, true)}
          {...form.register("password")}
        />
      </FormField>
      <FormField id="confirmPassword" label="Confirm new password" error={errors.confirmPassword?.message}>
        <PasswordInput
          id="confirmPassword"
          autoComplete="new-password"
          className="h-10"
          aria-invalid={!!errors.confirmPassword}
          aria-describedby={describedBy("confirmPassword", errors.confirmPassword?.message)}
          {...form.register("confirmPassword")}
        />
      </FormField>
      <Button type="submit" size="lg" className="h-10 w-full" disabled={pending}>
        {pending ? <Loader2 className="animate-spin" /> : null}
        {pending ? "Updating…" : "Set new password"}
      </Button>
    </form>
  );
}
