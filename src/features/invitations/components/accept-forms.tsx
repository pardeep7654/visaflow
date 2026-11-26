"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormAlert } from "@/components/shared/form-alert";
import { FormField, describedBy } from "@/components/shared/form-field";
import { PasswordInput } from "@/components/shared/password-input";
import { useServerForm } from "@/hooks/use-server-form";
import { acceptWithNewAccountSchema } from "@/lib/validations/team";
import { acceptInvitationAction, acceptWithNewAccountAction } from "@/features/invitations/actions";

export function AcceptInvitationButton({ token }: { token: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="grid gap-3">
      {error ? <FormAlert>{error}</FormAlert> : null}
      <Button
        size="lg"
        className="h-10 w-full"
        disabled={pending}
        onClick={() =>
          start(async () => {
            setError(null);
            try {
              const result = await acceptInvitationAction(token);
              if (result.ok) {
                router.replace(result.data.redirectTo);
              } else setError(result.error);
            } catch {
              setError("Network error. Check your connection and try again.");
            }
          })
        }
      >
        {pending ? <Loader2 className="animate-spin" /> : null}
        {pending ? "Joining…" : "Accept invitation"}
      </Button>
    </div>
  );
}

export function AcceptWithNewAccountForm({ token, email }: { token: string; email: string }) {
  const router = useRouter();
  const form = useForm({
    resolver: zodResolver(acceptWithNewAccountSchema),
    defaultValues: { token, name: "", password: "", confirmPassword: "" },
  });
  const { errors } = form.formState;
  const { onSubmit, pending, formError } = useServerForm(form, acceptWithNewAccountAction, {
    onSuccess: ({ redirectTo }) => {
      router.replace(redirectTo);
    },
  });

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4">
      {formError ? <FormAlert>{formError.message}</FormAlert> : null}
      <FormField id="invite-account-email" label="Email">
        <Input id="invite-account-email" value={email} readOnly disabled className="h-10" />
      </FormField>
      <FormField id="name" label="Full name" error={errors.name?.message}>
        <Input
          id="name"
          autoComplete="name"
          className="h-10"
          aria-invalid={!!errors.name}
          aria-describedby={describedBy("name", errors.name?.message)}
          {...form.register("name")}
        />
      </FormField>
      <FormField id="password" label="Password" error={errors.password?.message} hint="10+ characters, with a letter and a number">
        <PasswordInput
          id="password"
          autoComplete="new-password"
          className="h-10"
          aria-invalid={!!errors.password}
          aria-describedby={describedBy("password", errors.password?.message, true)}
          {...form.register("password")}
        />
      </FormField>
      <FormField id="confirmPassword" label="Confirm password" error={errors.confirmPassword?.message}>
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
        {pending ? "Creating account…" : "Create account & join"}
      </Button>
    </form>
  );
}
