"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  MailCheck,
  MailX,
  RefreshCw,
  Search,
  Wifi,
  WifiOff,
} from "lucide-react";

interface ProviderService {
  id: number;
  name: string;
  isMandatory: boolean;
}

interface ProviderLead {
  assignmentId: string;
  leadId: string;
  customerName: string;
  mobileNumber: string;
  city: string;
  serviceId: number;
  serviceName: string;
  description: string;
  isMandatory: boolean;
  notificationStatus: "SENT" | "FAILED" | "PENDING";
  notificationAttempts: number;
  lastNotificationError: string | null;
  dateReceived: string;
}

interface ProviderCardData {
  id: number;
  name: string;
  email: string;
  isActive: boolean;
  subscriptionStatus: string;
  monthlyQuota: number;
  leadsReceived: number;
  remainingQuota: number;
  allTimeLeadsReceived: number;
  quotaPeriodStart: string;
  services: ProviderService[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
  leads: ProviderLead[];
}

interface DashboardResponse {
  ok: boolean;
  version: string;
  updatedAt: string;
  summary: {
    totalLeads: number;
    assignedLeads: number;
    pendingLeadsCount: number;
    failedNotificationsCount: number;
    totalProviders: number;
    activeProviders: number;
  };
  services: Array<{ id: number; name: string; rotationCursor: number }>;
  providers: ProviderCardData[];
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleString("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function DashboardClient() {
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [serviceId, setServiceId] = useState("");
  const [pageSize, setPageSize] = useState(5);
  const [providerPages, setProviderPages] = useState<Record<number, number>>({});

  const [liveStatus, setLiveStatus] = useState<
    "connected" | "reconnecting" | "connecting"
  >("connecting");
  const [lastLiveEvent, setLastLiveEvent] = useState<string | null>(null);
  const [highlightedProviders, setHighlightedProviders] = useState<Set<number>>(
    new Set()
  );

  const prevCountsRef = useRef<Record<number, number>>({});

  // Debounce search query
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearch(searchInput.trim());
      setProviderPages({});
    }, 300);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const fetchDashboard = useCallback(
    async (opts?: { silent?: boolean }) => {
      if (!opts?.silent) setLoading(true);
      try {
        const params = new URLSearchParams();
        if (search) params.set("search", search);
        if (serviceId) params.set("serviceId", serviceId);
        params.set("pageSize", String(pageSize));
        params.set("page", "1");

        const res = await fetch(`/api/dashboard?${params.toString()}`, {
          cache: "no-store",
        });
        const json = (await res.json()) as DashboardResponse & {
          error?: string;
        };

        if (!res.ok || !json.ok) {
          setError(json.error ?? "Failed to load dashboard.");
          return;
        }

        // Preserve individual provider pagination if user paged past page 1
        const pagedEntries = Object.entries(providerPages).filter(
          ([, p]) => p > 1
        );
        if (pagedEntries.length > 0) {
          const updatedProviders = await Promise.all(
            json.providers.map(async (prov) => {
              const requestedPage = providerPages[prov.id];
              if (!requestedPage || requestedPage <= 1) return prov;
              const pParams = new URLSearchParams(params);
              pParams.set("providerId", String(prov.id));
              pParams.set("page", String(requestedPage));
              const pRes = await fetch(`/api/dashboard?${pParams.toString()}`, {
                cache: "no-store",
              });
              if (!pRes.ok) return prov;
              const pJson = (await pRes.json()) as DashboardResponse;
              return (
                pJson.providers.find((x) => x.id === prov.id) ?? prov
              );
            })
          );
          json.providers = updatedProviders;
        }

        // Detect which providers gained new leads for subtle live highlight
        const newlyUpdated = new Set<number>();
        const prev = prevCountsRef.current;
        const hasBaseline = Object.keys(prev).length > 0;
        for (const p of json.providers) {
          if (hasBaseline && p.allTimeLeadsReceived > (prev[p.id] ?? 0)) {
            newlyUpdated.add(p.id);
          }
          prev[p.id] = p.allTimeLeadsReceived;
        }

        if (newlyUpdated.size > 0) {
          setHighlightedProviders(newlyUpdated);
          setTimeout(() => setHighlightedProviders(new Set()), 2500);
        }

        setData(json);
        setError(null);
      } catch {
        setError("Network error loading dashboard.");
      } finally {
        setLoading(false);
      }
    },
    [search, serviceId, pageSize, providerPages]
  );

