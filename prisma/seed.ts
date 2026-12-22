import fs from "node:fs";
import path from "node:path";
import { PrismaClient } from "@prisma/client";

// Load .env locally if DATABASE_URL isn't already provided in the shell/CI environment
if (!process.env.DATABASE_URL) {
  const envPath = path.resolve(process.cwd(), ".env");
  if (fs.existsSync(envPath)) {
    const content = fs.readFileSync(envPath, "utf8");
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith("#")) continue;
      const eqIdx = line.indexOf("=");
      if (eqIdx === -1) continue;
      const key = line.slice(0, eqIdx).trim();
      const val = line.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, "");
      if (!(key in process.env)) {
        process.env[key] = val;
      }
    }
  }
}

const prisma = new PrismaClient();

const SERVICES = [
  {
    id: 1,
    code: "SERVICE_1",
    name: "Service 1",
    description: "Home Shifting & Full-Service Relocation (Mandatory: P1; Rotating: P2, P3, P4)",
  },
  {
    id: 2,
    code: "SERVICE_2",
    name: "Service 2",
    description: "Commercial & Office Moving (Mandatory: P5; Rotating: P6, P7, P8)",
  },
  {
    id: 3,
    code: "SERVICE_3",
    name: "Service 3",
    description: "Packing, Storage & Vehicle Transport (Mandatory: P1, P4; Rotating: P2, P3, P5, P6, P7, P8)",
  },
] as const;

const PROVIDERS = [
  { id: 1, name: "Provider 1", email: "provider1@prowider.test" },
  { id: 2, name: "Provider 2", email: "provider2@prowider.test" },
  { id: 3, name: "Provider 3", email: "provider3@prowider.test" },
  { id: 4, name: "Provider 4", email: "provider4@prowider.test" },
  { id: 5, name: "Provider 5", email: "provider5@prowider.test" },
  { id: 6, name: "Provider 6", email: "provider6@prowider.test" },
  { id: 7, name: "Provider 7", email: "provider7@prowider.test" },
  { id: 8, name: "Provider 8", email: "provider8@prowider.test" },
] as const;

/**
 * Exact allocation rules from specification:
 * - Providers 1-4 offer Service 1 and Service 3
 * - Providers 5-8 offer Service 2 and Service 3
 * - Service 1: Mandatory P1 + 2 rotating from [P2, P3, P4]
 * - Service 2: Mandatory P5 + 2 rotating from [P6, P7, P8]
 * - Service 3: Mandatory P1, P4 + 1 rotating from [P2, P3, P5, P6, P7, P8]
 */
const PROVIDER_SERVICES: Array<{
  providerId: number;
  serviceId: number;
  isMandatory: boolean;
  rotationOrder: number;
}> = [
  // Service 1
  { providerId: 1, serviceId: 1, isMandatory: true, rotationOrder: 0 },
  { providerId: 2, serviceId: 1, isMandatory: false, rotationOrder: 0 },
  { providerId: 3, serviceId: 1, isMandatory: false, rotationOrder: 1 },
  { providerId: 4, serviceId: 1, isMandatory: false, rotationOrder: 2 },

  // Service 2
  { providerId: 5, serviceId: 2, isMandatory: true, rotationOrder: 0 },
  { providerId: 6, serviceId: 2, isMandatory: false, rotationOrder: 0 },
  { providerId: 7, serviceId: 2, isMandatory: false, rotationOrder: 1 },
  { providerId: 8, serviceId: 2, isMandatory: false, rotationOrder: 2 },

  // Service 3
  { providerId: 1, serviceId: 3, isMandatory: true, rotationOrder: 0 },
  { providerId: 4, serviceId: 3, isMandatory: true, rotationOrder: 0 },
  { providerId: 2, serviceId: 3, isMandatory: false, rotationOrder: 0 },
  { providerId: 3, serviceId: 3, isMandatory: false, rotationOrder: 1 },
  { providerId: 5, serviceId: 3, isMandatory: false, rotationOrder: 2 },
  { providerId: 6, serviceId: 3, isMandatory: false, rotationOrder: 3 },
  { providerId: 7, serviceId: 3, isMandatory: false, rotationOrder: 4 },
  { providerId: 8, serviceId: 3, isMandatory: false, rotationOrder: 5 },
];

async function main() {
  for (const service of SERVICES) {
    await prisma.service.upsert({
      where: { id: service.id },
      update: {
        code: service.code,
        name: service.name,
        description: service.description,
      },
      create: {
        id: service.id,
        code: service.code,
        name: service.name,
        description: service.description,
        rotationCursor: 0,
      },
    });
  }

  for (const provider of PROVIDERS) {
    await prisma.provider.upsert({
      where: { id: provider.id },
      update: {
        name: provider.name,
        email: provider.email,
      },
      create: {
        id: provider.id,
        name: provider.name,
        email: provider.email,
        isActive: true,
        subscriptionStatus: "ACTIVE",
        monthlyQuota: 10,
        leadsReceived: 0,
      },
    });
  }

  for (const ps of PROVIDER_SERVICES) {
    await prisma.providerService.upsert({
      where: {
        providerId_serviceId: {
          providerId: ps.providerId,
          serviceId: ps.serviceId,
        },
      },
      update: {
        isMandatory: ps.isMandatory,
        rotationOrder: ps.rotationOrder,
      },
      create: ps,
    });
  }

  await prisma.systemState.upsert({
    where: { key: "dashboard_version" },
    update: {},
    create: {
      key: "dashboard_version",
      version: BigInt(1),
    },
  });

  console.log("Seeded 3 services, 8 providers (quota 10), allocation rules, and system_state.");
}

main()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
