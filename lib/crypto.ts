import crypto from "node:crypto";

/** Symmetric encryption for secrets that must be USED, not just verified —
 *  an SMTP password has to be handed to the mail server in the clear, so
 *  hashing (as with user passwords) isn't an option.
 *
 *  Key comes from APP_ENCRYPTION_KEY. NEXTAUTH_SECRET / AUTH_SECRET are the fallback so an
 *  existing deployment keeps working without a new env var; either is run
 *  through SHA-256 to get exactly 32 bytes regardless of the input length.
 *
 *  Format: v1:<iv-b64>:<tag-b64>:<ciphertext-b64>. The version prefix means a
 *  future key rotation can recognise and migrate old values instead of
 *  silently failing to decrypt them. */

const VERSION = "v1";

export class CryptoError extends Error {}

function key(): Buffer {
  // AUTH_SECRET is what Auth.js v5 (this app) actually sets; NEXTAUTH_SECRET is the v4 name.
  const secret = process.env.APP_ENCRYPTION_KEY || process.env.NEXTAUTH_SECRET || process.env.AUTH_SECRET;
  if (!secret) {
    throw new CryptoError(
      "No APP_ENCRYPTION_KEY (or AUTH_SECRET) set — cannot store secrets securely."
    );
  }
  return crypto.createHash("sha256").update(secret).digest();
}

export function encryptSecret(plain: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key(), iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return [VERSION, iv.toString("base64"), cipher.getAuthTag().toString("base64"), enc.toString("base64")].join(":");
}

export function decryptSecret(stored: string): string {
  const [version, ivB64, tagB64, dataB64] = stored.split(":");
  if (version !== VERSION || !ivB64 || !tagB64 || !dataB64) {
    throw new CryptoError("Stored secret is not in a format this build understands");
  }
  const decipher = crypto.createDecipheriv("aes-256-gcm", key(), Buffer.from(ivB64, "base64"));
  decipher.setAuthTag(Buffer.from(tagB64, "base64"));
  // Throws on a wrong key or tampered ciphertext rather than returning junk.
  return Buffer.concat([decipher.update(Buffer.from(dataB64, "base64")), decipher.final()]).toString("utf8");
}
