# PaperTrail — Order Tracking App

Globeia engineering internship take-home task built with **Next.js (App Router, React 19)**, **strict TypeScript**, **PostgreSQL + Prisma ORM**, **Redis (`ioredis`)**, and **Vitest**.

- **Live Demo:** https://globeia-ynol.vercel.app/
- **Customer Status Lookup:** https://globeia-ynol.vercel.app/status
- **Health Check (PostgreSQL + Redis):** https://globeia-ynol.vercel.app/api/health

> **Reference Date (`TODAY`):** `2027-01-11` (Monday, 11 January 2027) — configured in one place ([src/lib/config.ts](src/lib/config.ts)) via optional `APP_TODAY`.

---

## Quick Start (3 Commands)

Ensure PostgreSQL is running (or run `docker compose up -d` for both PostgreSQL and Redis) and configure `.env` from `.env.example`, then:

```bash
npm install
npx prisma migrate deploy && npx tsx prisma/seed.ts
npm run dev
```

Run tests and checks:

```bash
npm run test        # Vitest unit, OOP, API route, Redis & PostgreSQL integration tests
npx tsc --noEmit    # Strict TypeScript typecheck
npm run build       # Prisma generate + production Next.js build
```

| URL | Description |
|---|---|
| `http://localhost:3000/` | Operations queue, SLA filters, edge-case flags & **Today's Top 10** tab |
| `http://localhost:3000/orders/PT-1001` | Order detail, transition actions & immutable audit history |
| `http://localhost:3000/status` | Privacy-safe customer status lookup (reference + email) |
| `http://localhost:3000/api/health` | Live PostgreSQL & Redis connection status |

### Environment Variables (`.env.example`)

- `DATABASE_URL` — PostgreSQL URL, e.g. `postgresql://postgres:YOUR_PASSWORD@localhost:5432/PaperTrail?schema=public`
- `APP_TODAY` — optional `YYYY-MM-DD` override (defaults to `"2027-01-11"`)
- `REDIS_URL` — optional Redis URL (Upstash `rediss://...` or local `redis://127.0.0.1:6379`). When unset or unreachable, the app falls back gracefully to PostgreSQL reads and an in-memory rate limiter.

---

## Architecture & Design Patterns

Clean separation between **UI components**, **HTTP API routes**, **application services**, and **pure OOP domain modules**:

```mermaid
flowchart LR
  UI["React UI / API Routes<br/>(src/app, src/components)"] --> SVC["OrderService (DI)<br/>(src/lib/orders-service.ts)"]
  SVC --> SM["OrderStateMachine<br/>(src/lib/transitions.ts)"]
  SVC --> PS["PriorityScorer + Rules<br/>(src/lib/priority.ts)"]
  SVC --> CV["Customer Projection<br/>(src/lib/customer-view.ts)"]
  SVC --> DB["PostgreSQL + Prisma<br/>($transaction + OrderHistory)"]
  SVC --> RD["Redis Cache & Rate Limit<br/>(fail-fast fallback)"]
```

| Principle / Pattern | Where Used | Why It Matters |
|---|---|---|
| **State Machine (Encapsulation)** | `OrderStateMachine` in [transitions.ts](src/lib/transitions.ts) | Single authoritative place enforcing forward-only moves, terminal `DELIVERED`, required `holdReason`, strict `heldFrom` resume, and `actorName`. |
| **Strategy Pattern (OCP)** | `PriorityRule` + `PriorityScorer` in [priority.ts](src/lib/priority.ts) | Composes `SlaUrgencyRule`, `NeededByUrgencyRule`, `StaleStageRule`, `ActionabilityRule`, and `DuplicateNoticeRule`. Adding a new factor (e.g., VIP tier) means adding one class without editing existing rules. |
| **Dependency Injection (DIP)** | `OrderService` in [orders-service.ts](src/lib/orders-service.ts) | Injects `db`, `redis`, `stateMachine`, `priorityScorer`, and `todayProvider` for clean, isolated unit and integration testing. |
| **Typed Error Hierarchy** | `ServiceError` → `ValidationError` (400), `NotFoundError` (404), `ConflictError` (409) in [errors.ts](src/lib/errors.ts) | Maps domain failures cleanly to HTTP status codes with zero raw stack leaks. |
| **Single Source of Truth (DRY)** | `filterOrders` reused in UI + API; `normalizeEmail`/`normalizeReference` reused in seed + service | Eliminates drift between seeding, server validation, and client filtering. |
| **Atomic Persistence + Cache Invalidation** | `prisma.$transaction` + optimistic `updateMany` + post-commit `SCAN`/`DEL` | Prevents race conditions and guarantees zero history rows on rejected `400`/`409` calls and zero stale reads after commits. |

