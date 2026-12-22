import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const services = await prisma.service.findMany({
      orderBy: { id: "asc" },
      include: {
        providerServices: {
          orderBy: [{ isMandatory: "desc" }, { rotationOrder: "asc" }],
          include: {
            provider: {
              select: {
                id: true,
                name: true,
                isActive: true,
                monthlyQuota: true,
                leadsReceived: true,
              },
            },
          },
        },
      },
    });

    return NextResponse.json({
      ok: true,
      services: services.map((s) => ({
        id: s.id,
        code: s.code,
        name: s.name,
        description: s.description,
        rotationCursor: s.rotationCursor,
        mandatoryProviders: s.providerServices
          .filter((ps) => ps.isMandatory)
          .map((ps) => ps.provider),
        rotatingProviders: s.providerServices
          .filter((ps) => !ps.isMandatory)
          .map((ps) => ps.provider),
      })),
    });
  } catch (err) {
    console.error("GET /api/services failed:", err);
    return NextResponse.json(
      { ok: false, error: "Failed to load services." },
      { status: 500 }
    );
  }
}
