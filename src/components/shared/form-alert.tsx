import { CircleAlert, CircleCheck, Info } from "lucide-react";
import { cn } from "@/lib/utils";

const styles = {
  error: "border-destructive/30 bg-destructive/8 text-destructive",
  success: "border-success/30 bg-success/10 text-success",
  info: "border-primary/25 bg-primary/6 text-foreground",
} as const;

const icons = { error: CircleAlert, success: CircleCheck, info: Info } as const;

export function FormAlert({
  tone = "error",
  children,
  className,
}: {
  tone?: keyof typeof styles;
  children: React.ReactNode;
  className?: string;
}) {
  const Icon = icons[tone];
  return (
    <div
      role={tone === "error" ? "alert" : "status"}
      className={cn("flex items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm", styles[tone], className)}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 leading-snug">{children}</div>
    </div>
  );
}