---

## API Routes

| Method & Path | Purpose | Notable Behavior |
|---|---|---|
| `GET /api/orders?stage=&risk=` | Ops queue, summary counts & Top 10 | Validated filters (`400` on invalid); Redis cached (`X-Cache: HIT\|MISS\|BYPASS`, 60s TTL) |
| `GET /api/orders/:reference` | Order detail + immutable history | Case-insensitive reference lookup; `404` if missing |
| `POST /api/orders/:reference/transition` | `ADVANCE`, `HOLD`, or `RESUME` | Server-enforced rules; `400`/`404`/`409` on violations; atomic `$transaction`; invalidates cache on commit |
| `POST /api/status` | Customer status lookup | `POST` keeps email out of URL logs; rate-limited (`20/60s/IP`, `429` + `Retry-After`); generic `404` prevents enumeration |
| `GET /api/health` | Dependency check | Returns `{ status, databaseEngine: "postgresql", database, redis }` |

---

## Choices Made Where Rules or Data Were Unclear

1. **`ON_HOLD` SLA clock keeps ticking (`HOLD_PAUSES_SLA = false`).**
   Held orders continue aging against their original `dueDate` so forgotten or undocumented holds (like `PT-1009`) stay visible as `LATE`/`AT_RISK` instead of silently disappearing.
2. **`PT-1006` (Tom Becker) — Saturday receipt (`2027-01-02`).**
   Working days are Mon–Fri (holidays ignored). Day 1 is the first working day strictly *after* `receivedOn`, so Day 1 is Monday `2027-01-04` and the 10-working-day due date is Friday `2027-01-15` (`ON_TRACK`).
3. **`PT-1003` (Mei Tanaka) — untidy email (`"Mei.Tanaka@Example.com "`).**
   Normalized via `trim().toLowerCase()` on seed and lookup so mixed-case or padded inputs match reliably.
4. **`PT-1007` & `PT-1008` (Priya Nair) — identical submissions.**
   Both records are kept in PostgreSQL (never silently dropped) and flagged as `"Possible duplicate"` in the ops UI with cross-links so the team can verify. Duplicate flags are never exposed to customers.
5. **`PT-1009` (Owen Clarke) — seeded `ON_HOLD` with `holdReason: null`.**
   Preserved as-is on seed and flagged `"Missing hold reason"` in the ops UI and detail banner. All *new* holds strictly require a non-empty trimmed reason (`400`).
6. **Customer privacy (`/status`).**
   Never exposes `actorName`, internal history, raw enums (`DOCS_CHECKED`, `ON_HOLD`), internal `holdReason` text (rewritten to safe plain-English copy), duplicate flags, or sibling orders.
7. **`stageSince` reset on transition.**
   Every valid `ADVANCE`, `HOLD`, or `RESUME` updates `stageSince = TODAY` inside the transaction.

---

## Part 2: "Today's Top 10" Priority Queue

The queue excludes `DELIVERED` orders and deterministically scores every open order across four visible factors (`SLA / Needed-by / Stale / Actionability`):
- **SLA urgency:** Overdue starts at `60 + 10 × daysLate` (cap 10 days); due today `55`, +1 day `42`, +2 days `30`, +3–5 `16`, 6+ `6`.
- **Customer `neededBy`:** Urgent dates add `8–60` points, plus `+12` when `neededBy < dueDate` (e.g., `PT-1007`, `PT-1008`, `PT-1011`).
- **Stale time:** `+2` per working day in `stageSince` (cap `20`), plus `+8` when active 4+ working days.
- **Actionability:** `ISSUED` `+10` (quick delivery), `RECEIVED`/`DOCS_CHECKED` `+4`, undocumented holds `+10`, stale holds (5+ days) `+5`, fresh documented holds `-18` so customer-blocked orders don't crowd out actionable work.

**Where it picks badly:** When duplicates exist (`PT-1007`, `PT-1008`), it spends two of the 10 slots on them before verifying if one is accidental.

**What I'd ask the ops lead first:** Which bottleneck hurts most (authority lag vs. missing customer docs), whether `neededBy` overrides SLA penalties, and whether stages have different owners or effort costs.

---

## Computed Sample Data Reference (`TODAY = 2027-01-11`)

