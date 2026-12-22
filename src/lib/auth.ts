import crypto from "node:crypto";
import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import {
  getSessionSecret,
  getTestToolsPasscode,
  SESSION_COOKIE_NAME,
} from "./config";

const SESSION_TTL_MS = 1000 * 60 * 60 * 12; // 12 hours

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyPasscode(candidate: string): boolean {
  try {
    const expected = getTestToolsPasscode();
    return safeEqual(candidate, expected);
  } catch {
    return false;
  }
}

export function createSessionToken(): string {
  const secret = getSessionSecret();
  const payload = Buffer.from(
    JSON.stringify({ role: "test-admin", exp: Date.now() + SESSION_TTL_MS }),
    "utf8"
  ).toString("base64url");
  const sig = crypto
    .createHmac("sha256", secret)
    .update(payload)
    .digest("base64url");
  return `${payload}.${sig}`;
}

export function verifySessionToken(token: string | undefined): boolean {
  if (!token) return false;
  const parts = token.split(".");
  if (parts.length !== 2) return false;
  const [payload, sig] = parts;
  if (!payload || !sig) return false;

  try {
    const secret = getSessionSecret();
    const expectedSig = crypto
      .createHmac("sha256", secret)
      .update(payload)
      .digest("base64url");
    if (!safeEqual(sig, expectedSig)) return false;

    const decoded = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8")
    ) as { role?: string; exp?: number };
    return (
      decoded.role === "test-admin" &&
      typeof decoded.exp === "number" &&
      decoded.exp > Date.now()
    );
  } catch {
    return false;
  }
}

export function isTestToolsAuthorized(req: NextRequest): boolean {
  // Accept signed HttpOnly cookie
  const cookieToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (verifySessionToken(cookieToken)) return true;

  // Or server-to-server Authorization: Bearer <passcode>
  const authHeader = req.headers.get("authorization");
  if (authHeader?.startsWith("Bearer ")) {
    const token = authHeader.slice(7).trim();
    if (token && verifyPasscode(token)) return true;
  }

  return false;
}

export async function isServerComponentAuthorized(): Promise<boolean> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  return verifySessionToken(token);
}
