"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  Loader2,
  Send,
  LayoutDashboard,
} from "lucide-react";

interface ServiceOption {
  id: number;
  name: string;
  description: string;
}

interface AssignedProviderResult {
  assignmentId: string;
  providerId: number;
  providerName: string;
  isMandatory: boolean;
  notificationStatus: "SENT" | "FAILED" | "PENDING";
}

interface SubmissionSuccess {
  lead: {
    id: string;
    customerName: string;
    mobileNumber: string;
    city: string;
    serviceName: string;
    status: "ASSIGNED" | "PENDING_ALLOCATION";
    allocationReason: string | null;
  };
  assignedProviders: AssignedProviderResult[];
  message: string;
}

export function EnquiryForm({ services }: { services: ServiceOption[] }) {
  const [customerName, setCustomerName] = useState("");
  const [mobileNumber, setMobileNumber] = useState("");
  const [city, setCity] = useState("");
  // Intentionally starts empty so customers visit without any pre-selected service
  const [serviceId, setServiceId] = useState("");
  const [description, setDescription] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string[]>>({});
  const [result, setResult] = useState<SubmissionSuccess | null>(null);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    setErrorCode(null);
    setFieldErrors({});
    setResult(null);

    try {
      const res = await fetch("/api/leads", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customerName,
          mobileNumber,
          city,
          serviceId: serviceId ? Number(serviceId) : 0,
          description,
        }),
      });

      const data = await res.json();

      if (!res.ok) {
        setError(data.error ?? "Failed to submit enquiry.");
        setErrorCode(data.code ?? null);
        if (data.fieldErrors) setFieldErrors(data.fieldErrors);
        return;
      }

      setResult({
        lead: data.lead,
        assignedProviders: data.assignedProviders ?? [],
        message: data.message,
      });

      // Reset form for next submission
      setCustomerName("");
      setMobileNumber("");
      setCity("");
      setServiceId("");
      setDescription("");
    } catch {
      setError("Network error. Please check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleSubmit}
        noValidate
        className="space-y-5 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8"
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <label
              htmlFor="customerName"
              className="mb-1.5 block text-sm font-medium text-slate-700"
            >
              Customer Name <span className="text-rose-500">*</span>
            </label>
            <input
              id="customerName"
              type="text"
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="e.g., Rahul Sharma"
              required
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 shadow-xs outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
            />
            {fieldErrors.customerName?.[0] && (
              <p className="mt-1 text-xs text-rose-600">
                {fieldErrors.customerName[0]}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="mobileNumber"
              className="mb-1.5 block text-sm font-medium text-slate-700"
            >
              Mobile Number <span className="text-rose-500">*</span>
            </label>
            <input
              id="mobileNumber"
              type="tel"
              value={mobileNumber}
              onChange={(e) => setMobileNumber(e.target.value)}
              placeholder="e.g., 9999999999"
              required
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 shadow-xs outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
            />
            <p className="mt-1 text-xs text-slate-500">
              10-digit mobile. Same number may enquire for different services,
              but not the same service twice.
            </p>
            {fieldErrors.mobileNumber?.[0] && (
              <p className="mt-1 text-xs text-rose-600">
                {fieldErrors.mobileNumber[0]}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="city"
              className="mb-1.5 block text-sm font-medium text-slate-700"
            >
              City <span className="text-rose-500">*</span>
            </label>
            <input
              id="city"
              type="text"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder="e.g., Bengaluru"
              required
              className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 shadow-xs outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
            />
            {fieldErrors.city?.[0] && (
              <p className="mt-1 text-xs text-rose-600">
                {fieldErrors.city[0]}
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="serviceId"
              className="mb-1.5 block text-sm font-medium text-slate-700"
            >
              Service Type <span className="text-rose-500">*</span>
            </label>
            <select
              id="serviceId"
              value={serviceId}
              onChange={(e) => setServiceId(e.target.value)}
              required
              className="w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 shadow-xs outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
            >
              <option value="">-- Select a service --</option>
              {services.map((svc) => (
                <option key={svc.id} value={svc.id}>
                  {svc.name}
                </option>
              ))}
            </select>
            {serviceId && (
              <p className="mt-1 text-xs text-slate-500">
                {services.find((s) => String(s.id) === serviceId)?.description}
              </p>
            )}
            {fieldErrors.serviceId?.[0] && (
              <p className="mt-1 text-xs text-rose-600">
                {fieldErrors.serviceId[0]}
              </p>
            )}
          </div>
        </div>

        <div>
          <label
            htmlFor="description"
            className="mb-1.5 block text-sm font-medium text-slate-700"
          >
            Description of Requirement <span className="text-rose-500">*</span>
          </label>
          <textarea
            id="description"
            rows={4}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe what you need (e.g., 2BHK home relocation within city next weekend, packing materials required)..."
            required
            className="w-full rounded-lg border border-slate-300 px-3.5 py-2.5 text-sm text-slate-900 shadow-xs outline-none transition focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
          />
          {fieldErrors.description?.[0] && (
            <p className="mt-1 text-xs text-rose-600">
              {fieldErrors.description[0]}
            </p>
          )}
        </div>

        {error && (
          <div
            role="alert"
            className={`flex items-start gap-2.5 rounded-xl border p-4 text-sm ${
              errorCode === "DUPLICATE_LEAD"
                ? "border-amber-200 bg-amber-50 text-amber-900"
                : "border-rose-200 bg-rose-50 text-rose-900"
            }`}
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <p className="font-semibold">
                {errorCode === "DUPLICATE_LEAD"
                  ? "Duplicate Enquiry Blocked"
                  : "Unable to Submit Enquiry"}
              </p>
              <p className="mt-0.5 opacity-90">{error}</p>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-xs text-slate-500">
            Valid enquiries are saved in PostgreSQL and automatically routed to
            3 eligible providers.
          </p>
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Submitting...
              </>
            ) : (
              <>
                <Send className="h-4 w-4" />
                Submit Enquiry
              </>
            )}
          </button>
        </div>
      </form>

      {result && (
        <div
          className={`rounded-2xl border p-6 shadow-sm ${
            result.lead.status === "ASSIGNED"
              ? "border-emerald-200 bg-emerald-50 text-emerald-950"
              : "border-amber-200 bg-amber-50 text-amber-950"
          }`}
        >
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              {result.lead.status === "ASSIGNED" ? (
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" />
              ) : (
                <Clock className="mt-0.5 h-5 w-5 shrink-0 text-amber-600" />
              )}
              <div>
                <h3 className="text-base font-semibold">
                  {result.lead.status === "ASSIGNED"
                    ? "Enquiry Submitted & Distributed"
                    : "Enquiry Saved — Pending Allocation"}
                </h3>
                <p className="mt-1 text-sm opacity-90">{result.message}</p>
              </div>
            </div>
            <Link
              href="/dashboard"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 shadow-xs ring-1 ring-slate-200 hover:bg-slate-50"
            >
              <LayoutDashboard className="h-3.5 w-3.5" />
              View Dashboard
            </Link>
          </div>

          {result.assignedProviders.length > 0 && (
            <div className="mt-4 grid gap-2 sm:grid-cols-3">
              {result.assignedProviders.map((p) => (
                <div
                  key={p.assignmentId}
                  className="rounded-lg bg-white/90 px-3.5 py-2.5 text-sm shadow-xs ring-1 ring-emerald-200"
                >
                  <div className="font-semibold text-slate-900">
                    {p.providerName}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
                    <span
                      className={`rounded px-1.5 py-0.5 font-medium ${
                        p.isMandatory
                          ? "bg-amber-100 text-amber-800"
                          : "bg-indigo-100 text-indigo-700"
                      }`}
                    >
                      {p.isMandatory ? "Mandatory" : "Rotating"}
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 font-medium ${
                        p.notificationStatus === "SENT"
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-rose-100 text-rose-800"
                      }`}
                    >
                      Email: {p.notificationStatus}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}

          {result.lead.status === "PENDING_ALLOCATION" &&
            result.lead.allocationReason && (
              <div className="mt-3 rounded-lg bg-white/80 px-3.5 py-2 text-xs text-amber-900 ring-1 ring-amber-200">
                <strong>Recorded Reason:</strong> {result.lead.allocationReason}
              </div>
            )}
        </div>
      )}
    </div>
  );
}
