import { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { subscribeDashboardUpdate } from "@/lib/events";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * Server-Sent Events (SSE) stream for live dashboard updates.
 * Combines:
 * 1. Instant push via in-process EventEmitter (sub-50ms on persistent servers)
 * 2. PostgreSQL system_state.version polling every 2s (reliable across restarts
 *    and multi-instance/serverless deployments)
 */
export async function GET(req: NextRequest) {
  const encoder = new TextEncoder();

  let cleanup = () => {};

  const stream = new ReadableStream({
    async start(controller) {
      let closed = false;
      let lastVersion = "";

      const sendEvent = (event: string, data: Record<string, unknown>) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)
          );
        } catch {
          closed = true;
        }
      };

      const checkDbVersion = async (reason = "sync") => {
        if (closed) return;
        try {
          const row = await prisma.systemState.findUnique({
            where: { key: "dashboard_version" },
            select: { version: true, updatedAt: true },
          });
          const nextVersion = (row?.version ?? BigInt(1)).toString();
          if (lastVersion && nextVersion !== lastVersion) {
            lastVersion = nextVersion;
            sendEvent("update", {
              version: nextVersion,
              reason,
              timestamp: new Date().toISOString(),
            });
          } else if (!lastVersion) {
            lastVersion = nextVersion;
            sendEvent("connected", {
              version: nextVersion,
              timestamp: new Date().toISOString(),
            });
          }
        } catch {
          // Ignore transient DB poll errors; client keeps SSE connection alive
        }
      };

      // Initial snapshot version
      await checkDbVersion("connected");

      // Instant in-process listener
      const unsubscribe = subscribeDashboardUpdate((payload) => {
        if (payload.version !== lastVersion) {
          lastVersion = payload.version;
          sendEvent("update", { ...payload });
        }
      });

      // Cross-instance DB version sync + keepalive heartbeat
      const pollTimer = setInterval(() => {
        void checkDbVersion("db_sync");
      }, 2000);

      const pingTimer = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(": keepalive\n\n"));
        } catch {
          closed = true;
        }
      }, 15000);

      cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(pollTimer);
        clearInterval(pingTimer);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // Already closed
        }
      };

      req.signal.addEventListener("abort", cleanup);
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
