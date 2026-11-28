import { createHmac, timingSafeEqual } from "node:crypto";
import type { Operator, Role } from "@nakul/operations";

/** Jeton signé HMAC-SHA256 : `base64url(payload).base64url(signature)`. Court (expiration obligatoire). */
const ROLES: readonly Role[] = ["SUPPORT", "FINANCE", "ADMIN"];
const b64 = (b: Buffer | string) => Buffer.from(b).toString("base64url");

export function signToken(operator: Operator, secret: string, expiresAtMs: number): string {
  const payload = b64(JSON.stringify({ sub: operator.id, role: operator.role, exp: expiresAtMs }));
  const sig = createHmac("sha256", secret).update(payload).digest();
  return `${payload}.${b64(sig)}`;
}

export function verifyToken(token: string | undefined, secret: string, nowMs: number): Operator | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts as [string, string];
  const expected = createHmac("sha256", secret).update(payload).digest();
  const given = Buffer.from(sig, "base64url");
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const p = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { sub?: unknown; role?: unknown; exp?: unknown };
    if (typeof p.sub !== "string" || p.sub === "" || typeof p.exp !== "number" || p.exp <= nowMs) return null;
    if (!ROLES.includes(p.role as Role)) return null;
    return { id: p.sub, role: p.role as Role };
  } catch {
    return null;
  }
}
