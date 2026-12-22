import { NextRequest, NextResponse } from "next/server";
import { isTestToolsAuthorized } from "@/lib/auth";
import { retryFailedNotifications } from "@/lib/notifications";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  if (!isTestToolsAuthorized(req)) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized. Unlock Test Tools first." },
      { status: 401 }
    );
  }

  let body: { assignmentId?: string } = {};
  try {
    body = (await req.json()) as { assignmentId?: string };
  } catch {
    // Empty body means retry all failed notifications
  }

  try {
    const results = await retryFailedNotifications(body.assignmentId);
    const sent = results.filter((r) => r.status === "SENT").length;
    return NextResponse.json({
      ok: true,
      message: `Retried ${results.length} notification(s): ${sent} sent cleanly without creating duplicate assignments.`,
      results,
    });
  } catch (err) {
    console.error("POST /api/test/retry-notification failed:", err);
    return NextResponse.json(
      { ok: false, error: "Failed to retry notifications." },
      { status: 500 }
    );
  }
}
