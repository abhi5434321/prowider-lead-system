import Link from "next/link";
import {
  ArrowRight,
  Database,
  FilePlus2,
  FlaskConical,
  LayoutDashboard,
  Lock,
  Radio,
  ShieldCheck,
} from "lucide-react";

const RULES = [
  {
    service: "Service 1",
    mandatory: "Provider 1",
    rotating: "Providers 2, 3, 4 (pick 2)",
    note: "Home Shifting & Full-Service Relocation",
  },
  {
    service: "Service 2",
    mandatory: "Provider 5",
    rotating: "Providers 6, 7, 8 (pick 2)",
    note: "Commercial & Office Moving",
  },
  {
    service: "Service 3",
    mandatory: "Providers 1 & 4",
    rotating: "Providers 2, 3, 5, 6, 7, 8 (pick 1)",
    note: "Packing, Storage & Vehicle Transport",
  },
];

export default function HomePage() {
  return (
    <div className="space-y-10">
      <section className="rounded-2xl border border-slate-200 bg-white p-8 shadow-sm sm:p-10">
        <div className="max-w-3xl space-y-4">
          <div className="inline-flex items-center gap-2 rounded-full bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-700">
            <Radio className="h-3.5 w-3.5" />
            Live PostgreSQL + SSE Lead Distribution
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
            Lead Generation &amp; Automatic Distribution System
          </h1>
          <p className="text-base leading-relaxed text-slate-600">
            Submit customer enquiries and watch Prowider atomically allocate
            each lead to exactly three eligible service providers using
            mandatory rules, persistent round-robin rotation, row-level locking,
            monthly quotas, and real-time dashboard updates.
          </p>
          <div className="flex flex-wrap gap-3 pt-2">
            <Link
              href="/request-service"
              className="inline-flex items-center gap-2 rounded-lg bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-indigo-700"
            >
              <FilePlus2 className="h-4 w-4" />
              Submit Enquiry
              <ArrowRight className="h-4 w-4" />
            </Link>
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-5 py-2.5 text-sm font-semibold text-slate-800 transition hover:bg-slate-50"
            >
              <LayoutDashboard className="h-4 w-4" />
              Open Provider Dashboard
            </Link>
            <Link
              href="/test-tools"
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-slate-50 px-5 py-2.5 text-sm font-semibold text-slate-800 transition hover:bg-slate-100"
            >
              <FlaskConical className="h-4 w-4" />
              Test Tools (Protected)
            </Link>
          </div>
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="text-lg font-semibold text-slate-900">
          Configured Allocation Rules (3 Providers per Lead)
        </h2>
        <div className="grid gap-4 md:grid-cols-3">
          {RULES.map((rule) => (
            <div
              key={rule.service}
              className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm"
            >
              <div className="text-base font-semibold text-slate-900">
                {rule.service}
              </div>
              <p className="mt-1 text-xs text-slate-500">{rule.note}</p>
              <dl className="mt-4 space-y-2 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <dt className="text-slate-500">Mandatory</dt>
                  <dd className="rounded bg-amber-50 px-2 py-0.5 font-medium text-amber-800">
                    {rule.mandatory}
                  </dd>
                </div>
                <div className="flex items-start justify-between gap-2">
                  <dt className="text-slate-500">Rotating</dt>
                  <dd className="text-right font-medium text-slate-800">
                    {rule.rotating}
                  </dd>
                </div>
                <div className="flex items-start justify-between gap-2 border-t border-slate-100 pt-2">
                  <dt className="text-slate-500">Quota</dt>
                  <dd className="font-medium text-slate-800">
                    10 leads / month each
                  </dd>
                </div>
              </dl>
            </div>
          ))}
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <Database className="h-5 w-5 text-indigo-600" />
          <h3 className="mt-3 text-sm font-semibold text-slate-900">
            Atomic Transactions &amp; Locking
          </h3>
          <p className="mt-1 text-sm text-slate-600">
            PostgreSQL unique constraints, sorted{" "}
            <code className="rounded bg-slate-100 px-1 text-xs">
              FOR UPDATE
            </code>{" "}
            row locks, and quota CHECK constraints guarantee zero duplicates or
            over-allocation under simultaneous requests.
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <ShieldCheck className="h-5 w-5 text-emerald-600" />
          <h3 className="mt-3 text-sm font-semibold text-slate-900">
            Secure Idempotent Webhooks
          </h3>
          <p className="mt-1 text-sm text-slate-600">
            Constant-time HMAC-SHA256 signature verification and database
            idempotency keys ensure duplicate or spoofed payment webhooks never
            reset quotas twice.
          </p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-5">
          <Lock className="h-5 w-5 text-amber-600" />
          <h3 className="mt-3 text-sm font-semibold text-slate-900">
            Fault-Tolerant Notifications
          </h3>
          <p className="mt-1 text-sm text-slate-600">
            Email dispatch runs post-commit so failed notifications never lose
            leads, with full retry recovery that never creates duplicate
            assignments.
          </p>
        </div>
      </section>
    </div>
  );
}
