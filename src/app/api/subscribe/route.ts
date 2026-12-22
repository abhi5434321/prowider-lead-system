import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { subscribeSchema } from "@/lib/validation";
import {
  SUBSCRIPTION_AMOUNT_INR,
  SUBSCRIPTION_PLAN_NAME,
} from "@/lib/config";
import { bumpDashboardVersion, emitDashboardUpdate } from "@/lib/events";

export const dynamic = "force-dynamic";

/**
 * Initiates a subscription request by creating a PENDING payment record.
 * IMPORTANT: Never activates the subscription or resets quota here.
 * Activation ONLY happens via verified POST /api/webhook/payment-success.
 */
export async function POST(req: NextRequest) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  const parsed = subscribeSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error: "Invalid subscription request.",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  const { providerId, planName, amountInr } = parsed.data;

  try {
    const provider = await prisma.provider.findUnique({
      where: { id: providerId },
      select: { id: true, name: true, monthlyQuota: true, leadsReceived: true },
    });

    if (!provider) {
      return NextResponse.json(
        { ok: false, error: `Provider ${providerId} not found.` },
        { status: 404 }
      );
    }

    const paymentOrderId = `ord_${providerId}_${Date.now()}_${crypto
      .randomBytes(4)
      .toString("hex")}`;

    const result = await prisma.$transaction(async (tx) => {
      const subscription = await tx.subscription.create({
        data: {
          providerId,
          planName: planName ?? SUBSCRIPTION_PLAN_NAME,
          amountInr: amountInr ?? SUBSCRIPTION_AMOUNT_INR,
          status: "PENDING",
          paymentOrderId,
        },
      });
      const version = await bumpDashboardVersion(tx);
      return { subscription, version };
    });

    emitDashboardUpdate({
      version: result.version.toString(),
      reason: "subscription_pending",
      timestamp: new Date().toISOString(),
    });

    return NextResponse.json(
      {
        ok: true,
        message:
          "Pending subscription payment record created. Subscription remains inactive until confirmed by a verified payment webhook.",
        subscription: {
          id: result.subscription.id,
          providerId: result.subscription.providerId,
          providerName: provider.name,
          planName: result.subscription.planName,
          amountInr: result.subscription.amountInr,
          status: result.subscription.status,
          paymentOrderId: result.subscription.paymentOrderId,
          createdAt: result.subscription.createdAt.toISOString(),
        },
      },
      { status: 201 }
    );
  } catch (err) {
    console.error("POST /api/subscribe failed:", err);
    return NextResponse.json(
      { ok: false, error: "Failed to create pending subscription." },
      { status: 500 }
    );
  }
}
