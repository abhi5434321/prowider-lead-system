import { EventEmitter } from "node:events";
import type { Prisma } from "@prisma/client";

export interface DashboardEventPayload {
  version: string;
  reason: string;
  timestamp: string;
}

const globalForEvents = globalThis as unknown as {
  dashboardEmitter: EventEmitter | undefined;
};

const emitter = globalForEvents.dashboardEmitter ?? new EventEmitter();
emitter.setMaxListeners(100);

if (process.env.NODE_ENV !== "production") {
  globalForEvents.dashboardEmitter = emitter;
}

const EVENT_CHANNEL = "dashboard:update";

export function emitDashboardUpdate(payload: DashboardEventPayload): void {
  emitter.emit(EVENT_CHANNEL, payload);
}

export function subscribeDashboardUpdate(
  listener: (payload: DashboardEventPayload) => void
): () => void {
  emitter.on(EVENT_CHANNEL, listener);
  return () => {
    emitter.off(EVENT_CHANNEL, listener);
  };
}

/**
 * Atomically increments the persisted dashboard version in PostgreSQL.
 * Works across server restarts and multi-instance/serverless deployments.
 */
export async function bumpDashboardVersion(
  tx: Prisma.TransactionClient
): Promise<bigint> {
  const row = await tx.systemState.upsert({
    where: { key: "dashboard_version" },
    update: { version: { increment: BigInt(1) } },
    create: { key: "dashboard_version", version: BigInt(1) },
  });
  return row.version;
}
