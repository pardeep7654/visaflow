"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { FormAlert } from "@/components/shared/form-alert";
import { FormField, describedBy } from "@/components/shared/form-field";
import { PasswordInput } from "@/components/shared/password-input";
import { useServerForm } from "@/hooks/use-server-form";
import { loginSchema } from "@/lib/validations/auth";
import { loginAction, resendVerificationAction } from "@/features/auth/actions";

export function LoginForm({ callbackUrl }: { callbackUrl?: string }) {
  const router = useRouter();
  const form = useForm({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: "", password: "", callbackUrl },
  });
  const { errors } = form.formState;

  const { onSubmit, pending, formError } = useServerForm(form, loginAction, {
    onSuccess: ({ redirectTo }) => {
      router.replace(redirectTo);
      router.refresh();
    },
  });

  const [resending, startResend] = useTransition();
  const [resent, setResent] = useState(false);
  const resend = () =>
    startResend(async () => {
      const result = await resendVerificationAction({ email: form.getValues("email") });
      if (result.ok) {
        setResent(true);
        toast.success("If your account needs verification, a new link is on its way.");
      } else {
        toast.error(result.error);
      }
    });

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4">
      {formError ? (
        <FormAlert>
          <p>{formError.message}</p>
          {formError.code === "email_not_verified" && !resent ? (
            <button
              type="button"
              onClick={resend}
              disabled={resending}
              className="mt-1 font-semibold underline underline-offset-2 disabled:opacity-60"
            >
              {resending ? "Sending…" : "Resend verification email"}
            </button>
          ) : null}
        </FormAlert>
      ) : null}

      <FormField id="email" label="Work email" error={errors.email?.message}>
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

      <FormField
        id="password"
        label="Password"
        error={errors.password?.message}
        labelAside={
          <Link href="/forgot-password" className="text-xs font-medium text-primary hover:underline">
            Forgot password?
          </Link>
        }
      >
        <PasswordInput
          id="password"
          autoComplete="current-password"
          className="h-10"
          aria-invalid={!!errors.password}
          aria-describedby={describedBy("password", errors.password?.message)}
          {...form.register("password")}
        />
      </FormField>

      <Button type="submit" size="lg" className="mt-1 h-10 w-full" disabled={pending}>
        {pending ? <Loader2 className="animate-spin" /> : null}
        {pending ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}
