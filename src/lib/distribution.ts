import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { REQUIRED_PROVIDERS_PER_LEAD } from "./config";
import { bumpDashboardVersion, emitDashboardUpdate } from "./events";
import {
  dispatchLeadNotifications,
  type NotificationResult,
} from "./notifications";

export interface CreateLeadInput {
  customerName: string;
  mobileNumber: string;
  city: string;
  serviceId: number;
  description: string;
}

export interface AllocationSelection {
  ok: true;
  selectedProviders: Array<{ id: number; name: string; isMandatory: boolean }>;
  nextCursor: number;
}

export interface AllocationFailure {
  ok: false;
  reason: string;
}

type LockedProvider = {
  id: number;
  name: string;
  is_active: boolean;
  monthly_quota: number;
  leads_received: number;
};

type ServiceRuleRow = {
  provider_id: number;
  is_mandatory: boolean;
  rotation_order: number;
};

/**
 * Pure deterministic selection function operating on row-locked snapshots.
 * Enforces mandatory providers, active status, monthly quota, uniqueness,
 * and persistent circular round-robin fairness.
 */
function selectProvidersForLead(
  serviceName: string,
  rotationCursor: number,
  rules: ServiceRuleRow[],
  lockedProvidersMap: Map<number, LockedProvider>
): AllocationSelection | AllocationFailure {
  const mandatoryRules = rules
    .filter((r) => r.is_mandatory)
    .sort((a, b) => a.provider_id - b.provider_id);

  const rotatingRules = rules
    .filter((r) => !r.is_mandatory)
    .sort((a, b) => a.rotation_order - b.rotation_order);

  // 1. Validate ALL mandatory providers first — never silently violate mandatory rules
  const mandatorySelected: Array<{
    id: number;
    name: string;
    isMandatory: boolean;
  }> = [];
  const mandatoryFailures: string[] = [];

  for (const rule of mandatoryRules) {
    const provider = lockedProvidersMap.get(rule.provider_id);
    if (!provider) {
      mandatoryFailures.push(`Mandatory Provider ${rule.provider_id} is missing`);
      continue;
    }
    if (!provider.is_active) {
      mandatoryFailures.push(`Mandatory ${provider.name} is inactive`);
      continue;
    }
    if (provider.leads_received >= provider.monthly_quota) {
      mandatoryFailures.push(
        `Mandatory ${provider.name} reached monthly quota (${provider.leads_received}/${provider.monthly_quota})`
      );
      continue;
    }
    mandatorySelected.push({
      id: provider.id,
      name: provider.name,
      isMandatory: true,
    });
  }

  if (mandatoryFailures.length > 0) {
    return {
      ok: false,
      reason: `${serviceName}: ${mandatoryFailures.join("; ")}.`,
    };
  }

  const neededRotating = REQUIRED_PROVIDERS_PER_LEAD - mandatorySelected.length;
  if (neededRotating < 0 || rotatingRules.length < neededRotating) {
    return {
      ok: false,
      reason: `${serviceName}: Invalid allocation rule configuration.`,
    };
  }

  // 2. Fair persistent circular round-robin among rotating providers
  const chosenIds = new Set(mandatorySelected.map((p) => p.id));
  const rotatingSelected: Array<{
    id: number;
    name: string;
    isMandatory: boolean;
  }> = [];

  const poolSize = rotatingRules.length;
  const startIndex = poolSize > 0 ? rotationCursor % poolSize : 0;
  let lastPickedIndex = startIndex;

  for (let offset = 0; offset < poolSize && rotatingSelected.length < neededRotating; offset++) {
    const idx = (startIndex + offset) % poolSize;
    const rule = rotatingRules[idx];
    const provider = lockedProvidersMap.get(rule.provider_id);

    if (!provider) continue;
    if (chosenIds.has(provider.id)) continue;
    if (!provider.is_active) continue;
    if (provider.leads_received >= provider.monthly_quota) continue;

    chosenIds.add(provider.id);
    rotatingSelected.push({
      id: provider.id,
      name: provider.name,
      isMandatory: false,
    });
    lastPickedIndex = idx;
  }

  if (rotatingSelected.length < neededRotating) {
    const eligibleNames = rotatingSelected.map((p) => p.name).join(", ") || "none";
    return {
      ok: false,
      reason: `${serviceName}: Insufficient eligible rotating providers (found ${rotatingSelected.length} of ${neededRotating} required; eligible: ${eligibleNames}). Remaining providers are inactive or at quota.`,
    };
  }

  const nextCursor = poolSize > 0 ? (lastPickedIndex + 1) % poolSize : 0;
  return {
    ok: true,
    selectedProviders: [...mandatorySelected, ...rotatingSelected],
    nextCursor,
  };
}

