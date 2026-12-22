import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    const search = req.nextUrl.searchParams.get("search")?.trim() ?? "";
    const serviceIdParam = req.nextUrl.searchParams.get("serviceId");
    const serviceId =
      serviceIdParam && ["1", "2", "3"].includes(serviceIdParam)
        ? Number(serviceIdParam)
        : undefined;
    const page = Math.max(1, Number(req.nextUrl.searchParams.get("page") ?? 1) || 1);
    const pageSize = Math.min(
      25,
      Math.max(1, Number(req.nextUrl.searchParams.get("pageSize") ?? 5) || 5)
    );
    const providerIdFilterParam = req.nextUrl.searchParams.get("providerId");
    const providerIdFilter =
      providerIdFilterParam && Number.isInteger(Number(providerIdFilterParam))
        ? Number(providerIdFilterParam)
        : undefined;

    const leadFilter: Prisma.LeadWhereInput = {};
    if (serviceId) {
      leadFilter.serviceId = serviceId;
    }
    if (search) {
      leadFilter.OR = [
        { customerName: { contains: search, mode: "insensitive" } },
        { mobileNumber: { contains: search, mode: "insensitive" } },
        { city: { contains: search, mode: "insensitive" } },
        { description: { contains: search, mode: "insensitive" } },
      ];
    }

    const [
      providers,
      services,
      totalLeads,
      pendingLeadsCount,
      failedNotificationsCount,
      stateRow,
    ] = await Promise.all([
      prisma.provider.findMany({
        orderBy: { id: "asc" },
        include: {
          providerServices: {
            orderBy: { serviceId: "asc" },
            include: {
              service: { select: { id: true, name: true, code: true } },
            },
          },
          _count: {
            select: { assignments: true },
          },
        },
      }),
      prisma.service.findMany({
        orderBy: { id: "asc" },
        select: { id: true, name: true, rotationCursor: true },
      }),
      prisma.lead.count(),
      prisma.lead.count({ where: { status: "PENDING_ALLOCATION" } }),
      prisma.leadAssignment.count({ where: { notificationStatus: "FAILED" } }),
      prisma.systemState.findUnique({ where: { key: "dashboard_version" } }),
    ]);

    const providerData = await Promise.all(
      providers.map(async (provider) => {
        const currentPage =
          providerIdFilter && providerIdFilter !== provider.id ? 1 : page;

        const assignmentWhere: Prisma.LeadAssignmentWhereInput = {
          providerId: provider.id,
          ...(Object.keys(leadFilter).length > 0 ? { lead: leadFilter } : {}),
        };

        const [filteredCount, assignments] = await Promise.all([
          prisma.leadAssignment.count({ where: assignmentWhere }),
          prisma.leadAssignment.findMany({
            where: assignmentWhere,
            orderBy: { assignedAt: "desc" },
            skip: (currentPage - 1) * pageSize,
            take: pageSize,
            include: {
              lead: {
                include: {
                  service: { select: { id: true, name: true } },
                },
              },
            },
          }),
        ]);

        const totalPages = Math.max(1, Math.ceil(filteredCount / pageSize));
        const remainingQuota = Math.max(
          0,
          provider.monthlyQuota - provider.leadsReceived
        );

        return {
          id: provider.id,
          name: provider.name,
          email: provider.email,
          isActive: provider.isActive,
          subscriptionStatus: provider.subscriptionStatus,
          monthlyQuota: provider.monthlyQuota,
          leadsReceived: provider.leadsReceived,
          remainingQuota,
          allTimeLeadsReceived: provider._count.assignments,
          quotaPeriodStart: provider.quotaPeriodStart.toISOString(),
          services: provider.providerServices.map((ps) => ({
            id: ps.service.id,
            name: ps.service.name,
            isMandatory: ps.isMandatory,
          })),
          pagination: {
            page: currentPage,
            pageSize,
            totalItems: filteredCount,
            totalPages,
          },
          leads: assignments.map((a) => ({
            assignmentId: a.id,
            leadId: a.lead.id,
            customerName: a.lead.customerName,
            mobileNumber: a.lead.mobileNumber,
            city: a.lead.city,
            serviceId: a.lead.service.id,
            serviceName: a.lead.service.name,
            description: a.lead.description,
            isMandatory: a.isMandatory,
            notificationStatus: a.notificationStatus,
            notificationAttempts: a.notificationAttempts,
            lastNotificationError: a.lastNotificationError,
            dateReceived: a.assignedAt.toISOString(),
          })),
        };
      })
    );

    return NextResponse.json({
      ok: true,
      version: (stateRow?.version ?? BigInt(1)).toString(),
      updatedAt: new Date().toISOString(),
      summary: {
        totalLeads,
        assignedLeads: totalLeads - pendingLeadsCount,
        pendingLeadsCount,
        failedNotificationsCount,
        totalProviders: providers.length,
        activeProviders: providers.filter((p) => p.isActive).length,
      },
      services,
      providers: providerData,
    });
  } catch (err) {
    console.error("GET /api/dashboard failed:", err);
    return NextResponse.json(
      { ok: false, error: "Failed to load dashboard data." },
      { status: 500 }
    );
  }
}
