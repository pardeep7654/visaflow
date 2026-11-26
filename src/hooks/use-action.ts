"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/action-result";

/**
 * Runs a one-shot Server Action (button/menu), toasts the outcome and
 * refreshes server data. Returns whether it succeeded.
 */
export function useAction() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function run<T>(action: () => Promise<ActionResult<T>>, success: string, onSuccess?: (data: T) => void) {
    return new Promise<boolean>((resolve) => {
      startTransition(async () => {
        try {
          const result = await action();
          if (result.ok) {
            toast.success(result.message ?? success);
            onSuccess?.(result.data);
            router.refresh();
            resolve(true);
          } else {
            toast.error(result.error);
            resolve(false);
          }
        } catch {
          toast.error("Network error. Check your connection and try again.");
          resolve(false);
        }
      });
    });
  }

  return { run, pending };
}
