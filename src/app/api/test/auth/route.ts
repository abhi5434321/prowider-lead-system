import { NextRequest, NextResponse } from "next/server";
import {
  createSessionToken,
  isTestToolsAuthorized,
  verifyPasscode,
} from "@/lib/auth";
import { SESSION_COOKIE_NAME } from "@/lib/config";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  return NextResponse.json({
    ok: true,
    authorized: isTestToolsAuthorized(req),
  });
}

export async function POST(req: NextRequest) {
  let raw: { passcode?: string };
  try {
    raw = (await req.json()) as { passcode?: string };
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON body." },
      { status: 400 }
    );
  }

  const passcode = typeof raw.passcode === "string" ? raw.passcode : "";
  if (!passcode || !verifyPasscode(passcode)) {
    return NextResponse.json(
      { ok: false, error: "Invalid testing passcode." },
      { status: 401 }
    );
  }

  const token = createSessionToken();
  const res = NextResponse.json({ ok: true, authorized: true });
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 12,
  });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true, authorized: false });
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
  });
  return res;
}
