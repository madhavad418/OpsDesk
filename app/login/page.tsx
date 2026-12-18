import type { Metadata } from "next";
import Image from "next/image";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { FlickeringGrid } from "@/components/ui/flickering-grid";
import { AnimatedShinyText } from "@/components/ui/animated-shiny-text";
import { BlurFade } from "@/components/ui/blur-fade";
import { ShieldCheck, Users, CalendarCheck, FileCheck2 } from "lucide-react";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

const FEATURES = [
  { icon: Users, text: "Roster & shift operations" },
  { icon: CalendarCheck, text: "Attendance & leave management" },
  { icon: ShieldCheck, text: "Drug test, MVR & BGV compliance" },
  { icon: FileCheck2, text: "Private documents & HR verification" },
];

export default async function LoginPage() {
  const session = await auth();
  if (session?.user) redirect("/");

  return (
    <div className="flex min-h-dvh w-full">
      {/* Brand panel */}
      <div className="relative hidden w-1/2 flex-col justify-between overflow-hidden bg-[#062b45] p-10 lg:flex">
        <FlickeringGrid
          className="absolute inset-0 z-0 [mask-image:radial-gradient(600px_circle_at_center,white,transparent)]"
          squareSize={4}
          gridGap={6}
          color="#3e97d6"
          maxOpacity={0.28}
          flickerChance={0.08}
        />
        <div className="relative z-10">
          <div className="inline-flex rounded-xl bg-white px-4 py-2.5">
            <Image src="/logo.png" alt="JSAN Consulting" width={172} height={56} className="h-9 w-auto" priority />
          </div>
        </div>
        <div className="relative z-10 space-y-6">
          <BlurFade delay={0.1}>
            <h1 className="max-w-md text-3xl font-bold leading-tight text-white xl:text-4xl">
              One hub for every JSAN field operation.
            </h1>
          </BlurFade>
          <BlurFade delay={0.2}>
            <ul className="space-y-3">
              {FEATURES.map((f) => (
                <li key={f.text} className="flex items-center gap-3 text-sm text-white/80">
                  <span className="flex size-8 items-center justify-center rounded-lg bg-white/10 ring-1 ring-white/15">
                    <f.icon className="size-4 text-[#7fc0ec]" />
                  </span>
                  {f.text}
                </li>
              ))}
            </ul>
          </BlurFade>
        </div>
        <div className="relative z-10 text-xs text-white/40">
          © {new Date().getFullYear()} JSAN Consulting · Secure role-based access · Full audit trail
        </div>
      </div>

      {/* Form panel */}
      <div className="relative flex w-full flex-col items-center justify-center bg-background px-4 py-10 lg:w-1/2">
        <div className="mb-8 flex flex-col items-center gap-3 lg:hidden">
          <div className="rounded-xl bg-white px-4 py-2.5 shadow-sm ring-1 ring-border">
            <Image src="/logo.png" alt="JSAN Consulting" width={172} height={56} className="h-8 w-auto" priority />
          </div>
        </div>
        <div className="w-full max-w-sm">
          <AnimatedShinyText className="mb-1 inline-block text-xs font-semibold uppercase tracking-widest">
            JSAN OpsDesk
          </AnimatedShinyText>
          <h2 className="text-2xl font-bold tracking-tight">Welcome back</h2>
          <p className="mb-6 mt-1 text-sm text-muted-foreground">
            Sign in with your JSAN account to continue.
          </p>
          <LoginForm />
          <p className="mt-6 text-center text-xs text-muted-foreground">
            No account yet? Access is provisioned by your administrator.
          </p>
        </div>
      </div>
    </div>
  );
}
