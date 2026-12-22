"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  Lock,
  LogOut,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Zap,
} from "lucide-react";

interface OverviewData {
  summary: {
    totalLeads: number;
    totalAssignments: number;
    pendingAllocations: number;
    failedNotifications: number;
  };
  services: Array<{ id: number; name: string; rotationCursor: number }>;
  providers: Array<{
    id: number;
    name: string;
    email: string;
    isActive: boolean;
    subscriptionStatus: string;
    monthlyQuota: number;
    leadsReceived: number;
    remainingQuota: number;
    allTimeLeadsReceived: number;
    services: Array<{ id: number; name: string; isMandatory: boolean }>;
  }>;
  pendingLeads: Array<{
    id: string;
    customerName: string;
    mobileNumber: string;
    city: string;
    serviceId: number;
    serviceName: string;
    allocationReason: string | null;
    createdAt: string;
  }>;
  failedNotifications: Array<{
    assignmentId: string;
    leadId: string;
    customerName: string;
    serviceName: string;
    providerId: number;
    providerName: string;
    recipient: string;
    attempts: number;
    error: string | null;
    assignedAt: string;
  }>;
  subscriptions: Array<{
    id: string;
    providerId: number;
    providerName: string;
    paymentOrderId: string;
    status: string;
    amountInr: number;
    lastPaymentId: string | null;
    activatedAt: string | null;
    createdAt: string;
  }>;
  paymentEvents: Array<{
    id: string;
    eventId: string;
    providerId: number | null;
    providerName: string | null;
    eventType: string;
    signatureValid: boolean;
    status: string;
    reason: string | null;
    processedAt: string;
  }>;
}

interface ActionBanner {
  tone: "success" | "warning" | "error";
  title: string;
  details: string;
  json?: unknown;
}

