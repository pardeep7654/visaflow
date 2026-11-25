"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { CircleCheck, CircleX, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { FormAlert } from "@/components/shared/form-alert";
import { FormField, describedBy } from "@/components/shared/form-field";
import { useServerForm } from "@/hooks/use-server-form";
import { INDIAN_STATES } from "@/lib/constants/regions";
import { agencySlugSchema, createAgencySchema, slugify } from "@/lib/validations/agency";
import { checkSlugAction, createAgencyAction } from "@/features/agencies/actions";

type SlugStatus = "idle" | "checking" | "available" | "taken";

export function OnboardingForm({ defaultEmail, urlPrefix }: { defaultEmail: string; urlPrefix: string }) {
  const router = useRouter();
  const form = useForm({
    resolver: zodResolver(createAgencySchema),
    defaultValues: {
      name: "",
      slug: "",
      email: defaultEmail,
      phone: "",
      city: "",
      state: undefined as unknown as "Punjab",
      gstin: "",
      website: "",
    },
  });
  const { errors } = form.formState;

  const { onSubmit, pending, formError } = useServerForm(form, createAgencyAction, {
    onSuccess: ({ slug }) => {
      router.replace(`/${slug}/dashboard?welcome=1`);
      router.refresh();
    },
  });

  // Slug is suggested from the name until the user edits it themselves.
  const [slugEdited, setSlugEdited] = useState(false);
  const [slugStatus, setSlugStatus] = useState<SlugStatus>("idle");
  const checkTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestCheck = useRef(0);

  useEffect(
    () => () => {
      if (checkTimer.current) clearTimeout(checkTimer.current);
    },
    [],
  );

  /** Debounced availability check; stale responses are ignored. Called from event handlers. */
  function scheduleSlugCheck(value: string) {
    if (checkTimer.current) clearTimeout(checkTimer.current);
    const parsed = agencySlugSchema.safeParse(value);
    if (!parsed.success) {
      setSlugStatus("idle");
      return;
    }
    setSlugStatus("checking");
    const id = ++latestCheck.current;
    checkTimer.current = setTimeout(async () => {
      try {
        const result = await checkSlugAction(parsed.data);
        if (id === latestCheck.current && result.ok) setSlugStatus(result.data.available ? "available" : "taken");
      } catch {
        if (id === latestCheck.current) setSlugStatus("idle");
      }
    }, 400);
  }

  const nameField = form.register("name");
  const slugField = form.register("slug");

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-5">
      {formError ? <FormAlert>{formError.message}</FormAlert> : null}

      <FormField id="name" label="Agency name" error={errors.name?.message}>
        <Input
          id="name"
          placeholder="Global Pathways Immigration"
          autoComplete="organization"
          className="h-10"
          aria-invalid={!!errors.name}
          aria-describedby={describedBy("name", errors.name?.message)}
          {...nameField}
          onChange={(e) => {
            void nameField.onChange(e);
            if (!slugEdited) {
              const suggestion = slugify(e.target.value);
              form.setValue("slug", suggestion, { shouldValidate: form.formState.isSubmitted });
              scheduleSlugCheck(suggestion);
            }
          }}
        />
      </FormField>

      <FormField
        id="slug"
        label="Workspace URL"
        error={errors.slug?.message ?? (slugStatus === "taken" ? "This URL is already taken" : undefined)}
        hint={
          slugStatus === "available" ? (
            <span className="inline-flex items-center gap-1 text-success">
              <CircleCheck className="size-3.5" /> Available
            </span>
          ) : (
            "Lowercase letters, numbers and hyphens."
          )
        }
      >
        <div className="flex h-10 items-stretch overflow-hidden rounded-lg border border-input focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50">
          <span className="flex items-center border-r bg-muted px-3 text-sm text-muted-foreground select-none">
            {urlPrefix}
          </span>
          <input
            id="slug"
            className="min-w-0 flex-1 bg-transparent px-3 text-sm outline-none"
            autoCapitalize="none"
            spellCheck={false}
            aria-invalid={!!errors.slug || slugStatus === "taken"}
            aria-describedby={describedBy("slug", errors.slug?.message, true)}
            {...slugField}
            onChange={(e) => {
              void slugField.onChange(e);
              setSlugEdited(true);
              scheduleSlugCheck(e.target.value.trim().toLowerCase());
            }}
          />
          <span className="flex w-9 items-center justify-center" aria-live="polite">
            {slugStatus === "checking" ? (
              <Loader2 className="size-4 animate-spin text-muted-foreground" aria-label="Checking availability" />
            ) : slugStatus === "taken" ? (
              <CircleX className="size-4 text-destructive" aria-label="Taken" />
            ) : slugStatus === "available" ? (
              <CircleCheck className="size-4 text-success" aria-label="Available" />
            ) : null}
          </span>
        </div>
      </FormField>

      <div className="grid gap-5 sm:grid-cols-2">
        <FormField id="email" label="Agency email" error={errors.email?.message}>
          <Input
            id="email"
            type="email"
            inputMode="email"
            className="h-10"
            aria-invalid={!!errors.email}
            aria-describedby={describedBy("email", errors.email?.message)}
            {...form.register("email")}
          />
        </FormField>
        <FormField id="phone" label="Phone" error={errors.phone?.message}>
          <Input
            id="phone"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            placeholder="+91 98140 00000"
            className="h-10"
            aria-invalid={!!errors.phone}
            aria-describedby={describedBy("phone", errors.phone?.message)}
            {...form.register("phone")}
          />
        </FormField>
        <FormField id="city" label="City" error={errors.city?.message}>
          <Input
            id="city"
            placeholder="Jalandhar"
            autoComplete="address-level2"
            className="h-10"
            aria-invalid={!!errors.city}
            aria-describedby={describedBy("city", errors.city?.message)}
            {...form.register("city")}
          />
        </FormField>
        <FormField id="state" label="State / UT" error={errors.state?.message}>
          <Controller
            control={form.control}
            name="state"
            render={({ field }) => (
              <Select value={field.value ?? ""} onValueChange={field.onChange}>
                <SelectTrigger
                  id="state"
                  className="h-10! w-full"
                  aria-invalid={!!errors.state}
                  aria-describedby={describedBy("state", errors.state?.message)}
                  onBlur={field.onBlur}
                >
                  <SelectValue placeholder="Select state" />
                </SelectTrigger>
                <SelectContent>
                  {INDIAN_STATES.map((s) => (
                    <SelectItem key={s} value={s}>
                      {s}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          />
        </FormField>
        <FormField id="gstin" label="GSTIN" optional error={errors.gstin?.message}>
          <Input
            id="gstin"
            placeholder="03ABCDE1234F1Z5"
            className="h-10 uppercase"
            aria-invalid={!!errors.gstin}
            aria-describedby={describedBy("gstin", errors.gstin?.message)}
            {...form.register("gstin")}
          />
        </FormField>
        <FormField id="website" label="Website" optional error={errors.website?.message}>
          <Input
            id="website"
            type="url"
            inputMode="url"
            placeholder="https://"
            className="h-10"
            aria-invalid={!!errors.website}
            aria-describedby={describedBy("website", errors.website?.message)}
            {...form.register("website")}
          />
        </FormField>
      </div>

      <Button type="submit" size="lg" className="h-10 w-full sm:w-auto sm:justify-self-end sm:px-6" disabled={pending}>
        {pending ? <Loader2 className="animate-spin" /> : null}
        {pending ? "Creating workspace…" : "Create agency workspace"}
      </Button>
    </form>
  );
}
