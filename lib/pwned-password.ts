import crypto from "crypto";

/** k-anonymity range search against HaveIBeenPwned's Pwned Passwords API —
 *  only the first 5 hex chars of the password's SHA-1 hash ever leave the
 *  server, so the password itself (and its full hash) is never transmitted.
 *  No API key needed; this is HIBP's free, keyless password-range endpoint
 *  (distinct from the paid breached-account API). Fails open (allows the
 *  password) if the API is unreachable — password-setting shouldn't hard-
 *  depend on a third-party service's uptime. */
export async function checkPwnedPassword(password: string): Promise<{ pwned: boolean; count: number }> {
  try {
    const hash = crypto.createHash("sha1").update(password, "utf8").digest("hex").toUpperCase();
    const prefix = hash.slice(0, 5);
    const suffix = hash.slice(5);
    const res = await fetch(`https://api.pwnedpasswords.com/range/${prefix}`, {
      headers: { "Add-Padding": "true" },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`HIBP range lookup failed: ${res.status}`);
    const body = await res.text();
    for (const line of body.split("\n")) {
      const [lineSuffix, count] = line.trim().split(":");
      if (lineSuffix === suffix) return { pwned: true, count: Number(count) || 0 };
    }
    return { pwned: false, count: 0 };
  } catch (err) {
    console.error("[pwned-password] check failed, allowing password:", err);
    return { pwned: false, count: 0 };
  }
}