export type CreateLeadResult =
  | {
      ok: true;
      lead: {
        id: string;
        customerName: string;
        mobileNumber: string;
        city: string;
        serviceId: number;
        serviceName: string;
        description: string;
        status: "ASSIGNED" | "PENDING_ALLOCATION";
        allocationReason: string | null;
        createdAt: string;
      };
      assignedProviders: Array<{
        assignmentId: string;
        providerId: number;
        providerName: string;
        isMandatory: boolean;
        notificationStatus: "SENT" | "FAILED" | "PENDING";
      }>;
      notifications: NotificationResult[];
    }
  | {
      ok: false;
      status: number;
      code: "DUPLICATE_LEAD" | "SERVICE_NOT_FOUND" | "INTERNAL_ERROR";
      error: string;
    };

/**
 * Atomically creates a lead and distributes it to exactly 3 providers
 * (or records PENDING_ALLOCATION with reason if rules cannot be satisfied).
 *
 * Concurrency guarantees:
 * - Unique (mobile_number, service_id) enforced by PostgreSQL
 * - Provider rows locked with SELECT ... FOR UPDATE in ascending id order (deadlock-free)
 * - Atomic conditional quota increment + DB CHECK (leads_received <= monthly_quota)
 * - Persistent services.rotation_cursor updated inside the same transaction
 * - Notifications run strictly post-commit so email failures never lose leads
 */
