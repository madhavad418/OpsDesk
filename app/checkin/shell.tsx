import Image from "next/image";

/** Centered card used by the sign-in and PIN pages. */
export function CheckinCard({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-gradient-to-b from-[#e8f1f8] to-background px-4 py-10 dark:from-[#0d1b26]">
      <div className="w-full max-w-sm space-y-6">
        <div className="flex flex-col items-center gap-3 text-center">
          <div className="rounded-xl bg-white p-2 shadow-sm">
            <Image src="/logo.png" alt="JSAN Consulting" width={172} height={56} className="h-9 w-auto" priority />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight">{title}</h1>
            <p className="text-sm text-muted-foreground">{subtitle}</p>
          </div>
        </div>
        <div className="rounded-2xl border bg-card p-6 shadow-sm">{children}</div>
        <p className="text-center text-xs text-muted-foreground">Staff and managers sign in at <a className="inline-block py-1.5 underline" href="/login">the OpsDesk login</a>.</p>
      </div>
    </main>
  );
}
