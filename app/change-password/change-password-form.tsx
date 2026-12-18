"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import { toast } from "sonner";
import { Loader2, KeyRound } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { apiSend } from "@/hooks/use-api";

export function ChangePasswordForm({ forced }: { forced?: boolean }) {
  const router = useRouter();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (next !== confirm) {
      toast.error("New passwords do not match");
      return;
    }
    setLoading(true);
    try {
      await apiSend("/api/auth/change-password", "POST", {
        currentPassword: current,
        newPassword: next,
      });
      toast.success("Password updated. Please sign in again.");
      // Forces a fresh JWT without the mustChangePassword flag.
      setTimeout(() => signOut({ callbackUrl: "/login" }), 800);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to update password");
      setLoading(false);
    }
  }

  return (
    <Card className="w-full max-w-sm">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="size-4 text-primary" /> Change password
        </CardTitle>
        <CardDescription>
          {forced
            ? "For security you must set a new password before continuing."
            : "Choose a new password (minimum 8 characters)."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={onSubmit} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="current">Current password</Label>
            <Input id="current" type="password" required autoComplete="current-password"
              value={current} onChange={(e) => setCurrent(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="new">New password</Label>
            <Input id="new" type="password" required minLength={8} autoComplete="new-password"
              value={next} onChange={(e) => setNext(e.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="confirm">Confirm new password</Label>
            <Input id="confirm" type="password" required minLength={8} autoComplete="new-password"
              value={confirm} onChange={(e) => setConfirm(e.target.value)} />
          </div>
          <div className="flex gap-2 pt-1">
            <Button type="submit" disabled={loading} className="press-scale flex-1">
              {loading ? <Loader2 className="size-4 animate-spin" /> : null} Update password
            </Button>
            {!forced ? (
              <Button type="button" variant="outline" onClick={() => router.back()}>
                Cancel
              </Button>
            ) : null}
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