export async function createAndDistributeLead(
  input: CreateLeadInput,
  options: { simulateNotificationFailure?: boolean } = {}
): Promise<CreateLeadResult> {
  try {
    const txResult = await prisma.$transaction(
      async (tx) => {
        // 1. Fetch & lock service row
        const services = await tx.$queryRaw<
          Array<{ id: number; name: string; rotation_cursor: number }>
        >`
          SELECT id, name, rotation_cursor
          FROM services
          WHERE id = ${input.serviceId}
          FOR UPDATE
        `;
        const service = services[0];
        if (!service) {
          return { kind: "not_found" as const };
        }

        // 2. Load allocation rules for this service
        const rules = await tx.$queryRaw<ServiceRuleRow[]>`
          SELECT provider_id, is_mandatory, rotation_order
          FROM provider_services
          WHERE service_id = ${input.serviceId}
          ORDER BY provider_id ASC
        `;

        const candidateIds = Array.from(
          new Set(rules.map((r) => r.provider_id))
        ).sort((a, b) => a - b);

        // 3. Lock all candidate providers in deterministic ascending ID order (prevents deadlocks across concurrent Service 1/2/3 requests)
        const lockedProviders = await tx.$queryRaw<LockedProvider[]>`
          SELECT id, name, is_active, monthly_quota, leads_received
          FROM providers
          WHERE id = ANY(${candidateIds}::int[])
          ORDER BY id ASC
          FOR UPDATE
        `;

        const lockedMap = new Map<number, LockedProvider>(
          lockedProviders.map((p) => [p.id, p])
        );

        // 4. Insert lead first — DB unique constraint (mobile_number, service_id) prevents race-condition duplicates
        const lead = await tx.lead.create({
          data: {
            customerName: input.customerName,
            mobileNumber: input.mobileNumber,
            city: input.city,
            serviceId: input.serviceId,
            description: input.description,
            status: "PENDING_ALLOCATION",
          },
        });

        // 5. Evaluate allocation rules against freshly locked provider rows
        const selection = selectProvidersForLead(
          service.name,
          service.rotation_cursor,
          rules,
          lockedMap
        );

        if (!selection.ok) {
          const pendingLead = await tx.lead.update({
            where: { id: lead.id },
            data: {
              status: "PENDING_ALLOCATION",
              allocationReason: selection.reason,
            },
          });

          const version = await bumpDashboardVersion(tx);
          return {
            kind: "pending" as const,
            serviceName: service.name,
            lead: pendingLead,
            version,
          };
        }

        // 6. Atomically increment quotas (belt-and-suspenders WHERE guard + CHECK constraint)
        for (const selected of selection.selectedProviders) {
          const affected = await tx.$executeRaw`
            UPDATE providers
            SET leads_received = leads_received + 1, updated_at = NOW()
            WHERE id = ${selected.id}
              AND is_active = true
              AND leads_received < monthly_quota
          `;
          if (affected !== 1) {
            throw new Error(
              `Quota guard failed unexpectedly for ${selected.name} (id=${selected.id}).`
            );
          }
        }

        // 7. Persist updated round-robin cursor
        await tx.$executeRaw`
          UPDATE services
          SET rotation_cursor = ${selection.nextCursor}, updated_at = NOW()
          WHERE id = ${service.id}
        `;

        // 8. Create exactly 3 unique LeadAssignment rows
        const assignments = await Promise.all(
          selection.selectedProviders.map((selected) =>
            tx.leadAssignment.create({
              data: {
                leadId: lead.id,
                providerId: selected.id,
                isMandatory: selected.isMandatory,
                notificationStatus: "PENDING",
              },
            })
          )
        );

        // 9. Mark lead as ASSIGNED
        const assignedLead = await tx.lead.update({
          where: { id: lead.id },
          data: {
            status: "ASSIGNED",
            allocationReason: null,
          },
        });

        const version = await bumpDashboardVersion(tx);

        return {
          kind: "assigned" as const,
          serviceName: service.name,
          lead: assignedLead,
          assignments: assignments.map((a, idx) => ({
            assignmentId: a.id,
            providerId: a.providerId,
            providerName: selection.selectedProviders[idx].name,
            isMandatory: a.isMandatory,
          })),
          version,
        };
      },
      {
        maxWait: 10000,
        timeout: 15000,
        isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
      }
    );

    if (txResult.kind === "not_found") {
      return {
        ok: false,
        status: 404,
        code: "SERVICE_NOT_FOUND",
        error: `Service ${input.serviceId} was not found.`,
      };
    }

    emitDashboardUpdate({
      version: txResult.version.toString(),
      reason:
        txResult.kind === "assigned"
          ? "lead_assigned"
          : "lead_pending_allocation",
      timestamp: new Date().toISOString(),
    });

    if (txResult.kind === "pending") {
      return {
        ok: true,
        lead: {
          id: txResult.lead.id,
          customerName: txResult.lead.customerName,
          mobileNumber: txResult.lead.mobileNumber,
          city: txResult.lead.city,
          serviceId: txResult.lead.serviceId,
          serviceName: txResult.serviceName,
          description: txResult.lead.description,
          status: "PENDING_ALLOCATION",
          allocationReason: txResult.lead.allocationReason,
          createdAt: txResult.lead.createdAt.toISOString(),
        },
        assignedProviders: [],
        notifications: [],
      };
    }

    // 10. Post-commit notification dispatch (failure NEVER rolls back lead or assignments)
    const notifications = await dispatchLeadNotifications(
      txResult.assignments.map((a) => a.assignmentId),
      { simulateFailure: options.simulateNotificationFailure }
    );

    const statusByAssignment = new Map(
      notifications.map((n) => [n.assignmentId, n.status])
    );

    return {
      ok: true,
      lead: {
        id: txResult.lead.id,
        customerName: txResult.lead.customerName,
        mobileNumber: txResult.lead.mobileNumber,
        city: txResult.lead.city,
        serviceId: txResult.lead.serviceId,
        serviceName: txResult.serviceName,
        description: txResult.lead.description,
        status: "ASSIGNED",
        allocationReason: null,
        createdAt: txResult.lead.createdAt.toISOString(),
      },
      assignedProviders: txResult.assignments.map((a) => ({
        ...a,
        notificationStatus: statusByAssignment.get(a.assignmentId) ?? "PENDING",
      })),
      notifications,
    };
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      return {
        ok: false,
        status: 409,
        code: "DUPLICATE_LEAD",
        error:
          "An enquiry from this mobile number for the selected service already exists. You may submit an enquiry for a different service.",
      };
    }

    // PostgreSQL serialization/deadlock retry fallback shouldn't trigger due to sorted locks,
    // but return a structured error if DB throws unexpectedly.
    console.error("Lead distribution error:", err);
    return {
      ok: false,
      status: 500,
      code: "INTERNAL_ERROR",
      error:
        err instanceof Error
          ? err.message
          : "Failed to save and distribute lead.",
    };
  }
}

export interface RetryAllocationResult {
  leadId: string;
  status: "ASSIGNED" | "PENDING_ALLOCATION" | "ALREADY_ASSIGNED" | "NOT_FOUND";
  reason?: string;
  assignedProviders: number[];
}

