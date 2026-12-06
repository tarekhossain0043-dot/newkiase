import "server-only";

import { createHmac, timingSafeEqual } from "node:crypto";

export function verifyTwilioWebhookSignature(request: Request, params: Record<string, string>): boolean {
  const token = process.env.TWILIO_AUTH_TOKEN;
  const signature = request.headers.get("x-twilio-signature");
  if (!token || !signature) return false;

  const url = request.url;
  const parameterString = Object.keys(params).sort().map((key) => key + params[key]).join("");
  const expected = createHmac("sha1", token).update(url + parameterString).digest("base64");
  const actualBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}

export function escapeXml(value: string): string {
  return value.replace(/[<>&"'']/g, (character) => {
    switch (character) {
      case "<": return "&lt;";
      case ">": return "&gt;";
      case "&": return "&amp;";
      case '"': return "&quot;";
      case "'": return "&apos;";
      default: return character;
    }
  });
}