  useEffect(() => {
    void fetchDashboard();
  }, [fetchDashboard]);

  // Real-time Server-Sent Events (SSE) subscription + auto-reconnect
  useEffect(() => {
    let source: EventSource | null = null;
    let fallbackTimer: ReturnType<typeof setInterval> | null = null;

    const connect = () => {
      source = new EventSource("/api/events");

      source.addEventListener("connected", () => {
        setLiveStatus("connected");
      });

      source.addEventListener("update", (event) => {
        setLiveStatus("connected");
        try {
          const payload = JSON.parse(event.data) as {
            reason?: string;
            timestamp?: string;
          };
          setLastLiveEvent(
            `${payload.reason?.replaceAll("_", " ") ?? "updated"} @ ${new Date(
              payload.timestamp ?? Date.now()
            ).toLocaleTimeString("en-IN")}`
          );
        } catch {
          setLastLiveEvent(`updated @ ${new Date().toLocaleTimeString("en-IN")}`);
        }
        void fetchDashboard({ silent: true });
      });

      source.onerror = () => {
        setLiveStatus("reconnecting");
      };
    };

    connect();

    // Backup visibility & slow sync (ensures resilience on serverless platforms where SSE resets)
    fallbackTimer = setInterval(() => {
      void fetchDashboard({ silent: true });
    }, 8000);

    return () => {
      source?.close();
      if (fallbackTimer) clearInterval(fallbackTimer);
    };
  }, [fetchDashboard]);

