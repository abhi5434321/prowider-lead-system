import assert from "node:assert/strict";
import { prisma } from "../src/lib/prisma";
import {
  createAndDistributeLead,
  retryPendingLeadAllocation,
} from "../src/lib/distribution";
import {
  computeWebhookSignature,
  processPaymentWebhook,
} from "../src/lib/webhook";
import { retryFailedNotifications } from "../src/lib/notifications";

async function resetDb() {
  await prisma.notificationLog.deleteMany();
  await prisma.paymentEvent.deleteMany();
  await prisma.subscription.deleteMany();
  await prisma.leadAssignment.deleteMany();
  await prisma.lead.deleteMany();
  await prisma.service.updateMany({ data: { rotationCursor: 0 } });
  await prisma.provider.updateMany({
    data: {
      isActive: true,
      subscriptionStatus: "ACTIVE",
      monthlyQuota: 10,
      leadsReceived: 0,
    },
  });
}

async function main() {
  console.log("Resetting database for verification...");
  await resetDb();

  // 1. Duplicate rule: same mobile + same service blocked; different service allowed
  const r1 = await createAndDistributeLead({
    customerName: "Test User",
    mobileNumber: "9999999999",
    city: "Bengaluru",
    serviceId: 1,
    description: "Initial Service 1 enquiry for duplicate check",
  });
  assert.equal(r1.ok, true);
  assert.equal(r1.ok && r1.lead.status, "ASSIGNED");
  assert.equal(r1.ok && r1.assignedProviders.length, 3);
  assert.ok(
    r1.ok && r1.assignedProviders.some((p) => p.providerId === 1 && p.isMandatory),
    "Provider 1 must receive Service 1"
  );

  const r2 = await createAndDistributeLead({
    customerName: "Test User",
    mobileNumber: "9999999999",
    city: "Bengaluru",
    serviceId: 2,
    description: "Same mobile for Service 2 must be allowed",
  });
  assert.equal(r2.ok, true);
  assert.ok(
    r2.ok && r2.assignedProviders.some((p) => p.providerId === 5 && p.isMandatory),
    "Provider 5 must receive Service 2"
  );

  const r3 = await createAndDistributeLead({
    customerName: "Test User",
    mobileNumber: "9999999999",
    city: "Bengaluru",
    serviceId: 1,
    description: "Duplicate Service 1 must be rejected at DB level",
  });
  assert.equal(r3.ok, false);
  assert.equal(!r3.ok && r3.code, "DUPLICATE_LEAD");
  console.log("PASS 1: Duplicate enquiry rule (DB unique constraint)");

  // 2. Service 3 mandatory P1 & P4 + round-robin fairness across [P2, P3, P5, P6, P7, P8]
  await resetDb();
  const s3Rotating: number[] = [];
  for (let i = 0; i < 6; i++) {
    const res = await createAndDistributeLead({
      customerName: `S3 Customer ${i}`,
      mobileNumber: `888888880${i}`,
      city: "Pune",
      serviceId: 3,
      description: `Service 3 fairness verification enquiry #${i}`,
    });
    assert.equal(res.ok, true);
    if (res.ok) {
      const ids = res.assignedProviders.map((p) => p.providerId).sort((a, b) => a - b);
      assert.ok(ids.includes(1) && ids.includes(4), "Service 3 must include P1 and P4");
      assert.equal(ids.length, 3);
      s3Rotating.push(...ids.filter((id) => id !== 1 && id !== 4));
    }
  }
  assert.deepEqual(
    s3Rotating,
    [2, 3, 5, 6, 7, 8],
    "Service 3 rotating pool must follow exact persistent round-robin"
  );
  console.log("PASS 2: Mandatory rules & exact round-robin fairness");

  // 3. Simultaneous 20-lead burst with cross-service contention & duplicate race
  await resetDb();
  const concurrentTasks = [
    // 5 identical mobile + service 1 (only 1 should succeed!)
    ...Array.from({ length: 5 }, (_, i) =>
      createAndDistributeLead({
        customerName: `Race Dup ${i}`,
        mobileNumber: "7777777777",
        city: "Mumbai",
        serviceId: 1,
        description: "Simultaneous duplicate race enquiry test",
      })
    ),
    // 15 distinct leads across S1, S2, S3
    ...Array.from({ length: 15 }, (_, i) =>
      createAndDistributeLead({
        customerName: `Concurrent ${i}`,
        mobileNumber: `90000000${String(i).padStart(2, "0")}`,
        city: "Hyderabad",
        serviceId: (i % 3) + 1,
        description: `Simultaneous cross-service enquiry #${i}`,
      })
    ),
  ];

  const burstResults = await Promise.all(concurrentTasks);
  const dupRejections = burstResults.filter((r) => !r.ok && r.code === "DUPLICATE_LEAD");
  assert.equal(dupRejections.length, 4, "Exactly 4 of 5 duplicate race requests must fail");

  const providersAfter = await prisma.provider.findMany({ orderBy: { id: "asc" } });
  for (const p of providersAfter) {
    assert.ok(
      p.leadsReceived <= p.monthlyQuota,
      `${p.name} exceeded monthly quota (${p.leadsReceived}/${p.monthlyQuota})`
    );
  }

  const allLeads = await prisma.lead.findMany({ include: { assignments: true } });
  for (const l of allLeads) {
    if (l.status === "ASSIGNED") {
      assert.equal(l.assignments.length, 3, `Assigned lead ${l.id} must have exactly 3 assignments`);
    } else {
      assert.equal(l.assignments.length, 0, `Pending lead ${l.id} must have 0 assignments`);
      assert.ok(l.allocationReason, "Pending lead must record allocationReason");
    }
  }
  console.log("PASS 3: Simultaneous 20-lead burst, zero duplicates, zero quota violations, zero partial allocations");

  // 4. Webhook security: invalid signature must NOT poison valid idempotency key
  const order = await prisma.subscription.create({
    data: {
      providerId: 1,
      status: "PENDING",
      paymentOrderId: `ord_verify_${Date.now()}`,
    },
  });
  const payload = JSON.stringify({
    eventId: `evt_verify_${Date.now()}`,
    eventType: "payment.success",
    paymentOrderId: order.paymentOrderId,
    providerId: 1,
    amountInr: 999,
  });

  const badSigRes = await processPaymentWebhook(payload, "f".repeat(64));
  assert.equal(badSigRes.status, 401);

  const validSig = computeWebhookSignature(payload);
  const goodRes = await processPaymentWebhook(payload, validSig);
  assert.equal(goodRes.status, 200);
  assert.equal(goodRes.body.status, "processed");

  const p1AfterReset = await prisma.provider.findUniqueOrThrow({ where: { id: 1 } });
  assert.equal(p1AfterReset.leadsReceived, 0);

  // Give P1 one lead, then replay the duplicate webhook — quota MUST NOT reset again!
  await createAndDistributeLead({
    customerName: "Post Reset",
    mobileNumber: "9111111111",
    city: "Delhi",
    serviceId: 1,
    description: "Verify duplicate webhook does not reset quota twice",
  });
  const dupRes = await processPaymentWebhook(payload, validSig);
  assert.equal(dupRes.status, 200);
  assert.equal(dupRes.body.status, "duplicate");

  const p1AfterDup = await prisma.provider.findUniqueOrThrow({ where: { id: 1 } });
  assert.equal(p1AfterDup.leadsReceived, 1, "Duplicate webhook must NOT reset quota");
  console.log("PASS 4: HMAC webhook verification, spoof resistance, and duplicate idempotency");

  // 5. Pending allocation retry & notification failure recovery
  await prisma.provider.update({ where: { id: 5 }, data: { isActive: false } });
  const pendingRes = await createAndDistributeLead({
    customerName: "Pending Test",
    mobileNumber: "9222222222",
    city: "Chennai",
    serviceId: 2,
    description: "Should become pending allocation because P5 is inactive",
  });
  assert.equal(pendingRes.ok && pendingRes.lead.status, "PENDING_ALLOCATION");

  await prisma.provider.update({ where: { id: 5 }, data: { isActive: true } });
  if (pendingRes.ok) {
    const retried = await retryPendingLeadAllocation(pendingRes.lead.id);
    assert.equal(retried.status, "ASSIGNED");
    assert.equal(retried.assignedProviders.length, 3);
  }

  const notifFailRes = await createAndDistributeLead(
    {
      customerName: "Email Failure Test",
      mobileNumber: "9333333333",
      city: "Kolkata",
      serviceId: 1,
      description: "Lead must survive notification failure and support retry",
    },
    { simulateNotificationFailure: true }
  );
  assert.equal(notifFailRes.ok && notifFailRes.lead.status, "ASSIGNED");
  const failedBefore = await prisma.leadAssignment.count({
    where: { notificationStatus: "FAILED" },
  });
  assert.ok(failedBefore >= 1);
  const countBefore = await prisma.leadAssignment.count();
  await retryFailedNotifications();
  const countAfter = await prisma.leadAssignment.count();
  assert.equal(countBefore, countAfter, "Retrying notifications must NOT duplicate assignments");
  console.log("PASS 5: Pending allocation recovery and notification retry without duplicate assignments");

  console.log("\nALL 5 VERIFICATION SUITES PASSED!");
}

main()
  .catch((err) => {
    console.error("Verification failed:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
