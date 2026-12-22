import { NextRequest, NextResponse } from "next/server";
import { isTestToolsAuthorized } from "@/lib/auth";
import { generateTestLeadsSchema } from "@/lib/validation";
import { createAndDistributeLead } from "@/lib/distribution";

export const dynamic = "force-dynamic";

const SAMPLE_NAMES = [
  "Aarav Sharma",
  "Priya Nair",
  "Rohan Verma",
  "Sneha Patel",
  "Vikram Singh",
  "Ananya Iyer",
  "Karan Mehta",
  "Neha Gupta",
  "Siddharth Rao",
  "Divya Menon",
  "Arjun Joshi",
  "Pooja Kulkarni",
];

const SAMPLE_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Hyderabad",
  "Pune",
  "Chennai",
  "Delhi",
  "Kolkata",
  "Ahmedabad",
];

function randomMobile(): string {
  const prefix = ["9", "8", "7", "6"][Math.floor(Math.random() * 4)];
  const rest = Math.floor(100000000 + Math.random() * 900000000).toString();
  return `${prefix}${rest}`;
}

export async function POST(req: NextRequest) {
  if (!isTestToolsAuthorized(req)) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized. Unlock Test Tools first." },
      { status: 401 }
    );
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  const parsed = generateTestLeadsSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error: "Invalid parameters.",
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  const {
    count,
    serviceMode,
    simulateNotificationFailure,
    duplicateMobileTest,
  } = parsed.data;

  const sharedMobile = duplicateMobileTest ? randomMobile() : null;
  const startedAt = Date.now();

  // Fire all requests simultaneously to genuinely test DB concurrency & locking
  const tasks = Array.from({ length: count }, (_, idx) => {
    const serviceId =
      serviceMode === "mixed" ? ((idx % 3) + 1) : Number(serviceMode);
    const mobileNumber = sharedMobile ?? randomMobile();
    const customerName = `${SAMPLE_NAMES[idx % SAMPLE_NAMES.length]} #${idx + 1}`;
    const city = SAMPLE_CITIES[idx % SAMPLE_CITIES.length];
    const description = `Automated load-test enquiry for Service ${serviceId} generated from /test-tools (batch size ${count}).`;

    return createAndDistributeLead(
      {
        customerName,
        mobileNumber,
        city,
        serviceId,
        description,
      },
      { simulateNotificationFailure }
    );
  });

  const settled = await Promise.all(tasks);
  const durationMs = Date.now() - startedAt;

  let assignedCount = 0;
  let pendingCount = 0;
  let duplicateCount = 0;
  let errorCount = 0;
  let failedNotificationCount = 0;
  const providerHits: Record<string, number> = {};

  const items = settled.map((res, idx) => {
    if (!res.ok) {
      if (res.code === "DUPLICATE_LEAD") duplicateCount++;
      else errorCount++;
      return {
        index: idx + 1,
        ok: false,
        code: res.code,
        error: res.error,
      };
    }

    if (res.lead.status === "ASSIGNED") {
      assignedCount++;
      for (const p of res.assignedProviders) {
        const key = `P${p.providerId}`;
        providerHits[key] = (providerHits[key] ?? 0) + 1;
        if (p.notificationStatus === "FAILED") failedNotificationCount++;
      }
    } else {
      pendingCount++;
    }

    return {
      index: idx + 1,
      ok: true,
      leadId: res.lead.id,
      mobileNumber: res.lead.mobileNumber,
      serviceName: res.lead.serviceName,
      status: res.lead.status,
      allocationReason: res.lead.allocationReason,
      assignedProviders: res.assignedProviders.map((p) => p.providerName),
      notificationStatuses: res.assignedProviders.map((p) => ({
        provider: p.providerName,
        status: p.notificationStatus,
      })),
    };
  });

  return NextResponse.json({
    ok: true,
    durationMs,
    summary: {
      requested: count,
      assigned: assignedCount,
      pendingAllocation: pendingCount,
      duplicatesRejected: duplicateCount,
      errors: errorCount,
      failedNotifications: failedNotificationCount,
      providerHits,
    },
    items,
  });
}
