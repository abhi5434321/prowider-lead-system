import { NextRequest, NextResponse } from "next/server";
import { processPaymentWebhook } from "@/lib/webhook";

export const dynamic = "force-dynamic";

/**
 * Payment gateway webhook callback endpoint.
 * Authenticated strictly by HMAC-SHA256 signature in `x-webhook-signature`.
 */
export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  const signature =
    req.headers.get("x-webhook-signature") ??
    req.headers.get("x-signature") ??
    null;

  const result = await processPaymentWebhook(rawBody, signature);
  return NextResponse.json(result.body, { status: result.status });
}
