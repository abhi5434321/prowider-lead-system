import { NextRequest, NextResponse } from "next/server";
import { createLeadSchema } from "@/lib/validation";
import { createAndDistributeLead } from "@/lib/distribution";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, code: "INVALID_JSON", error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  const parsed = createLeadSchema.safeParse(raw);
  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        code: "VALIDATION_ERROR",
        error: "Please fix the highlighted form errors.",
        fieldErrors: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  const result = await createAndDistributeLead(parsed.data);

  if (!result.ok) {
    return NextResponse.json(
      { ok: false, code: result.code, error: result.error },
      { status: result.status }
    );
  }

  return NextResponse.json(
    {
      ok: true,
      lead: result.lead,
      assignedProviders: result.assignedProviders,
      notifications: result.notifications,
      message:
        result.lead.status === "ASSIGNED"
          ? `Enquiry submitted and distributed to ${result.assignedProviders.length} providers.`
          : `Enquiry saved as Pending Allocation: ${result.lead.allocationReason}`,
    },
    { status: 201 }
  );
}
