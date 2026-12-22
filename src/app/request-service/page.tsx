import { EnquiryForm } from "@/components/EnquiryForm";

export const dynamic = "force-dynamic";

const DEFAULT_SERVICES = [
  {
    id: 1,
    name: "Service 1",
    description:
      "Home Shifting & Full-Service Relocation (Mandatory: P1; Rotating: P2, P3, P4)",
  },
  {
    id: 2,
    name: "Service 2",
    description:
      "Commercial & Office Moving (Mandatory: P5; Rotating: P6, P7, P8)",
  },
  {
    id: 3,
    name: "Service 3",
    description:
      "Packing, Storage & Vehicle Transport (Mandatory: P1, P4; Rotating: P2, P3, P5, P6, P7, P8)",
  },
];

export default async function RequestServicePage() {
  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="space-y-1.5">
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Request a Service
        </h1>
        <p className="text-sm text-slate-600">
          Submit your requirement below. Our system automatically selects and
          notifies three eligible service providers based on predefined rules
          and monthly quotas.
        </p>
      </div>
      <EnquiryForm services={DEFAULT_SERVICES} />
    </div>
  );
}
