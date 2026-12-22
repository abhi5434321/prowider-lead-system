import { NextRequest, NextResponse } from "next/server";
import { isTestToolsAuthorized } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { providerUpdateSchema } from "@/lib/validation";
import { bumpDashboardVersion, emitDashboardUpdate } from "@/lib/events";

export const dynamic = "force-dynamic";

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  if (!isTestToolsAuthorized(req)) {
    return NextResponse.json(
      { ok: false, error: "Unauthorized. Unlock Test Tools first." },
      { status: 401 }
    );
  }

  const { id } = await context.params;
  const providerId = Number(id);
  if (!Number.isInteger(providerId) || providerId < 1 || providerId > 8) {
    return NextResponse.json(
      { ok: false, error: "Invalid provider ID (expected 1-8)." },
      { status: 400 }
    );
  }

  let raw: unknown;
  try {
    raw = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: "Invalid JSON body." },
      { status: 400 }
    );
  }

  const parsed = providerUpdateSchema.safeParse(raw);
  if (!parsed.success || typeof parsed.data.isActive !== "boolean") {
    return NextResponse.json(
      { ok: false, error: "Provide boolean `isActive`." },
      { status: 400 }
    );
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const provider = await tx.provider.update({
        where: { id: providerId },
        data: { isActive: parsed.data.isActive },
      });
      const version = await bumpDashboardVersion(tx);
      return { provider, version };
    });

    emitDashboardUpdate({
      version: result.version.toString(),
      reason: "provider_status_changed",
      timestamp: new Date().toISOString(),
    });

    return NextResponse.json({
      ok: true,
      provider: {
        id: result.provider.id,
        name: result.provider.name,
        isActive: result.provider.isActive,
      },
      message: `${result.provider.name} is now ${result.provider.isActive ? "Active" : "Inactive"}.`,
    });
  } catch (err) {
    console.error("PATCH /api/test/providers/[id] failed:", err);
    return NextResponse.json(
      { ok: false, error: "Failed to update provider status." },
      { status: 500 }
    );
  }
}
