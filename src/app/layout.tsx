import type { Metadata } from "next";
import "./globals.css";
import { Navbar } from "@/components/Navbar";

export const metadata: Metadata = {
  title: "Prowider — Lead Generation & Automatic Distribution System",
  description:
    "Automated lead distribution platform with PostgreSQL transactional safety, round-robin fairness, real-time SSE provider dashboards, and HMAC-verified payment webhooks.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <Navbar />
        <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
          {children}
        </main>
        <footer className="border-t border-slate-200 bg-white py-6 text-center text-xs text-slate-500">
          Prowider Lead Generation &amp; Automatic Distribution System &middot; Next.js + PostgreSQL + Prisma + SSE
        </footer>
      </body>
    </html>
  );
}
