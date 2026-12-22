import { NextRequest, NextResponse } from "next/server";
import { isTestToolsAuthorized } from "@/lib/auth";
import {
  retryAllPendingAllocations,
  retryPendingLeadAllocation,
} from "@/lib/distribution";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!isTestToolsAuthorized(req)) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized. Unlock Test Tools first." },
      { status: 401 }
    );
  }

  let body: { leadId?: string } = {};
  try {
    body = (await req.json()) as { leadId?: string };
  } catch {
    // Empty body means retry all pending leads
  }

  try {
    const results = body.leadId
      ? [await retryPendingLeadAllocation(body.leadId)]
      : await retryAllPendingAllocations();

    const assigned = results.filter((r) => r.status === "ASSIGNED").length;
    const stillPending = results.filter(
      (r) => r.status === "PENDING_ALLOCATION"
    ).length;

    return NextResponse.json({
      ok: true,
      message: `Retried ${results.length} pending lead(s): ${assigned} assigned, ${stillPending} still pending.`,
      results,
    });
  } catch (err) {
    console.error("POST /api/test/retry-allocation failed:", err);
    return NextResponse.json(
      { ok: false, error: "Failed to retry pending allocations." },
      { status: 500 }
    );
  }
}
