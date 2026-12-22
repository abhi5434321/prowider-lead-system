import { prisma } from "./prisma";
import { emitDashboardUpdate, bumpDashboardVersion } from "./events";
import { shouldSimulateNotificationFailuresByDefault } from "./config";

export interface NotificationResult {
  assignmentId: string;
  providerId: number;
  status: "SENT" | "FAILED";
  attemptNumber: number;
  errorMessage?: string;
}

/**
 * Simulated email notification sender.
 * Decoupled from the lead allocation transaction so notification failures
 * never lose or partially roll back a saved lead.
 */
async function deliverEmailNotification(options: {
  recipient: string;
  subject: string;
  body: string;
  forceFail?: boolean;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  if (options.forceFail) {
    return {
      ok: false,
      error: `SMTP delivery failed for ${options.recipient} (simulated transient timeout: 554 Relay Error)`,
    };
  }

  // Simulate very lightweight network latency (real SMTP can be wired here via Nodemailer/Resend)
  await new Promise((resolve) => setTimeout(resolve, 15));
  return { ok: true };
}

export async function dispatchNotificationForAssignment(
  assignmentId: string,
  options: { forceFail?: boolean } = {}
): Promise<NotificationResult> {
  const assignment = await prisma.leadAssignment.findUnique({
    where: { id: assignmentId },
    include: {
      provider: true,
      lead: { include: { service: true } },
    },
  });

  if (!assignment) {
    throw new Error(`Assignment not found: ${assignmentId}`);
  }

  const nextAttempt = assignment.notificationAttempts + 1;
  const forceFail = options.forceFail ?? false;

  const delivery = await deliverEmailNotification({
    recipient: assignment.provider.email,
    subject: `[Prowider] New ${assignment.lead.service.name} Lead — ${assignment.lead.city}`,
    body: `Customer: ${assignment.lead.customerName}, Mobile: ${assignment.lead.mobileNumber}, Requirement: ${assignment.lead.description}`,
    forceFail,
  });

  const now = new Date();
  const status = delivery.ok ? "SENT" : "FAILED";
  const errorMessage = delivery.ok ? null : delivery.error;

  const version = await prisma.$transaction(async (tx) => {
    await tx.leadAssignment.update({
      where: { id: assignment.id },
      data: {
        notificationStatus: status,
        notificationAttempts: nextAttempt,
        lastNotificationError: errorMessage,
        notifiedAt: delivery.ok ? now : assignment.notifiedAt,
      },
    });

    await tx.notificationLog.create({
      data: {
        assignmentId: assignment.id,
        channel: "EMAIL",
        recipient: assignment.provider.email,
        status,
        attemptNumber: nextAttempt,
        errorMessage,
      },
    });

    return bumpDashboardVersion(tx);
  });

  emitDashboardUpdate({
    version: version.toString(),
    reason: delivery.ok ? "notification_sent" : "notification_failed",
    timestamp: now.toISOString(),
  });

  return {
    assignmentId: assignment.id,
    providerId: assignment.providerId,
    status,
    attemptNumber: nextAttempt,
    errorMessage: errorMessage ?? undefined,
  };
}

export async function dispatchLeadNotifications(
  assignmentIds: string[],
  options: { simulateFailure?: boolean } = {}
): Promise<NotificationResult[]> {
  const defaultFail = shouldSimulateNotificationFailuresByDefault();
  const results: NotificationResult[] = [];

  for (let i = 0; i < assignmentIds.length; i++) {
    const id = assignmentIds[i];
    // When simulating failure, fail the first assignment deterministically so recovery is easy to test
    const forceFail = options.simulateFailure
      ? i === 0
      : defaultFail && Math.random() < 0.2;

    try {
      const result = await dispatchNotificationForAssignment(id, { forceFail });
      results.push(result);
    } catch (err) {
      console.error(`Notification dispatch error for ${id}:`, err);
    }
  }

  return results;
}

export async function retryFailedNotifications(
  assignmentId?: string
): Promise<NotificationResult[]> {
  const targets = assignmentId
    ? await prisma.leadAssignment.findMany({
        where: { id: assignmentId },
        select: { id: true },
      })
    : await prisma.leadAssignment.findMany({
        where: { notificationStatus: "FAILED" },
        select: { id: true },
        orderBy: { assignedAt: "asc" },
        take: 50,
      });

  const results: NotificationResult[] = [];
  for (const target of targets) {
    // Retrying never creates duplicate LeadAssignment rows — it updates the existing assignment.
    const result = await dispatchNotificationForAssignment(target.id, {
      forceFail: false,
    });
    results.push(result);
  }
  return results;
}
