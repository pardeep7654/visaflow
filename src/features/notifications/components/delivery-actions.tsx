"use client";

import { RotateCcw, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAction } from "@/hooks/use-action";
import { cancelDeliveryAction, retryDeliveryAction } from "@/features/notifications/actions";
import type { DeliveryStatus } from "@/generated/prisma/enums";

export function DeliveryActions({ agencySlug, id, status }: { agencySlug: string; id: string; status: DeliveryStatus }) {
  const { run, pending } = useAction();
  return (
    <div className="flex gap-1">
      {status === "FAILED" || status === "SKIPPED" ? (
        <Button size="xs" variant="outline" disabled={pending} onClick={() => run(() => retryDeliveryAction(agencySlug, id), "Queued for retry")}>
          <RotateCcw /> Retry
        </Button>
      ) : null}
      {status === "QUEUED" ? (
        <Button size="xs" variant="ghost" disabled={pending} onClick={() => run(() => cancelDeliveryAction(agencySlug, id), "Cancelled")}>
          <X /> Cancel
        </Button>
      ) : null}
    </div>
  );
}
