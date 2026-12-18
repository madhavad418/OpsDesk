"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, LogOut, KeyRound, LogIn } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

async function post(url: string, body?: unknown) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong. Try again.");
  return data;
}

const pinInput = {
  inputMode: "numeric" as const,
  pattern: "[0-9]*",
  className: "h-12 text-center text-xl tracking-[0.5em]",
};

export function LoginForm() {
  const router = useRouter();
  const [ldap, setLdap] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const r = await post("/api/checkin/login", { ldap, pin });
      router.replace(r.mustReset ? "/checkin/reset" : "/checkin/home");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setPin("");
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="ldap">LDAP</Label>
        <Input id="ldap" name="driver-ldap" autoComplete="off" autoCapitalize="none" spellCheck={false} required
          className="h-12 text-base" value={ldap} onChange={(e) => setLdap(e.target.value)} placeholder="e.g. jgarcia" />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="pin">PIN</Label>
        <Input id="pin" name="driver-pin" type="password" autoComplete="one-time-code" required maxLength={8} {...pinInput}
          value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
      </div>
      {error ? <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-400">{error}</p> : null}
      <Button type="submit" disabled={busy || !ldap || pin.length < 4} className="h-12 w-full text-base">
        {busy ? <Loader2 className="size-5 animate-spin" /> : <LogIn className="size-5" />} Sign in
      </Button>
    </form>
  );
}

export function PinForm({ first }: { first: boolean }) {
  const router = useRouter();
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pin !== confirm) return setError("The two PINs don't match.");
    setBusy(true);
    setError("");
    try {
      await post("/api/checkin/pin", { pin, confirm });
      router.replace("/checkin/home");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="new-pin">New 6-digit PIN</Label>
        <Input id="new-pin" type="password" autoComplete="new-password" required maxLength={6} {...pinInput}
          value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))} />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="confirm-pin">Type it again</Label>
        <Input id="confirm-pin" type="password" autoComplete="new-password" required maxLength={6} {...pinInput}
          value={confirm} onChange={(e) => setConfirm(e.target.value.replace(/\D/g, ""))} />
      </div>
      <ul className="space-y-0.5 text-xs text-muted-foreground">
        <li>• Exactly 6 digits</li>
        <li>• Not one digit repeated, and not a sequence like 123456</li>
        {first ? <li>• Different from the starting PIN</li> : null}
      </ul>
      {error ? <p role="alert" className="rounded-lg bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-400">{error}</p> : null}
      <Button type="submit" disabled={busy || pin.length !== 6 || confirm.length !== 6} className="h-12 w-full text-base">
        {busy ? <Loader2 className="size-5 animate-spin" /> : <KeyRound className="size-5" />} Save PIN and continue
      </Button>
    </form>
  );
}

export function SignOutButton() {
  const router = useRouter();
  return (
    <Button variant="ghost" size="sm" onClick={async () => {
      await post("/api/checkin/logout").catch(() => {});
      router.replace("/checkin");
      router.refresh();
    }}>
      <LogOut className="size-4" /> Sign out
    </Button>
  );
}