export async function retryPendingLeadAllocation(
  leadId: string
): Promise<RetryAllocationResult> {
  const txResult = await prisma.$transaction(
    async (tx) => {
      const leads = await tx.$queryRaw<
        Array<{ id: string; service_id: number; status: string }>
      >`
        SELECT id, service_id, status
        FROM leads
        WHERE id = ${leadId}
        FOR UPDATE
      `;
      const lead = leads[0];
      if (!lead) {
        return { kind: "not_found" as const };
      }
      if (lead.status === "ASSIGNED") {
        return { kind: "already_assigned" as const };
      }

      const services = await tx.$queryRaw<
        Array<{ id: number; name: string; rotation_cursor: number }>
      >`
        SELECT id, name, rotation_cursor
        FROM services
        WHERE id = ${lead.service_id}
        FOR UPDATE
      `;
      const service = services[0];
      if (!service) {
        return { kind: "not_found" as const };
      }

      const rules = await tx.$queryRaw<ServiceRuleRow[]>`
        SELECT provider_id, is_mandatory, rotation_order
        FROM provider_services
        WHERE service_id = ${lead.service_id}
        ORDER BY provider_id ASC
      `;

      const candidateIds = Array.from(
        new Set(rules.map((r) => r.provider_id))
      ).sort((a, b) => a - b);

      const lockedProviders = await tx.$queryRaw<LockedProvider[]>`
        SELECT id, name, is_active, monthly_quota, leads_received
        FROM providers
        WHERE id = ANY(${candidateIds}::int[])
        ORDER BY id ASC
        FOR UPDATE
      `;

      const lockedMap = new Map<number, LockedProvider>(
        lockedProviders.map((p) => [p.id, p])
      );

      const selection = selectProvidersForLead(
        service.name,
        service.rotation_cursor,
        rules,
        lockedMap
      );

      if (!selection.ok) {
        await tx.lead.update({
          where: { id: lead.id },
          data: { allocationReason: selection.reason },
        });
        const version = await bumpDashboardVersion(tx);
        return {
          kind: "still_pending" as const,
          reason: selection.reason,
          version,
        };
      }

      for (const selected of selection.selectedProviders) {
        const affected = await tx.$executeRaw`
          UPDATE providers
          SET leads_received = leads_received + 1, updated_at = NOW()
          WHERE id = ${selected.id}
            AND is_active = true
            AND leads_received < monthly_quota
        `;
        if (affected !== 1) {
          throw new Error(
            `Quota guard failed while retrying lead for ${selected.name}.`
          );
        }
      }

      await tx.$executeRaw`
        UPDATE services
        SET rotation_cursor = ${selection.nextCursor}, updated_at = NOW()
        WHERE id = ${service.id}
      `;

      const assignments = await Promise.all(
        selection.selectedProviders.map((selected) =>
          tx.leadAssignment.create({
            data: {
              leadId: lead.id,
              providerId: selected.id,
              isMandatory: selected.isMandatory,
              notificationStatus: "PENDING",
            },
          })
        )
      );

      await tx.lead.update({
        where: { id: lead.id },
        data: { status: "ASSIGNED", allocationReason: null },
      });

      const version = await bumpDashboardVersion(tx);
      return {
        kind: "assigned" as const,
        assignmentIds: assignments.map((a) => a.id),
        assignedProviders: selection.selectedProviders.map((p) => p.id),
        version,
      };
    },
    { maxWait: 10000, timeout: 15000 }
  );

  if (txResult.kind === "not_found") {
    return { leadId, status: "NOT_FOUND", assignedProviders: [] };
  }
  if (txResult.kind === "already_assigned") {
    return { leadId, status: "ALREADY_ASSIGNED", assignedProviders: [] };
  }

  emitDashboardUpdate({
    version: txResult.version.toString(),
    reason:
      txResult.kind === "assigned"
        ? "pending_lead_assigned"
        : "pending_lead_retry_failed",
    timestamp: new Date().toISOString(),
  });

  if (txResult.kind === "still_pending") {
    return {
      leadId,
      status: "PENDING_ALLOCATION",
      reason: txResult.reason,
      assignedProviders: [],
    };
  }

  await dispatchLeadNotifications(txResult.assignmentIds);

  return {
    leadId,
    status: "ASSIGNED",
    assignedProviders: txResult.assignedProviders,
  };
}

export async function retryAllPendingAllocations(): Promise<
  RetryAllocationResult[]
> {
  const pendingLeads = await prisma.lead.findMany({
    where: { status: "PENDING_ALLOCATION" },
    orderBy: { createdAt: "asc" },
    select: { id: true },
    take: 50,
  });

  const results: RetryAllocationResult[] = [];
  for (const lead of pendingLeads) {
    results.push(await retryPendingLeadAllocation(lead.id));
  }
  return results;
}