export function TestToolsClient({
  initiallyAuthorized,
}: {
  initiallyAuthorized: boolean;
}) {
  const [authorized, setAuthorized] = useState(initiallyAuthorized);
  const [passcode, setPasscode] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [banner, setBanner] = useState<ActionBanner | null>(null);

  // Lead generator controls
  const [serviceMode, setServiceMode] = useState<"1" | "2" | "3" | "mixed">("mixed");
  const [simulateNotificationFailure, setSimulateNotificationFailure] =
    useState(false);
  const [duplicateMobileTest, setDuplicateMobileTest] = useState(false);

  // Webhook simulator controls
  const [selectedProviderId, setSelectedProviderId] = useState(1);

  const loadOverview = useCallback(async () => {
    const res = await fetch("/api/test/overview", { cache: "no-store" });
    if (res.status === 401) {
      setAuthorized(false);
      return;
    }
    const json = await res.json();
    if (json.ok) {
      setOverview(json as OverviewData);
    }
  }, []);

  useEffect(() => {
    if (authorized) {
      void loadOverview();
    }
  }, [authorized, loadOverview]);

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setAuthBusy(true);
    setAuthError(null);
    try {
      const res = await fetch("/api/test/auth", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ passcode }),
      });
      const json = await res.json();
      if (!res.ok) {
        setAuthError(json.error ?? "Authentication failed.");
        return;
      }
      setAuthorized(true);
      setPasscode("");
    } catch {
      setAuthError("Network error. Please try again.");
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/test/auth", { method: "DELETE" });
    setAuthorized(false);
    setOverview(null);
    setBanner(null);
  }

  async function generateLeads(count: 1 | 10 | 20) {
    setBusyAction(`gen_${count}`);
    setBanner(null);
    try {
      const res = await fetch("/api/test/generate-leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          count,
          serviceMode,
          simulateNotificationFailure,
          duplicateMobileTest,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          tone: "error",
          title: "Lead generation failed",
          details: data.error ?? "Request rejected.",
        });
        return;
      }

      const s = data.summary;
      const hitSummary = Object.entries(s.providerHits as Record<string, number>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => `${k}: ${v}`)
        .join(", ");

      setBanner({
        tone: s.errors > 0 ? "warning" : "success",
        title: `Completed ${s.requested} simultaneous lead request(s) in ${data.durationMs}ms`,
        details: `Assigned: ${s.assigned} | Pending Allocation: ${s.pendingAllocation} | Duplicates Rejected: ${s.duplicatesRejected} | Failed Emails: ${s.failedNotifications}${hitSummary ? ` | Hits: [${hitSummary}]` : ""}`,
        json: data,
      });
      await loadOverview();
    } finally {
      setBusyAction(null);
    }
  }

  async function simulateWebhook(
    mode: "success" | "failed" | "duplicate" | "invalid_signature"
  ) {
    setBusyAction(`wh_${mode}`);
    setBanner(null);
    try {
      const res = await fetch("/api/test/simulate-webhook", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode, providerId: selectedProviderId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setBanner({
          tone: "error",
          title: `Webhook simulation (${mode}) error`,
          details: data.error ?? "Request failed.",
        });
        return;
      }

      const webhookStatus = data.webhookStatus as number;
      const msg =
        data.webhookResponse?.message ??
        data.webhookResponse?.error ??
        JSON.stringify(data.webhookResponse);

      setBanner({
        tone:
          mode === "success"
            ? "success"
            : webhookStatus >= 400
              ? "error"
              : "warning",
        title: `Webhook (${mode}) -> HTTP ${webhookStatus} (${data.webhookResponse?.status ?? data.webhookResponse?.code ?? "done"})`,
        details: msg,
        json: data,
      });
      await loadOverview();
    } finally {
      setBusyAction(null);
    }
  }

  async function toggleProvider(providerId: number, currentActive: boolean) {
    setBusyAction(`prov_${providerId}`);
    try {
      const res = await fetch(`/api/test/providers/${providerId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !currentActive }),
      });
      const data = await res.json();
      setBanner({
        tone: res.ok ? "success" : "error",
        title: res.ok ? "Provider status updated" : "Update failed",
        details: data.message ?? data.error ?? "Done.",
      });
      await loadOverview();
    } finally {
      setBusyAction(null);
    }
  }

  async function retryAllocation(leadId?: string) {
    setBusyAction(leadId ? `alloc_${leadId}` : "alloc_all");
    try {
      const res = await fetch("/api/test/retry-allocation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(leadId ? { leadId } : {}),
      });
      const data = await res.json();
      setBanner({
        tone: res.ok ? "success" : "error",
        title: "Pending allocation retry completed",
        details: data.message ?? data.error ?? "Done.",
        json: data.results,
      });
      await loadOverview();
    } finally {
      setBusyAction(null);
    }
  }

  async function retryNotification(assignmentId?: string) {
    setBusyAction(assignmentId ? `notif_${assignmentId}` : "notif_all");
    try {
      const res = await fetch("/api/test/retry-notification", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(assignmentId ? { assignmentId } : {}),
      });
      const data = await res.json();
      setBanner({
        tone: res.ok ? "success" : "error",
        title: "Notification retry completed",
        details: data.message ?? data.error ?? "Done.",
        json: data.results,
      });
      await loadOverview();
    } finally {
      setBusyAction(null);
    }
  }

  if (!authorized) {
    return (
      <div className="mx-auto max-w-md py-12">
        <form
          onSubmit={handleLogin}
          className="space-y-4 rounded-2xl border border-slate-200 bg-white p-8 shadow-sm"
        >
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-indigo-50 text-indigo-600">
            <Lock className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              Protected Testing Panel
            </h1>
            <p className="mt-1 text-sm text-slate-600">
              Enter the admin passcode (<code className="rounded bg-slate-100 px-1 text-xs">TEST_TOOLS_PASSCODE</code>)
              to access load testing, payment webhook simulation, and retry
              controls. Ordinary visitors cannot activate subscriptions.
            </p>
          </div>
          <div>
            <label
              htmlFor="passcode"
              className="mb-1 block text-xs font-medium text-slate-700"
            >
              Passcode
            </label>
            <input
              id="passcode"
              type="password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              placeholder="Enter admin testing passcode"
              required
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
            />
          </div>
          {authError && (
            <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
              {authError}
            </p>
          )}
          <button
            type="submit"
            disabled={authBusy}
            className="w-full rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-60"
          >
            {authBusy ? "Verifying..." : "Unlock Test Tools"}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Test Tools &amp; Reliability Console
          </h1>
          <p className="text-sm text-slate-600">
            Exercise concurrency, duplicate constraints, HMAC webhooks, quotas,
            pending allocations, and notification retries directly from the UI.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh State
          </button>
          <button
            type="button"
            onClick={() => void handleLogout()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <LogOut className="h-3.5 w-3.5" />
            Lock Panel
          </button>
        </div>
      </div>

      {/* Operation Result Banner */}
      {banner && (
        <div
          className={`rounded-xl border p-4 text-sm ${
            banner.tone === "success"
              ? "border-emerald-200 bg-emerald-50 text-emerald-950"
              : banner.tone === "warning"
                ? "border-amber-200 bg-amber-50 text-amber-950"
                : "border-rose-200 bg-rose-50 text-rose-950"
          }`}
        >
          <div className="flex items-start gap-2.5">
            {banner.tone === "success" ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
            ) : banner.tone === "warning" ? (
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
            ) : (
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
            )}
            <div className="min-w-0 flex-1">
              <div className="font-semibold">{banner.title}</div>
              <div className="mt-0.5 opacity-90">{banner.details}</div>
              {banner.json !== undefined && (
                <details className="mt-2">
                  <summary className="cursor-pointer text-xs font-semibold underline">
                    View raw operation result JSON
                  </summary>
                  <pre className="mt-2 max-h-60 overflow-auto rounded-lg bg-slate-900 p-3 text-xs text-slate-100">
                    {JSON.stringify(banner.json, null, 2)}
                  </pre>
                </details>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Top Two Action Cards */}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Lead Generation & Concurrency */}
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-center gap-2">
            <Zap className="h-5 w-5 text-indigo-600" />
            <h2 className="text-base font-bold text-slate-900">
              1. Lead Generation &amp; Simultaneous Load Test
            </h2>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-600">
                Target Service
              </label>
              <select
                value={serviceMode}
                onChange={(e) =>
                  setServiceMode(e.target.value as "1" | "2" | "3" | "mixed")
                }
                className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="mixed">Mixed (S1, S2, S3)</option>
                <option value="1">Service 1 only</option>
                <option value="2">Service 2 only</option>
                <option value="3">Service 3 only</option>
              </select>
            </div>
            <div className="flex flex-col justify-center gap-1.5 text-xs text-slate-700">
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={simulateNotificationFailure}
                  onChange={(e) =>
                    setSimulateNotificationFailure(e.target.checked)
                  }
                  className="rounded border-slate-300"
                />
                Simulate email failure on 1st provider
              </label>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={duplicateMobileTest}
                  onChange={(e) => setDuplicateMobileTest(e.target.checked)}
                  className="rounded border-slate-300"
                />
                Use same mobile (test DB duplicate race)
              </label>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {([1, 10, 20] as const).map((count) => (
              <button
                key={count}
                type="button"
                disabled={busyAction !== null}
                onClick={() => void generateLeads(count)}
                className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold transition disabled:opacity-50 ${
                  count === 20
                    ? "bg-indigo-600 text-white hover:bg-indigo-700"
                    : "border border-slate-300 bg-white text-slate-800 hover:bg-slate-50"
                }`}
              >
                {busyAction === `gen_${count}` ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Play className="h-4 w-4" />
                )}
                {count === 1
                  ? "Generate 1 Test Lead"
                  : `Generate ${count} Simultaneously`}
              </button>
            ))}
          </div>

          {overview && (
            <div className="flex flex-wrap gap-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
              <span className="font-semibold text-slate-700">
                Persisted Rotation Cursors:
              </span>
              {overview.services.map((s) => (
                <code
                  key={s.id}
                  className="rounded bg-slate-100 px-2 py-0.5 text-slate-800"
                >
                  {s.name}: cursor={s.rotationCursor}
                </code>
              ))}
            </div>
          )}
        </section>

        {/* Subscription & Webhook Simulator */}
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-center gap-2">
            <ShieldAlert className="h-5 w-5 text-emerald-600" />
            <h2 className="text-base font-bold text-slate-900">
              2. Subscription &amp; Payment Webhook Simulator
            </h2>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-600">
              Select Provider (creates real PENDING subscription, then invokes
              signed webhook handler server-side)
            </label>
            <select
              value={selectedProviderId}
              onChange={(e) => setSelectedProviderId(Number(e.target.value))}
              className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
            >
              {[1, 2, 3, 4, 5, 6, 7, 8].map((id) => {
                const p = overview?.providers.find((x) => x.id === id);
                return (
                  <option key={id} value={id}>
                    Provider {id}
                    {p
                      ? ` — ${p.remainingQuota}/${p.monthlyQuota} quota left (${p.subscriptionStatus})`
                      : ""}
                  </option>
                );
              })}
            </select>
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void simulateWebhook("success")}
              className="rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-emerald-700 disabled:opacity-50"
            >
              {busyAction === "wh_success"
                ? "Processing..."
                : "Simulate Successful Payment"}
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void simulateWebhook("failed")}
              className="rounded-lg bg-amber-600 px-3.5 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-50"
            >
              {busyAction === "wh_failed"
                ? "Processing..."
                : "Simulate Failed Payment"}
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void simulateWebhook("duplicate")}
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
            >
              {busyAction === "wh_duplicate"
                ? "Replaying..."
                : "Trigger Duplicate Webhook"}
            </button>
            <button
              type="button"
              disabled={busyAction !== null}
              onClick={() => void simulateWebhook("invalid_signature")}
              className="rounded-lg border border-rose-300 bg-rose-50 px-3.5 py-2 text-sm font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
            >
              {busyAction === "wh_invalid_signature"
                ? "Sending..."
                : "Test Invalid Signature"}
            </button>
          </div>
          <p className="text-xs text-slate-500">
            <code>WEBHOOK_SECRET</code> stays strictly on the server; duplicate
            events are rejected via unique DB idempotency keys.
          </p>
        </section>
      </div>

      {/* Provider Quotas & Active Toggles */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-base font-bold text-slate-900">
          3. Provider Quotas &amp; Status Controls
        </h2>
        <div className="mt-4 overflow-x-auto">
          <table className="w-full min-w-[700px] text-left text-sm">
            <thead>
              <tr className="border-b border-slate-200 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <th className="pb-2.5 pr-3">Provider</th>
                <th className="pb-2.5 pr-3">Services</th>
                <th className="pb-2.5 pr-3">Subscription</th>
                <th className="pb-2.5 pr-3">Used / Quota</th>
                <th className="pb-2.5 pr-3">Remaining</th>
                <th className="pb-2.5 pr-3">Status</th>
                <th className="pb-2.5">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {overview?.providers.map((p) => (
                <tr key={p.id}>
                  <td className="py-2.5 pr-3 font-semibold text-slate-900">
                    {p.name}
                  </td>
                  <td className="py-2.5 pr-3 text-xs text-slate-600">
                    {p.services
                      .map((s) => `${s.name}${s.isMandatory ? " (M)" : ""}`)
                      .join(", ")}
                  </td>
                  <td className="py-2.5 pr-3 text-xs">{p.subscriptionStatus}</td>
                  <td className="py-2.5 pr-3 font-mono text-xs">
                    {p.leadsReceived} / {p.monthlyQuota}
                  </td>
                  <td
                    className={`py-2.5 pr-3 font-bold ${
                      p.remainingQuota === 0
                        ? "text-rose-600"
                        : "text-emerald-700"
                    }`}
                  >
                    {p.remainingQuota}
                  </td>
                  <td className="py-2.5 pr-3">
                    <span
                      className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                        p.isActive
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-slate-200 text-slate-700"
                      }`}
                    >
                      {p.isActive ? "Active" : "Inactive"}
                    </span>
                  </td>
                  <td className="py-2.5">
                    <button
                      type="button"
                      disabled={busyAction !== null}
                      onClick={() => void toggleProvider(p.id, p.isActive)}
                      className="rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                    >
                      {p.isActive ? "Deactivate" : "Reactivate"}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Pending Allocations & Failed Notifications */}
      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">
              4. Pending Lead Allocations ({overview?.pendingLeads.length ?? 0})
            </h2>
            <button
              type="button"
              disabled={
                busyAction !== null || (overview?.pendingLeads.length ?? 0) === 0
              }
              onClick={() => void retryAllocation()}
              className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-700 disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Retry All Pending
            </button>
          </div>
          {!overview?.pendingLeads.length ? (
            <p className="mt-4 text-sm text-slate-500">
              No pending allocations. Exhaust a mandatory provider quota or
              deactivate one to test pending allocation rules.
            </p>
          ) : (
            <div className="mt-4 space-y-2.5">
              {overview.pendingLeads.map((l) => (
                <div
                  key={l.id}
                  className="flex items-start justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3 text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-900">
                      {l.customerName} &middot; {l.serviceName} ({l.city})
                    </div>
                    <div className="mt-1 text-amber-900">
                      {l.allocationReason}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void retryAllocation(l.id)}
                    className="shrink-0 rounded bg-white px-2.5 py-1 font-semibold text-slate-800 ring-1 ring-amber-300 hover:bg-amber-100 disabled:opacity-50"
                  >
                    Retry
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-bold text-slate-900">
              5. Failed Notifications (
              {overview?.failedNotifications.length ?? 0})
            </h2>
            <button
              type="button"
              disabled={
                busyAction !== null ||
                (overview?.failedNotifications.length ?? 0) === 0
              }
              onClick={() => void retryNotification()}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-700 disabled:opacity-40"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Retry All Failed
            </button>
          </div>
          {!overview?.failedNotifications.length ? (
            <p className="mt-4 text-sm text-slate-500">
              No failed email notifications. Check &ldquo;Simulate email failure&rdquo;
              when generating a test lead to verify recovery.
            </p>
          ) : (
            <div className="mt-4 space-y-2.5">
              {overview.failedNotifications.map((n) => (
                <div
                  key={n.assignmentId}
                  className="flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50/70 p-3 text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-900">
                      {n.providerName} &larr; {n.customerName} ({n.serviceName})
                    </div>
                    <div className="mt-0.5 text-rose-800">
                      Attempt #{n.attempts}: {n.error}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={busyAction !== null}
                    onClick={() => void retryNotification(n.assignmentId)}
                    className="shrink-0 rounded bg-white px-2.5 py-1 font-semibold text-slate-800 ring-1 ring-rose-300 hover:bg-rose-100 disabled:opacity-50"
                  >
                    Retry
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Payment Event Audit History */}
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-base font-bold text-slate-900">
          6. Payment Webhook Event History
        </h2>
        {!overview?.paymentEvents.length ? (
          <p className="mt-3 text-sm text-slate-500">
            No webhook events recorded yet.
          </p>
        ) : (
          <div className="mt-3 overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 font-semibold uppercase tracking-wide text-slate-500">
                  <th className="pb-2 pr-3">Event ID</th>
                  <th className="pb-2 pr-3">Provider</th>
                  <th className="pb-2 pr-3">Type</th>
                  <th className="pb-2 pr-3">Signature</th>
                  <th className="pb-2 pr-3">Outcome</th>
                  <th className="pb-2 pr-3">Reason</th>
                  <th className="pb-2">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {overview.paymentEvents.map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-2 pr-3 font-mono text-[11px] text-slate-700">
                      {ev.eventId}
                    </td>
                    <td className="py-2 pr-3">{ev.providerName ?? "—"}</td>
                    <td className="py-2 pr-3 font-mono">{ev.eventType}</td>
                    <td className="py-2 pr-3">
                      <span
                        className={`rounded px-1.5 py-0.5 font-semibold ${
                          ev.signatureValid
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-rose-50 text-rose-700"
                        }`}
                      >
                        {ev.signatureValid ? "Valid" : "Invalid"}
                      </span>
                    </td>
                    <td className="py-2 pr-3">
                      <span
                        className={`rounded px-1.5 py-0.5 font-semibold ${
                          ev.status === "PROCESSED"
                            ? "bg-emerald-100 text-emerald-800"
                            : ev.status === "DUPLICATE"
                              ? "bg-slate-200 text-slate-800"
                              : ev.status === "FAILED_PAYMENT"
                                ? "bg-amber-100 text-amber-800"
                                : "bg-rose-100 text-rose-800"
                        }`}
                      >
                        {ev.status}
                      </span>
                    </td>
                    <td className="max-w-xs py-2 pr-3 text-slate-600">
                      {ev.reason}
                    </td>
                    <td className="whitespace-nowrap py-2 text-slate-500">
                      {new Date(ev.processedAt).toLocaleString("en-IN")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
