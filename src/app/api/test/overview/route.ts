import { NextRequest, NextResponse } from "next/server";
import { isTestToolsAuthorized } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  if (!isTestToolsAuthorized(req)) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized. Unlock Test Tools first." },
      { status: 401 }
    );
  }

  try {
    const [
      providers,
      services,
      pendingLeads,
      failedNotifications,
      paymentEvents,
      subscriptions,
      totalLeads,
      totalAssignments,
    ] = await Promise.all([
      prisma.provider.findMany({
        orderBy: { id: "asc" },
        include: {
          providerServices: {
            orderBy: { serviceId: "asc" },
            include: { service: { select: { id: true, name: true } } },
          },
          _count: { select: { assignments: true } },
        },
      }),
      prisma.service.findMany({
        orderBy: { id: "asc" },
        select: { id: true, name: true, rotationCursor: true },
      }),
      prisma.lead.findMany({
        where: { status: "PENDING_ALLOCATION" },
        orderBy: { createdAt: "desc" },
        include: { service: { select: { id: true, name: true } } },
        take: 50,
      }),
      prisma.leadAssignment.findMany({
        where: { notificationStatus: "FAILED" },
        orderBy: { assignedAt: "desc" },
        include: {
          provider: { select: { id: true, name: true, email: true } },
          lead: {
            select: {
              id: true,
              customerName: true,
              mobileNumber: true,
              service: { select: { name: true } },
            },
          },
        },
        take: 50,
      }),
      prisma.paymentEvent.findMany({
        orderBy: { processedAt: "desc" },
        take: 30,
        include: {
          provider: { select: { id: true, name: true } },
        },
      }),
      prisma.subscription.findMany({
        orderBy: { createdAt: "desc" },
        take: 20,
        include: {
          provider: { select: { id: true, name: true } },
        },
      }),
      prisma.lead.count(),
      prisma.leadAssignment.count(),
    ]);

    return NextResponse.json({
      ok: true,
      summary: {
        totalLeads,
        totalAssignments,
        pendingAllocations: pendingLeads.length,
        failedNotifications: failedNotifications.length,
      },
      services,
      providers: providers.map((p) => ({
        id: p.id,
        name: p.name,
        email: p.email,
        isActive: p.isActive,
        subscriptionStatus: p.subscriptionStatus,
        monthlyQuota: p.monthlyQuota,
        leadsReceived: p.leadsReceived,
        remainingQuota: Math.max(0, p.monthlyQuota - p.leadsReceived),
        allTimeLeadsReceived: p._count.assignments,
        services: p.providerServices.map((ps) => ({
          id: ps.service.id,
          name: ps.service.name,
          isMandatory: ps.isMandatory,
        })),
      })),
      pendingLeads: pendingLeads.map((l) => ({
        id: l.id,
        customerName: l.customerName,
        mobileNumber: l.mobileNumber,
        city: l.city,
        serviceId: l.serviceId,
        serviceName: l.service.name,
        allocationReason: l.allocationReason,
        createdAt: l.createdAt.toISOString(),
      })),
      failedNotifications: failedNotifications.map((a) => ({
        assignmentId: a.id,
        leadId: a.lead.id,
        customerName: a.lead.customerName,
        serviceName: a.lead.service.name,
        providerId: a.provider.id,
        providerName: a.provider.name,
        recipient: a.provider.email,
        attempts: a.notificationAttempts,
        error: a.lastNotificationError,
        assignedAt: a.assignedAt.toISOString(),
      })),
      subscriptions: subscriptions.map((s) => ({
        id: s.id,
        providerId: s.providerId,
        providerName: s.provider.name,
        paymentOrderId: s.paymentOrderId,
        status: s.status,
        amountInr: s.amountInr,
        lastPaymentId: s.lastPaymentId,
        activatedAt: s.activatedAt?.toISOString() ?? null,
        createdAt: s.createdAt.toISOString(),
      })),
      paymentEvents: paymentEvents.map((e) => ({
        id: e.id,
        eventId: e.eventId,
        providerId: e.providerId,
        providerName: e.provider?.name ?? null,
        eventType: e.eventType,
        signatureValid: e.signatureValid,
        status: e.status,
        reason: e.reason,
        processedAt: e.processedAt.toISOString(),
      })),
    });
  } catch (err) {
    console.error("GET /api/test/overview failed:", err);
    return NextResponse.json(
      { ok: false, error: "Failed to load testing panel data." },
      { status: 500 }
    );
  }
}
