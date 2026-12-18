/** Verifies a Google reCAPTCHA v2 token server-side via the siteverify API.
 *  RECAPTCHA_BYPASS_SECRET is a server-only escape hatch for automated
 *  regression tests (smoke.ts, deploy verification) — headless browsers
 *  can't legitimately solve the widget. It is never sent to the client and
 *  must never be reused as a real user credential.
 *  ponytail: no @types/grecaptcha or SDK — one fetch call is the whole API surface. */
export async function verifyRecaptcha(token: string, remoteIp?: string): Promise<boolean> {
  // Local dev only: RECAPTCHA_DISABLED=1 skips the check (the login form shows
  // no widget when NEXT_PUBLIC_RECAPTCHA_SITE_KEY is unset, so no token comes
  // in). Ignored in production builds so it can never switch the gate off live.
  if (process.env.RECAPTCHA_DISABLED === "1" && process.env.NODE_ENV !== "production") return true;

  if (!token) return false;

  const bypass = process.env.RECAPTCHA_BYPASS_SECRET;
  if (bypass && token === bypass) return true;

  const secret = process.env.RECAPTCHA_SECRET_KEY;
  if (!secret) {
    console.error("[recaptcha] RECAPTCHA_SECRET_KEY is not configured — denying login");
    return false;
  }

  try {
    const params = new URLSearchParams({ secret, response: token });
    if (remoteIp) params.set("remoteip", remoteIp);
    const res = await fetch("https://www.google.com/recaptcha/api/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: params,
    });
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch (err) {
    console.error("[recaptcha] verification request failed:", err);
    return false;
  }
}
