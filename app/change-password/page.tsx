import type { Metadata } from "next";
import Image from "next/image";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { ChangePasswordForm } from "./change-password-form";

export const metadata: Metadata = { title: "Change password" };

export default async function ChangePasswordPage() {
  const session = await auth();
  if (!session?.user) redirect("/login");

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-background px-4">
      <div className="rounded-xl bg-white px-4 py-2.5 shadow-sm ring-1 ring-border">
        <Image src="/logo.png" alt="JSAN Consulting" width={172} height={56} className="h-8 w-auto" />
      </div>
      <ChangePasswordForm forced={session.user.mustChangePassword} />
    </div>
  );
}
