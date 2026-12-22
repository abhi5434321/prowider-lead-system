# Prowider — Lead Generation & Automatic Distribution System

A full-stack Next.js (App Router, TypeScript) + PostgreSQL + Prisma application that collects customer service enquiries, atomically distributes each lead to exactly three eligible providers using persistent allocation rules, pushes real-time dashboard updates via Server-Sent Events (SSE), and handles HMAC-verified, idempotent payment webhooks.

---

## Features & Routes

| Route | Access | Purpose |
| --- | --- | --- |
| `/` | Public | Overview and allocation rules summary |
| `/request-service` | Public | Customer enquiry form (starts with no service pre-selected) |
| `/dashboard` | Public | Real-time common dashboard displaying all 8 providers, quotas, search, service filter, pagination, and SSE live updates |
| `/test-tools` | Protected (`TEST_TOOLS_PASSCODE`) | Load test panel (1/10/20 simultaneous leads), webhook simulator, provider active/inactive toggles, pending allocation retry, failed notification retry, and payment event audit log |

---

## Tech Stack

- **Frontend & Backend:** Next.js 15 (App Router, React 19, TypeScript, Tailwind CSS)
- **Database:** PostgreSQL (no SQLite, JSON files, or in-memory storage)
- **ORM:** Prisma 6 with raw SQL `SELECT ... FOR UPDATE` row locking and database-level `CHECK` & `UNIQUE` constraints
- **Validation:** Zod
- **Real-Time Updates:** Server-Sent Events (`GET /api/events`) backed by an in-process event bus **and** a PostgreSQL `system_state.version` monotonic counter for multi-instance / serverless reliability
- **Webhook Security:** Node.js `crypto` HMAC-SHA256 with `timingSafeEqual`

---

## Local Setup & Installation

### 1. Prerequisites
- Node.js 20+ (tested on Node 24)
- PostgreSQL 14+ (local PostgreSQL, Neon, Supabase, Railway, or Render)

### 2. Install Dependencies
```bash
npm install
```

### 3. Configure Environment Variables
Copy `.env.example` to `.env` and fill in your PostgreSQL connection string and secrets:

```bash
cp .env.example .env
```

```env
DATABASE_URL="postgresql://postgres:postgres@localhost:5432/prowider?schema=public"
WEBHOOK_SECRET="replace-with-a-strong-random-webhook-secret"
TEST_TOOLS_PASSCODE="prowider-admin-2026"
SESSION_SECRET="replace-with-a-strong-random-session-secret"
SIMULATE_NOTIFICATION_FAILURES="false"
```

### 4. Run Migrations & Seed Database
```bash
npm run db:generate
npm run db:migrate
npm run db:seed
```

The idempotent seed script inserts:
- **3 Services:** Service 1, Service 2, Service 3
- **8 Providers:** Provider 1 through Provider 8 (each with monthly quota `10`, active)
- **Exact `provider_services` mapping** (mandatory + rotating pool order)
- **`system_state` row** (`dashboard_version = 1`)

### 5. Start Development Server
```bash
npm run dev
```

Visit `http://localhost:3000`.

### 6. Build for Production
```bash
npm run typecheck
npm run lint
npm run build
npm start
```

---

## Deployment Guide (Vercel + Neon / Supabase PostgreSQL)

