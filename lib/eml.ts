/** RFC 2047 encoded-words (=?utf-8?B?...?= / =?iso-8859-1?Q?...?=) → plain text. */
function decodeWords(s: string): string {
  return s
    .replace(/(\?=)\s+(=\?)/g, "$1$2")
    .replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (_m, charset: string, enc: string, text: string) => {
      const bytes = enc.toLowerCase() === "b"
        ? Buffer.from(text, "base64")
        : Buffer.from(
            text.replace(/_/g, " ").replace(/=([0-9a-fA-F]{2})/g, (_x, h: string) => String.fromCharCode(parseInt(h, 16))),
            "latin1"
          );
      try { return new TextDecoder(charset).decode(bytes); } catch { return bytes.toString("utf8"); }
    });
}

/** Subject / From / To / Date from an .eml header block — enough to file and list it, no body parsing. */
export function parseEmlHeaders(buf: Buffer): { subject?: string; from?: string; to?: string; date?: string } {
  const head = buf.subarray(0, 65536).toString("utf8").split(/\r?\n\r?\n/, 1)[0].replace(/\r?\n[ \t]+/g, " ");
  const h: Record<string, string> = {};
  for (const line of head.split(/\r?\n/)) {
    const i = line.indexOf(":");
    if (i > 0) h[line.slice(0, i).trim().toLowerCase()] ??= decodeWords(line.slice(i + 1).trim());
  }
  return { subject: h.subject, from: h.from, to: h.to, date: h.date };
}