| Ref | Customer | Service | Received | Day 1 | Due Date | WD Left | Stage | SLA Status |
|---|---|---|---|---|---|---:|---|---|
| `PT-1001` | Asha Menon | `POLICE_CERT` (10d) | 2026-12-24 | 2026-12-25 | 2027-01-07 | -2 | `SUBMITTED` | `LATE` |
| `PT-1002` | Daniel Okoro | `APOSTILLE` (7d) | 2026-12-31 | 2027-01-01 | 2027-01-11 | 0 | `DOCS_CHECKED` | `AT_RISK` |
| `PT-1003` | Mei Tanaka | `FINGERPRINT` (3d) | 2027-01-07 | 2027-01-08 | 2027-01-12 | 1 | `RECEIVED` | `AT_RISK` |
| `PT-1004` | Lucas Pereira | `POLICE_CERT` (10d) | 2027-01-04 | 2027-01-05 | 2027-01-18 | 5 | `ON_HOLD` (from `RECEIVED`) | `ON_TRACK` |
| `PT-1005` | Sara Haddad | `APOSTILLE` (7d) | 2026-12-21 | 2026-12-22 | 2026-12-30 | -8 | `DELIVERED` | `DELIVERED` |
| `PT-1006` | Tom Becker | `POLICE_CERT` (10d) | 2027-01-02 (Sat) | 2027-01-04 | 2027-01-15 | 4 | `SUBMITTED` | `ON_TRACK` |
| `PT-1007` | Priya Nair | `FINGERPRINT` (3d) | 2027-01-08 | 2027-01-11 | 2027-01-13 | 2 | `RECEIVED` | `AT_RISK` |
| `PT-1008` | Priya Nair | `FINGERPRINT` (3d) | 2027-01-08 | 2027-01-11 | 2027-01-13 | 2 | `RECEIVED` | `AT_RISK` |
| `PT-1009` | Owen Clarke | `POLICE_CERT` (10d) | 2026-12-23 | 2026-12-24 | 2027-01-06 | -3 | `ON_HOLD` (from `DOCS_CHECKED`) | `LATE` |
| `PT-1010` | Elif Kaya | `APOSTILLE` (7d) | 2026-12-30 | 2026-12-31 | 2027-01-08 | -1 | `ISSUED` | `LATE` |
| `PT-1011` | Noah Fischer | `POLICE_CERT` (10d) | 2027-01-08 | 2027-01-11 | 2027-01-22 | 9 | `RECEIVED` | `ON_TRACK` |
| `PT-1012` | Grace Mwangi | `FINGERPRINT` (3d) | 2027-01-05 | 2027-01-06 | 2027-01-08 | -1 | `DOCS_CHECKED` | `LATE` |

*(Summary: 12 total · 11 open · 4 Late · 4 At Risk · 3 On Track · 1 Delivered · 2 On Hold · 2 Possible duplicates · 1 Missing hold reason.)*

---

## New Tool, AI Usage & Reflection

- **New tools I learned & how I learned them:** I used **Prisma ORM** (with PostgreSQL) and **Redis** (`ioredis` via Upstash) for the first time in a full-stack Next.js app. I learned them by reading the docs and wiring real features end-to-end: relational schema/migrations, atomic `$transaction` updates with optimistic stage checks, response caching with `SCAN`-based invalidation, and fixed-window rate limiting on `/api/status`.
- **What confused me:**
  1. Using `ioredis` with `lazyConnect: true` and `enableOfflineQueue: false` caused commands to fail immediately until adding an explicit `ensureConnected()` helper before commands, and increasing `connectTimeout` for remote Upstash TLS handshakes.
  2. On Windows, running `npx prisma generate` hit an `EPERM` DLL lock while `npm run dev` was still running.
  3. Switching tests from local PostgreSQL to remote Neon caused `npx prisma db push` in `beforeAll` to exceed Vitest's default 10s hook timeout — fixed by applying committed migration SQL directly inside isolated test schemas (`tests/test-db.ts`).
- **How I used AI, what I checked, and what I changed:** I used AI assistance to scaffold the initial Next.js/Prisma/Vitest structure, CSS, and test drafts. I verified the 12 sample orders' SLA calculations against the calendar, ran the test suite and build locally and against Neon + Upstash, and made concrete direction changes: switched the database from SQLite to PostgreSQL (local pgAdmin 4 + Neon for deployment), added Redis caching/rate limiting with graceful fallback, refactored into OOP patterns (`OrderStateMachine`, `PriorityScorer` Strategy, `OrderService` DI), and cleaned up stale SQLite files.
- **What is unfinished / what I'd do next:**
  - Authentication and role-based access control for operations staff (instead of typed `actorName`).
  - Grouping duplicate orders (`PT-1007`, `PT-1008`) in **Today's Top 10** plus a dedicated merge/cancel workflow.
  - Configurable public-holiday calendar and timezone-aware customer notifications (e.g., via BullMQ).
  - Pagination/search for high order volumes and Playwright end-to-end browser tests.
- **Rough time spent:** ~5–6 hours *(update this with your exact total time before submitting)*.
