"use client";

import { useRouter } from "next/navigation";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { FormAlert } from "@/components/shared/form-alert";
import { FormField, describedBy } from "@/components/shared/form-field";
import { PasswordInput } from "@/components/shared/password-input";
import { useServerForm } from "@/hooks/use-server-form";
import { registerSchema } from "@/lib/validations/auth";
import { registerAction } from "@/features/auth/actions";

export function RegisterForm() {
  const router = useRouter();
  const form = useForm({
    resolver: zodResolver(registerSchema),
    defaultValues: { name: "", email: "", password: "", confirmPassword: "", acceptTerms: false as unknown as true },
  });
  const { errors } = form.formState;

  const { onSubmit, pending, formError } = useServerForm(form, registerAction, {
    onSuccess: () => router.push("/check-email"),
  });

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-4">
      {formError ? <FormAlert>{formError.message}</FormAlert> : null}

      <FormField id="name" label="Full name" error={errors.name?.message}>
        <Input
          id="name"
          autoComplete="name"
          placeholder="Harpreet Singh"
          className="h-10"
          aria-invalid={!!errors.name}
          aria-describedby={describedBy("name", errors.name?.message)}
          {...form.register("name")}
        />
      </FormField>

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

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id="password"
          label="Password"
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
      </div>

      <div className="grid gap-1.5">
        <div className="flex items-start gap-2.5">
          <Controller
            control={form.control}
            name="acceptTerms"
            render={({ field }) => (
              <Checkbox
                id="acceptTerms"
                className="mt-0.5"
                checked={field.value === true}
                onCheckedChange={(v) => field.onChange(v === true)}
                onBlur={field.onBlur}
                aria-invalid={!!errors.acceptTerms}
                aria-describedby={describedBy("acceptTerms", errors.acceptTerms?.message)}
              />
            )}
          />
          <label htmlFor="acceptTerms" className="text-sm leading-snug text-muted-foreground">
            I am authorised to manage client data for my agency and will handle it in line with applicable
            data-protection law.
          </label>
        </div>
        {errors.acceptTerms ? (
          <p id="acceptTerms-error" role="alert" className="text-xs font-medium text-destructive">
            {errors.acceptTerms.message}
          </p>
        ) : null}
      </div>

      <Button type="submit" size="lg" className="mt-1 h-10 w-full" disabled={pending}>
        {pending ? <Loader2 className="animate-spin" /> : null}
        {pending ? "Creating account…" : "Create account"}
      </Button>
    </form>
  );
}
