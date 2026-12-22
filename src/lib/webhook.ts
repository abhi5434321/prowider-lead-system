import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { getWebhookSecret, DEFAULT_MONTHLY_QUOTA } from "./config";
import { bumpDashboardVersion, emitDashboardUpdate } from "./events";
import { webhookPayloadSchema } from "./validation";

export function computeWebhookSignature(rawBody: string): string {
  return crypto
    .createHmac("sha256", getWebhookSecret())
    .update(rawBody, "utf8")
    .digest("hex");
}

export function verifyWebhookSignature(
  rawBody: string,
  signatureHeader: string | null
): boolean {
  if (!signatureHeader) return false;
  const cleaned = signatureHeader.trim().replace(/^sha256=/i, "");
  if (!/^[a-f0-9]{64}$/i.test(cleaned)) return false;

  const expected = computeWebhookSignature(rawBody);
  const a = Buffer.from(cleaned.toLowerCase(), "hex");
  const b = Buffer.from(expected.toLowerCase(), "hex");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export interface WebhookProcessResult {
  status: number;
  body: Record<string, unknown>;
}

/**
 * Processes an incoming payment webhook with:
 * 1. Constant-time HMAC-SHA256 signature verification
 * 2. DB-level idempotency via unique idempotency_key (ONLY set on valid signatures,
 *    so spoofed invalid requests can never poison future valid events)
 * 3. Row-level locking on Provider to prevent race conditions during quota reset
 * 4. Full payment_events audit log for every attempt (valid, failed, duplicate, invalid)
 */
export async function processPaymentWebhook(
  rawBody: string,
  signatureHeader: string | null
): Promise<WebhookProcessResult> {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawBody);
  } catch {
    return {
      status: 400,
      body: { ok: false, code: "INVALID_JSON", error: "Malformed JSON body." },
    };
  }

  const signatureValid = verifyWebhookSignature(rawBody, signatureHeader);
  const safeEventId =
    typeof parsedJson === "object" &&
    parsedJson !== null &&
    "eventId" in parsedJson &&
    typeof (parsedJson as { eventId?: unknown }).eventId === "string"
      ? (parsedJson as { eventId: string }).eventId.slice(0, 120)
      : `unknown_${crypto.randomUUID().slice(0, 8)}`;

  const safeEventType =
    typeof parsedJson === "object" &&
    parsedJson !== null &&
    "eventType" in parsedJson &&
    typeof (parsedJson as { eventType?: unknown }).eventType === "string"
      ? (parsedJson as { eventType: string }).eventType.slice(0, 60)
      : "unknown";

  if (!signatureValid) {
    const version = await prisma.$transaction(async (tx) => {
      await tx.paymentEvent.create({
        data: {
          eventId: safeEventId,
          idempotencyKey: null, // Never reserve idempotency key for unauthenticated calls
          eventType: safeEventType,
          signatureValid: false,
          status: "REJECTED_INVALID_SIGNATURE",
          reason: "HMAC-SHA256 signature verification failed.",
          payload: parsedJson as Prisma.InputJsonValue,
        },
      });
      return bumpDashboardVersion(tx);
    });

    emitDashboardUpdate({
      version: version.toString(),
      reason: "webhook_invalid_signature",
      timestamp: new Date().toISOString(),
    });

    return {
      status: 401,
      body: {
        ok: false,
        code: "INVALID_SIGNATURE",
        error: "Invalid webhook signature. Request rejected.",
        eventId: safeEventId,
      },
    };
  }

  const validated = webhookPayloadSchema.safeParse(parsedJson);
  if (!validated.success) {
    return {
      status: 400,
      body: {
        ok: false,
        code: "INVALID_PAYLOAD",
        error: "Invalid webhook payload.",
        details: validated.error.flatten().fieldErrors,
      },
    };
  }

  const payload = validated.data;

  try {
    const outcome = await prisma.$transaction(
      async (tx) => {
        // Resolve subscription & provider
        const subscription = payload.paymentOrderId
          ? await tx.subscription.findUnique({
              where: { paymentOrderId: payload.paymentOrderId },
            })
          : null;

        const providerId = subscription?.providerId ?? payload.providerId;

        if (!providerId) {
          throw new Error(
            "Unable to determine provider from paymentOrderId or providerId."
          );
        }

        // First claim the unique idempotency key inside this transaction.
        // Concurrent duplicate webhook deliveries will block on the unique index
        // and immediately fail with P2002 without mutating provider quotas.
        const eventRow = await tx.paymentEvent.create({
          data: {
            eventId: payload.eventId,
            idempotencyKey: payload.eventId,
            subscriptionId: subscription?.id ?? null,
            providerId,
            eventType: payload.eventType,
            signatureValid: true,
            status:
              payload.eventType === "payment.success"
                ? "PROCESSED"
                : "FAILED_PAYMENT",
            reason:
              payload.eventType === "payment.success"
                ? "Payment verified; subscription activated and monthly quota reset to 10."
                : payload.failureReason ?? "Payment failed at gateway.",
            payload: payload as unknown as Prisma.InputJsonValue,
          },
        });

        // Lock provider row for update
        const lockedProviders = await tx.$queryRaw<
          Array<{ id: number; name: string; leads_received: number; monthly_quota: number }>
        >`
          SELECT id, name, leads_received, monthly_quota
          FROM providers
          WHERE id = ${providerId}
          FOR UPDATE
        `;

        const provider = lockedProviders[0];
        if (!provider) {
          throw new Error(`Provider ${providerId} not found.`);
        }

        if (payload.eventType === "payment.failed") {
          if (subscription) {
            await tx.subscription.update({
              where: { id: subscription.id },
              data: {
                status: "FAILED",
                lastPaymentId: payload.paymentId ?? null,
              },
            });
          }

          const version = await bumpDashboardVersion(tx);
          return {
            kind: "failed_payment" as const,
            eventRecordId: eventRow.id,
            providerId,
            providerName: provider.name,
            subscriptionId: subscription?.id ?? null,
            leadsReceived: provider.leads_received,
            monthlyQuota: provider.monthly_quota,
            version,
          };
        }

        // payment.success -> activate subscription & reset monthly quota to 10 (leads_received = 0)
        const now = new Date();
        if (subscription) {
          await tx.subscription.update({
            where: { id: subscription.id },
            data: {
              status: "ACTIVE",
              lastPaymentId: payload.paymentId ?? `pay_${payload.eventId}`,
              activatedAt: now,
            },
          });
        }

        await tx.provider.update({
          where: { id: providerId },
          data: {
            subscriptionStatus: "ACTIVE",
            isActive: true,
            monthlyQuota: DEFAULT_MONTHLY_QUOTA,
            leadsReceived: 0,
            quotaPeriodStart: now,
          },
        });

        const version = await bumpDashboardVersion(tx);
        return {
          kind: "processed" as const,
          eventRecordId: eventRow.id,
          providerId,
          providerName: provider.name,
          subscriptionId: subscription?.id ?? null,
          remainingQuota: DEFAULT_MONTHLY_QUOTA,
          version,
        };
      },
      { maxWait: 10000, timeout: 15000 }
    );

    emitDashboardUpdate({
      version: outcome.version.toString(),
      reason:
        outcome.kind === "processed"
          ? "subscription_activated"
          : "payment_failed",
      timestamp: new Date().toISOString(),
    });

    if (outcome.kind === "failed_payment") {
      return {
        status: 200,
        body: {
          ok: true,
          status: "failed_payment",
          eventId: payload.eventId,
          providerId: outcome.providerId,
          providerName: outcome.providerName,
          subscriptionId: outcome.subscriptionId,
          message:
            "Payment failure recorded. Subscription was NOT activated and quota was NOT reset.",
        },
      };
    }

    return {
      status: 200,
      body: {
        ok: true,
        status: "processed",
        eventId: payload.eventId,
        providerId: outcome.providerId,
        providerName: outcome.providerName,
        subscriptionId: outcome.subscriptionId,
        remainingQuota: outcome.remainingQuota,
        message: `${outcome.providerName} subscription activated and monthly quota reset to ${DEFAULT_MONTHLY_QUOTA}.`,
      },
    };
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      // Idempotent duplicate webhook — record audit log (without idempotencyKey) and do NOT reset quota!
      const version = await prisma.$transaction(async (tx) => {
        await tx.paymentEvent.create({
          data: {
            eventId: payload.eventId,
            idempotencyKey: null,
            providerId: payload.providerId ?? null,
            eventType: payload.eventType,
            signatureValid: true,
            status: "DUPLICATE",
            reason:
              "Duplicate eventId ignored via database unique constraint; quota was NOT reset again.",
            payload: payload as unknown as Prisma.InputJsonValue,
          },
        });
        return bumpDashboardVersion(tx);
      });

      emitDashboardUpdate({
        version: version.toString(),
        reason: "webhook_duplicate",
        timestamp: new Date().toISOString(),
      });

      return {
        status: 200,
        body: {
          ok: true,
          status: "duplicate",
          eventId: payload.eventId,
          message:
            "Duplicate webhook event detected and ignored. Quota was NOT reset again.",
        },
      };
    }

    console.error("Webhook processing error:", err);
    return {
      status: 500,
      body: {
        ok: false,
        code: "WEBHOOK_ERROR",
        error:
          err instanceof Error ? err.message : "Unexpected webhook error.",
      },
    };
  }
}
