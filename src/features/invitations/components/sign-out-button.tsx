"use client";

import { useTransition } from "react";
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { logoutAction } from "@/features/auth/actions";

export function SignOutButton() {
  const [pending, start] = useTransition();
  return (
    <Button variant="outline" size="lg" className="h-10 w-full" disabled={pending} onClick={() => start(() => logoutAction())}>
      <LogOut /> {pending ? "Signing out…" : "Sign out"}
    </Button>
  );
}
