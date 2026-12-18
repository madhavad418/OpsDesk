import type { Metadata } from "next";
import Image from "next/image";
import { Hourglass } from "lucide-react";
import { SignOutButton } from "./signout-button";

export const metadata: Metadata = { title: "Access pending" };

export default function PendingPage() {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-background px-4 text-center">
      <div className="rounded-xl bg-white px-4 py-2.5 shadow-sm ring-1 ring-border">
        <Image src="/logo.png" alt="JSAN Consulting" width={172} height={56} className="h-8 w-auto" />
      </div>
      <div className="flex size-14 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-500/15">
        <Hourglass className="size-7 text-amber-600 dark:text-amber-400" />
      </div>
      <div className="max-w-md space-y-2">
        <h1 className="text-xl font-bold">Your access is being set up</h1>
        <p className="text-sm text-muted-foreground">
          Your account exists but has not been linked to a project or employee record yet.
          Please contact your JSAN administrator or project lead to complete your access.
        </p>
      </div>
      <SignOutButton />
    </div>
  );
}
