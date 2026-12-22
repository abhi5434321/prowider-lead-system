import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { isTestToolsAuthorized } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import {
  SUBSCRIPTION_AMOUNT_INR,
  SUBSCRIPTION_PLAN_NAME,
} from "@/lib/config";
import { simulateWebhookSchema } from "@/lib/validation";
import {
  computeWebhookSignature,
  processPaymentWebhook,
} from "@/lib/webhook";

export const dynamic = "force-dynamic";

/**
 * Server-side webhook simulator for /test-tools.
 * Signs payloads with WEBHOOK_SECRET on the server so the secret is NEVER exposed to the browser.
 */
export async function POST(req: NextRequest) {
  if (!isTestToolsAuthorized(req)) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized. Unlock Test Tools first." },
      { status: 401 }
    );
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  const parsed = simulateWebhookSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error: "Invalid webhook simulation request.",
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  const { mode, providerId, eventId: customEventId } = parsed.data;

  try {
    // Handle duplicate replay of the most recent valid processed event for this provider
    if (mode === "duplicate") {
      const targetEvent = customEventId
        ? await prisma.paymentEvent.findFirst({
            where: {
              eventId: customEventId,
              signatureValid: true,
              status: "PROCESSED",
            },
            orderBy: { processedAt: "desc" },
          })
        : await prisma.paymentEvent.findFirst({
            where: {
              providerId,
              signatureValid: true,
              status: "PROCESSED",
            },
            orderBy: { processedAt: "desc" },
          });

      if (!targetEvent) {
        return NextResponse.json(
          {
            ok: false,
            error: `No previous processed payment event found for Provider ${providerId}. Run "Simulate Successful Payment" first.`,
          },
          { status: 400 }
        );
      }

      const rawBody = JSON.stringify(targetEvent.payload);
      const signature = computeWebhookSignature(rawBody);
      const result = await processPaymentWebhook(rawBody, signature);

      return NextResponse.json({
        ok: true,
        mode,
        replayedEventId: targetEvent.eventId,
        webhookStatus: result.status,
        webhookResponse: result.body,
      });
    }

    // Create a real PENDING subscription record first (matches production gateway flow)
    const paymentOrderId = `ord_sim_${providerId}_${Date.now()}_${crypto
      .randomBytes(3)
      .toString("hex")}`;

    const subscription = await prisma.subscription.create({
      data: {
        providerId,
        planName: SUBSCRIPTION_PLAN_NAME,
        amountInr: SUBSCRIPTION_AMOUNT_INR,
        status: "PENDING",
        paymentOrderId,
      },
    });

    const eventId =
      customEventId ??
      `evt_${mode}_${providerId}_${Date.now()}_${crypto.randomBytes(3).toString("hex")}`;

    const payload = {
      eventId,
      eventType: mode === "failed" ? "payment.failed" : "payment.success",
      paymentOrderId: subscription.paymentOrderId,
      paymentId: `pay_${crypto.randomBytes(5).toString("hex")}`,
      providerId,
      amountInr: subscription.amountInr,
      ...(mode === "failed"
        ? { failureReason: "Insufficient funds (simulated gateway decline)." }
        : {}),
      timestamp: new Date().toISOString(),
    };

    const rawBody = JSON.stringify(payload);
    const signature =
      mode === "invalid_signature"
        ? "0".repeat(64) // Deliberately invalid HMAC-SHA256 hex signature
        : computeWebhookSignature(rawBody);

    const result = await processPaymentWebhook(rawBody, signature);

    return NextResponse.json({
      ok: true,
      mode,
      subscriptionId: subscription.id,
      paymentOrderId: subscription.paymentOrderId,
      eventId,
      webhookStatus: result.status,
      webhookResponse: result.body,
    });
  } catch (err) {
    console.error("POST /api/test/simulate-webhook failed:", err);
    return NextResponse.json(
      {
        ok: false,
        error:
          err instanceof Error ? err.message : "Webhook simulation failed.",
      },
      { status: 500 }
    );
  }
}
