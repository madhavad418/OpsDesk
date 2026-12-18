"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { signIn } from "next-auth/react";
import Script from "next/script";
import { motion } from "motion/react";
import { Loader2, Lock, Mail } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { BorderBeam } from "@/components/ui/border-beam";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";

declare global {
  interface Window {
    grecaptcha?: {
      render: (container: string | HTMLElement, opts: Record<string, unknown>) => number;
      reset: (widgetId?: number) => void;
    };
    onRecaptchaLoad?: () => void;
  }
}

const SITE_KEY = process.env.NEXT_PUBLIC_RECAPTCHA_SITE_KEY;

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [recaptchaToken, setRecaptchaToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const widgetId = useRef<number | null>(null);
  const widgetHost = useRef<HTMLDivElement>(null);

  function renderWidget() {
    if (!SITE_KEY || !window.grecaptcha || !widgetHost.current || widgetId.current !== null) return;
    widgetId.current = window.grecaptcha.render(widgetHost.current, {
      sitekey: SITE_KEY,
      callback: (token: string) => setRecaptchaToken(token),
      "expired-callback": () => setRecaptchaToken(""),
    });
  }

  // With ?render=explicit, the api.js <script> tag's own load event fires
  // before Google's internal client is actually ready — grecaptcha.render
  // doesn't exist yet at that point. Readiness is signaled via the
  // ?onload=name query-param callback instead, so register that global
  // BEFORE the script tag is injected (effect runs on mount, ahead of the
  // async script's own onload).
  useEffect(() => {
    if (!SITE_KEY) return;
    window.onRecaptchaLoad = renderWidget;
    // grecaptcha.js may already be cached/loaded from a prior mount (e.g.
    // client-side nav back to /login) — in that case onload never re-fires.
    if (window.grecaptcha?.render) renderWidget();
    return () => { delete window.onRecaptchaLoad; };
  }, []);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (SITE_KEY && !recaptchaToken) {
      setError("Please complete the reCAPTCHA check.");
      return;
    }
    setLoading(true);
    const res = await signIn("credentials", { email, password, recaptchaToken, redirect: false });
    setLoading(false);
    if (res?.error) {
      setError("Invalid email or password. Please try again.");
      setRecaptchaToken("");
      if (widgetId.current !== null) window.grecaptcha?.reset(widgetId.current);
      return;
    }
    router.push(params.get("next") ?? "/");
    router.refresh();
  }

  return (
    <>
      {SITE_KEY ? (
        <Script
          src="https://www.google.com/recaptcha/api.js?onload=onRecaptchaLoad&render=explicit"
          strategy="afterInteractive"
        />
      ) : null}
      <Card className="relative overflow-hidden py-0 shadow-lg shadow-primary/5">
        <BorderBeam size={140} duration={9} colorFrom="#03548b" colorTo="#7fc0ec" />
        <CardContent className="p-6">
          <form onSubmit={onSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="email">Email or username</Label>
              <div className="relative">
                <Mail className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="email"
                  type="text"
                  autoComplete="username"
                  required
                  placeholder="you@jsanconsulting.com"
                  className="pl-9"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="password">Password</Label>
              <div className="relative">
                <Lock className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  placeholder="••••••••"
                  className="pl-9"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </div>
            </div>
            {SITE_KEY ? <div ref={widgetHost} /> : null}
            {error ? (
              <motion.p
                initial={{ opacity: 0, x: -8 }}
                animate={{ opacity: 1, x: [0, -6, 6, -3, 3, 0] }}
                transition={{ duration: 0.4 }}
                className="rounded-md bg-destructive/10 px-3 py-2 text-xs font-medium text-destructive"
                role="alert"
              >
                {error}
              </motion.p>
            ) : null}
            <Button type="submit" disabled={loading} className="press-scale w-full font-semibold">
              {loading ? <Loader2 className="size-4 animate-spin" /> : null}
              {loading ? "Signing in…" : "Sign in"}
            </Button>
            <p className="text-center text-[11px] leading-relaxed text-muted-foreground">
              Forgot your password? Contact your JSAN administrator to reset it.
            </p>
          </form>
        </CardContent>
      </Card>
    </>
  );
}