  const handleProviderPage = (providerId: number, nextPage: number) => {
    setProviderPages((prev) => ({ ...prev, [providerId]: nextPage }));
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Provider Dashboard (All 8 Providers)
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Real-time view of provider quotas, services, and distributed leads
            directly from PostgreSQL.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold ${
              liveStatus === "connected"
                ? "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200"
                : "bg-amber-50 text-amber-700 ring-1 ring-amber-200"
            }`}
          >
            {liveStatus === "connected" ? (
              <Wifi className="h-3.5 w-3.5" />
            ) : (
              <WifiOff className="h-3.5 w-3.5" />
            )}
            {liveStatus === "connected"
              ? "Live Updates (SSE)"
              : liveStatus === "reconnecting"
                ? "Reconnecting..."
                : "Connecting..."}
          </div>
          <Link
            href="/request-service"
            target="_blank"
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Open Enquiry Form
            <ExternalLink className="h-3.5 w-3.5" />
          </Link>
          <button
            type="button"
            onClick={() => void fetchDashboard({ silent: true })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Summary Metrics */}
      {data && (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium text-slate-500">Total Leads</div>
            <div className="mt-1 text-2xl font-bold text-slate-900">
              {data.summary.totalLeads}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium text-slate-500">Assigned</div>
            <div className="mt-1 text-2xl font-bold text-emerald-700">
              {data.summary.assignedLeads}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium text-slate-500">
              Pending Allocation
            </div>
            <div className="mt-1 text-2xl font-bold text-amber-600">
              {data.summary.pendingLeadsCount}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium text-slate-500">
              Failed Notifications
            </div>
            <div className="mt-1 text-2xl font-bold text-rose-600">
              {data.summary.failedNotificationsCount}
            </div>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-xs font-medium text-slate-500">
              Active Providers
            </div>
            <div className="mt-1 text-2xl font-bold text-slate-900">
              {data.summary.activeProviders}/{data.summary.totalProviders}
            </div>
          </div>
        </div>
      )}

      {/* Search & Filters */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search leads by customer name, mobile number, city, or requirement..."
            className="w-full rounded-lg border border-slate-300 py-2 pl-9 pr-3 text-sm text-slate-900 outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
          />
        </div>

        <select
          value={serviceId}
          onChange={(e) => {
            setServiceId(e.target.value);
            setProviderPages({});
          }}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500"
        >
          <option value="">All Services</option>
          <option value="1">Service 1</option>
          <option value="2">Service 2</option>
          <option value="3">Service 3</option>
        </select>

        <select
          value={pageSize}
          onChange={(e) => {
            setPageSize(Number(e.target.value));
            setProviderPages({});
          }}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none focus:border-indigo-500"
        >
          <option value={5}>5 / provider</option>
          <option value={10}>10 / provider</option>
          <option value={20}>20 / provider</option>
        </select>
      </div>

      {lastLiveEvent && (
        <div className="text-xs text-slate-500">
          Last real-time event: <span className="font-medium text-slate-700">{lastLiveEvent}</span>
          {data && (
            <span className="ml-3">
              DB version: <code className="rounded bg-slate-100 px-1">v{data.version}</code>
            </span>
          )}
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          {error}
        </div>
      )}

      {loading && !data ? (
        <div className="grid gap-6">
          {[1, 2, 3].map((i) => (
            <div
              key={i}
              className="h-44 animate-pulse rounded-2xl border border-slate-200 bg-white"
            />
          ))}
        </div>
      ) : (
        <div className="space-y-6">
          {data?.providers.map((provider) => {
            const pct =
              provider.monthlyQuota > 0
                ? Math.min(
                    100,
                    Math.round(
                      (provider.leadsReceived / provider.monthlyQuota) * 100
                    )
                  )
                : 0;
            const isHighlighted = highlightedProviders.has(provider.id);

            return (
              <section
                key={provider.id}
                className={`overflow-hidden rounded-2xl border bg-white shadow-sm transition-all duration-500 ${
                  isHighlighted
                    ? "border-emerald-400 ring-2 ring-emerald-200"
                    : "border-slate-200"
                }`}
              >
                {/* Provider Header */}
                <div className="flex flex-col justify-between gap-4 border-b border-slate-100 bg-slate-50/70 p-5 lg:flex-row lg:items-center">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-lg font-bold text-slate-900">
                        {provider.name}
                      </h2>
                      <span
                        className={`rounded-full px-2 py-0.5 text-xs font-semibold ${
                          provider.isActive
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-slate-200 text-slate-700"
                        }`}
                      >
                        {provider.isActive ? "Active" : "Inactive"}
                      </span>
                      <span className="rounded-full bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">
                        Sub: {provider.subscriptionStatus}
                      </span>
                      {isHighlighted && (
                        <span className="rounded-full bg-emerald-600 px-2 py-0.5 text-xs font-semibold text-white">
                          New Lead Received!
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                      <span>{provider.email}</span>
                      <span>&middot;</span>
                      {provider.services.map((svc) => (
                        <span
                          key={svc.id}
                          className={`rounded px-2 py-0.5 font-medium ${
                            svc.isMandatory
                              ? "bg-amber-100 text-amber-800"
                              : "bg-slate-200/80 text-slate-700"
                          }`}
                        >
                          {svc.name} ({svc.isMandatory ? "Mandatory" : "Rotating"})
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Quota Box */}
                  <div className="flex flex-wrap items-center gap-5 rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm">
                    <div>
                      <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                        Monthly Quota
                      </div>
                      <div className="font-bold text-slate-900">
                        {provider.monthlyQuota}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                        Leads Received
                      </div>
                      <div className="font-bold text-indigo-700">
                        {provider.leadsReceived}
                        {provider.allTimeLeadsReceived > provider.leadsReceived && (
                          <span className="ml-1 text-xs font-normal text-slate-500">
                            ({provider.allTimeLeadsReceived} all-time)
                          </span>
                        )}
                      </div>
                    </div>
                    <div>
                      <div className="text-[11px] font-medium uppercase tracking-wide text-slate-500">
                        Remaining
                      </div>
                      <div
                        className={`font-bold ${
                          provider.remainingQuota === 0
                            ? "text-rose-600"
                            : "text-emerald-700"
                        }`}
                      >
                        {provider.remainingQuota}
                      </div>
                    </div>
                    <div className="w-24">
                      <div className="h-2 overflow-hidden rounded-full bg-slate-200">
                        <div
                          className={`h-full transition-all ${
                            pct >= 100
                              ? "bg-rose-500"
                              : pct >= 70
                                ? "bg-amber-500"
                                : "bg-emerald-500"
                          }`}
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="mt-1 text-right text-[10px] text-slate-500">
                        {pct}% used
                      </div>
                    </div>
                  </div>
                </div>

                {/* Received Leads Table */}
                <div className="p-4 sm:p-5">
                  {provider.leads.length === 0 ? (
                    <p className="py-4 text-center text-sm text-slate-500">
                      No leads matching the current filter for {provider.name}.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[780px] text-left text-sm">
                        <thead>
                          <tr className="border-b border-slate-200 text-xs font-semibold uppercase tracking-wide text-slate-500">
                            <th className="pb-2.5 pr-3">Customer</th>
                            <th className="pb-2.5 pr-3">Mobile</th>
                            <th className="pb-2.5 pr-3">City</th>
                            <th className="pb-2.5 pr-3">Service</th>
                            <th className="pb-2.5 pr-3">Description</th>
                            <th className="pb-2.5 pr-3">Email</th>
                            <th className="pb-2.5">Date Received</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {provider.leads.map((lead) => (
                            <tr
                              key={lead.assignmentId}
                              className="align-top hover:bg-slate-50/80"
                            >
                              <td className="py-3 pr-3 font-medium text-slate-900">
                                {lead.customerName}
                              </td>
                              <td className="py-3 pr-3 font-mono text-xs text-slate-700">
                                {lead.mobileNumber}
                              </td>
                              <td className="py-3 pr-3 text-slate-700">
                                {lead.city}
                              </td>
                              <td className="py-3 pr-3">
                                <span className="inline-flex rounded bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-700">
                                  {lead.serviceName}
                                </span>
                                <span
                                  className={`ml-1 inline-flex rounded px-1.5 py-0.5 text-[10px] font-medium ${
                                    lead.isMandatory
                                      ? "bg-amber-50 text-amber-800"
                                      : "bg-slate-100 text-slate-600"
                                  }`}
                                >
                                  {lead.isMandatory ? "M" : "R"}
                                </span>
                              </td>
                              <td className="max-w-xs py-3 pr-3 text-xs text-slate-600">
                                {lead.description}
                              </td>
                              <td className="py-3 pr-3">
                                {lead.notificationStatus === "SENT" ? (
                                  <span className="inline-flex items-center gap-1 rounded bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                                    <MailCheck className="h-3 w-3" />
                                    Sent
                                  </span>
                                ) : lead.notificationStatus === "FAILED" ? (
                                  <span
                                    title={lead.lastNotificationError ?? "Email failed"}
                                    className="inline-flex items-center gap-1 rounded bg-rose-50 px-2 py-0.5 text-xs font-medium text-rose-700"
                                  >
                                    <MailX className="h-3 w-3" />
                                    Failed ({lead.notificationAttempts})
                                  </span>
                                ) : (
                                  <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                                    Pending
                                  </span>
                                )}
                              </td>
                              <td className="whitespace-nowrap py-3 text-xs text-slate-500">
                                {formatDate(lead.dateReceived)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {/* Per-Provider Pagination */}
                  {provider.pagination.totalPages > 1 && (
                    <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-600">
                      <span>
                        Showing page {provider.pagination.page} of{" "}
                        {provider.pagination.totalPages} (
                        {provider.pagination.totalItems} leads)
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={provider.pagination.page <= 1}
                          onClick={() =>
                            handleProviderPage(
                              provider.id,
                              provider.pagination.page - 1
                            )
                          }
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          <ChevronLeft className="h-3.5 w-3.5" />
                          Prev
                        </button>
                        <button
                          type="button"
                          disabled={
                            provider.pagination.page >=
                            provider.pagination.totalPages
                          }
                          onClick={() =>
                            handleProviderPage(
                              provider.id,
                              provider.pagination.page + 1
                            )
                          }
                          className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          Next
                          <ChevronRight className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