1. Provision a PostgreSQL database on [Neon](https://neon.tech) or [Supabase](https://supabase.com) and copy its pooled connection string (`DATABASE_URL`).
2. Push this repository to GitHub.
3. Import the repo into [Vercel](https://vercel.com).
4. Add environment variables in Vercel Project Settings:
   - `DATABASE_URL`
   - `WEBHOOK_SECRET` (generate with `openssl rand -hex 32`)
   - `SESSION_SECRET` (generate with `openssl rand -hex 32`)
   - `TEST_TOOLS_PASSCODE` (choose a strong admin passcode)
5. Deploy! Vercel runs `npm run build` (`prisma generate && next build`).
6. Run the migration and seed against the production database:
   ```bash
   DATABASE_URL="<prod-url>" npm run db:migrate
   DATABASE_URL="<prod-url>" npm run db:seed
   ```
7. Verify `GET /api/health` returns `{ "ok": true, "database": "connected", "services": 3, "providers": 8 }`.

---

## Database Design

| Table | Purpose & Key Constraints |
| --- | --- |
| `services` | Stores Service 1–3 and persistent `rotation_cursor` for fair round-robin allocation that survives restarts. |
| `providers` | Stores Provider 1–8, `is_active`, `subscription_status`, `monthly_quota` (10), `leads_received`, and DB-level `CHECK (leads_received >= 0 AND leads_received <= monthly_quota)`. |
| `provider_services` | Join table defining which services each provider offers, `is_mandatory`, and deterministic `rotation_order`. PK `(provider_id, service_id)`. |
| `leads` | Customer enquiries with **`UNIQUE (mobile_number, service_id)`** (`uq_leads_mobile_service`), `status` (`ASSIGNED` \| `PENDING_ALLOCATION`), and `allocation_reason`. |
| `lead_assignments` | Tracks every provider assignment with **`UNIQUE (lead_id, provider_id)`** (`uq_assignments_lead_provider`), notification status (`PENDING` \| `SENT` \| `FAILED`), attempts, and last error. |
| `subscriptions` | Tracks subscription orders (`PENDING` \| `ACTIVE` \| `FAILED`) with unique `payment_order_id`. |
| `payment_events` | Immutable audit log for every webhook call. Uses unique `idempotency_key` (populated **only** on signature-verified events). |
| `notification_logs` | Audit trail for every email delivery attempt and retry. |
| `system_state` | Holds monotonic `dashboard_version` incremented atomically inside transactions to power cross-instance SSE updates. |

---

## Lead Distribution & Concurrency Strategy

### Allocation Rules
- **Service 1:** Mandatory `Provider 1` + 2 rotating from `[P2, P3, P4]`
- **Service 2:** Mandatory `Provider 5` + 2 rotating from `[P6, P7, P8]`
- **Service 3:** Mandatory `Providers 1 & 4` + 1 rotating from `[P2, P3, P5, P6, P7, P8]`

### How Simultaneous Requests Are Handled Safely
Inside `src/lib/distribution.ts`, every lead submission executes in a single PostgreSQL transaction:
1. Locks the target `services` row with `SELECT ... FOR UPDATE`.
2. Locks all candidate `providers` rows with `SELECT ... FOR UPDATE` ordered by **`id ASC`** — deterministic lock ordering prevents deadlocks even when Service 1 and Service 3 hit shared providers (P1, P4) simultaneously.
3. Inserts the `leads` row; PostgreSQL rejects duplicate `(mobile_number, service_id)` atomically with SQLSTATE `23505` (mapped to HTTP `409 Conflict`).
4. Verifies every mandatory provider is `is_active` and has `leads_received < monthly_quota`. If any mandatory rule fails (or fewer than 3 eligible providers exist), the lead is saved as `PENDING_ALLOCATION` with the exact reason recorded and **0 partial assignments**.
5. Selects remaining rotating providers starting from the persisted `services.rotation_cursor` using circular round-robin.
6. Atomically increments quotas using `UPDATE providers SET leads_received = leads_received + 1 WHERE id = $1 AND is_active = true AND leads_received < monthly_quota` (backed by the DB `CHECK` constraint), persists `rotation_cursor`, inserts exactly 3 `lead_assignments`, and increments `system_state.version`.
7. Sends email notifications **post-commit**. If an email fails, the lead and its 3 assignments remain safely stored, the failure is recorded in `lead_assignments` and `notification_logs`, and retrying updates the existing assignment row without ever creating duplicates.

---

## Webhook Security & Duplicate Event Prevention

- `POST /api/subscribe` **only** creates a `PENDING` subscription record; it never activates subscriptions or resets quotas.
- `POST /api/webhook/payment-success` reads the raw request body and verifies the `x-webhook-signature` header using HMAC-SHA256 (`WEBHOOK_SECRET`) with constant-time `crypto.timingSafeEqual`.
  - Invalid signatures return `401 Unauthorized` and log an audit row with `idempotency_key = NULL` (preventing spoofed requests from poisoning the idempotency key of a legitimate future webhook).
  - Valid webhook events claim `payment_events.idempotency_key = eventId` inside the transaction before mutating state. Concurrent or replayed duplicate events hit the DB unique constraint (`P2002`), log as `DUPLICATE`, and return `200 OK` **without** resetting the quota a second time.
  - Failed payment events (`payment.failed`) mark the subscription `FAILED` and leave the provider quota untouched.
  - Verified `payment.success` events lock the provider row, activate the subscription, and reset `leads_received = 0`, `monthly_quota = 10` (while keeping all historical `lead_assignments` intact for auditability).
- On `/test-tools`, webhook simulation buttons call `/api/test/simulate-webhook` (protected by an HMAC-signed HttpOnly session cookie), which signs payloads server-side so `WEBHOOK_SECRET` is never exposed to the browser.

---

## API Documentation

### Public Endpoints
- `GET /api/health` — Database connectivity and seeded row counts.
- `GET /api/services` — Lists services, mandatory/rotating providers, and persisted `rotationCursor`.
- `POST /api/leads` — Validates and submits a customer enquiry; returns `201` (`ASSIGNED` or `PENDING_ALLOCATION`), `400` (validation error), or `409` (duplicate mobile + service).
- `GET /api/dashboard?search=&serviceId=&page=1&pageSize=5` — Returns all 8 providers, quotas, summary KPIs, and paginated received leads.
- `GET /api/events` — Server-Sent Events stream emitting `connected` and `update` events.
- `POST /api/subscribe` — Creates a `PENDING` subscription order for `{ "providerId": 1 }`.
- `POST /api/webhook/payment-success` — Signed gateway callback (`x-webhook-signature` header required).

### Protected Testing Endpoints (requires `/test-tools` session cookie or `Authorization: Bearer <TEST_TOOLS_PASSCODE>`)
- `GET / POST / DELETE /api/test/auth` — Check, unlock, or lock the testing panel session.
- `GET /api/test/overview` — Provider quotas, cursors, pending allocations, failed notifications, subscriptions, and payment event history.
- `POST /api/test/generate-leads` — Fires 1–30 simultaneous enquiries (`Promise.all`), supporting `serviceMode`, `simulateNotificationFailure`, and `duplicateMobileTest`.
- `POST /api/test/simulate-webhook` — Server-side webhook simulator for `success`, `failed`, `duplicate`, and `invalid_signature`.
- `PATCH /api/test/providers/:id` — Toggle `{ "isActive": true | false }`.
- `POST /api/test/retry-allocation` — Retry one (`{ "leadId": "..." }`) or all pending allocations.
- `POST /api/test/retry-notification` — Retry one (`{ "assignmentId": "..." }`) or all failed email notifications.

---

## Automated Verification Script

Once PostgreSQL is running and seeded, you can run the end-to-end verification suite:

```bash
npx tsx scripts/verify-logic.ts
```
