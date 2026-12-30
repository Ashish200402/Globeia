# PaperTrail — Order Tracking App

Globeia engineering internship take-home task built with **Next.js (App Router, React 19)**, **strict TypeScript**, **PostgreSQL (Neon) + Prisma ORM**, **Redis (Upstash, `ioredis`)**, and **Vitest**.

> **Live Demo (No Local Setup Needed):** **https://globeia-ynol.vercel.app/**  
> Everything is deployed and seeded with the exact 12 orders from the task specification. You can review every feature, edge case, and API endpoint directly in the browser below.
>
> **Reference Date (`TODAY`):** `2027-01-11` (Monday, 11 January 2027) — configured in one place ([src/lib/config.ts](src/lib/config.ts)) via `APP_TODAY`.

---

## Try It Live (60-Second Reviewer Guide)

| What to Check | Live Link | What to Expect |
|---|---|---|
| **Operations Queue & Filters** | [globeia-ynol.vercel.app](https://globeia-ynol.vercel.app/) | 12 orders (4 Late, 4 At Risk, 3 On Track, 1 Delivered, 2 On Hold). Click summary cards or dropdowns to filter by stage and risk status. |
| **Part 2: Today's Top 10** | [Open `/` → **Today's Top 10** tab](https://globeia-ynol.vercel.app/) | Excludes `DELIVERED`, ranks open orders deterministically with score breakdown (`SLA / Needed-by / Stale / Actionability`) and 1-line **Why Picked** reason. |
| **Saturday Start (`PT-1006`)** | [/orders/PT-1006](https://globeia-ynol.vercel.app/orders/PT-1006) | Received Sat `2027-01-02` → SLA Day 1 is Mon `2027-01-04` → Due `2027-01-15` (`ON_TRACK`). |
| **Possible Duplicates (`PT-1007` & `PT-1008`)** | [/orders/PT-1007](https://globeia-ynol.vercel.app/orders/PT-1007) | Identical Priya Nair submissions both kept in PostgreSQL with cross-linked duplicate warning flags. |
| **Missing Hold Reason (`PT-1009`)** | [/orders/PT-1009](https://globeia-ynol.vercel.app/orders/PT-1009) | Seeded `ON_HOLD` with `holdReason: null` — preserved as-is and flagged; new holds strictly require a reason. |
| **Stage Transitions & History** | [/orders/PT-1011](https://globeia-ynol.vercel.app/orders/PT-1011) | Try **Put Order On Hold** with a blank reason (rejected `400`), or enter your name and advance one step forward (atomic `$transaction` + immutable `OrderHistory` + Redis cache invalidation). |
| **Customer Status & Privacy** | [/status](https://globeia-ynol.vercel.app/status) | Enter `PT-1003` + `Mei.Tanaka@Example.com ` (mixed case + trailing space works!). Try `PT-1009` + `owen.clarke@example.com` (safe plain-English hold copy, zero internal leaks). Try a wrong email (generic `Order not found`). |
| **Live PostgreSQL + Redis Health** | [/api/health](https://globeia-ynol.vercel.app/api/health) | Returns `{"status":"ok","databaseEngine":"postgresql","database":"connected","redis":"connected"}`. |
| **Live Redis Cache (`MISS` → `HIT`)** | [/api/orders](https://globeia-ynol.vercel.app/api/orders) | Reload twice and inspect the **`X-Cache`** response header in DevTools (`MISS` then `HIT`, 60s TTL; auto-invalidated on valid transitions). |

*(Note: All links above point to the live Vercel deployment backed by Neon PostgreSQL in `ap-southeast-1` and Upstash Redis — no local database or setup is required to evaluate the app. The very first request after idle may take a couple of seconds for a serverless cold start.)*

---

## Automated Verification Summary

Tested end-to-end against **live Neon PostgreSQL** (isolated schemas `test_integration` and `test_redis`, auto-dropped after each run) and **Upstash Redis**:

- **`npx tsc --noEmit`:** 0 TypeScript errors (`strict: true`, `noUncheckedIndexedAccess: true`)
- **`npm run test`:** **8/8 test files, 46/46 tests passed**
  - Working-day & SLA boundary math (`+0`, `+1`, `+2`, `+3` working days, Fri→Mon, Sat `PT-1006`, `ON_HOLD` ticking) — `11 tests`
  - State-machine transition rules (`OrderStateMachine`) — `12 tests`
  - Part 2 priority scorer & cap/exclusion rules — `3 tests`
  - OOP contracts (custom `PriorityRule` extension, typed error hierarchy) — `3 tests`
  - Customer view privacy sanitizer & email normalization — `3 tests`
  - Redis caching (`MISS` → `HIT`), `SCAN` invalidation, `ECONNREFUSED` fallback & rate limiter — `5 tests`
  - Direct HTTP API route handlers (`200` / `400` / `404` / `409` + zero DB mutation on invalid calls) — `5 tests`
  - Idempotent seed, exact 12-order SLA verification, `$transaction` atomicity & `PT-1009` resume — `4 tests`
- **`npx next build`:** clean production build, 0 warnings, 0 errors

---

## Architecture & Design Patterns

Clean separation between **UI components**, **HTTP API routes**, **application services**, and **pure OOP domain modules**:

```mermaid
flowchart LR
  UI["React UI / API Routes<br/>(src/app, src/components)"] --> SVC["OrderService (DI)<br/>(src/lib/orders-service.ts)"]
  SVC --> SM["OrderStateMachine<br/>(src/lib/transitions.ts)"]
  SVC --> PS["PriorityScorer + Rules<br/>(src/lib/priority.ts)"]
  SVC --> CV["Customer Projection<br/>(src/lib/customer-view.ts)"]
  SVC --> DB["Neon PostgreSQL + Prisma<br/>($transaction + OrderHistory)"]
  SVC --> RD["Upstash Redis Cache & Rate Limit<br/>(fail-fast fallback)"]
```

| Principle / Pattern | Where Used | Why It Matters |
|---|---|---|
| **State Machine (Encapsulation)** | `OrderStateMachine` in [transitions.ts](src/lib/transitions.ts) | Single authoritative place enforcing forward-only moves, terminal `DELIVERED`, required `holdReason`, strict `heldFrom` resume, and `actorName`. |
| **Strategy Pattern (OCP)** | `PriorityRule` + `PriorityScorer` in [priority.ts](src/lib/priority.ts) | Composes `SlaUrgencyRule`, `NeededByUrgencyRule`, `StaleStageRule`, `ActionabilityRule`, and `DuplicateNoticeRule`. Adding a new factor (e.g., VIP tier) means adding one class without editing existing rules. |
| **Dependency Injection (DIP)** | `OrderService` in [orders-service.ts](src/lib/orders-service.ts) | Injects `db`, `redis`, `stateMachine`, `priorityScorer`, and `todayProvider` for clean, isolated unit and integration testing. |
| **Typed Error Hierarchy** | `ServiceError` → `ValidationError` (400), `NotFoundError` (404), `ConflictError` (409) in [errors.ts](src/lib/errors.ts) | Maps domain failures cleanly to HTTP status codes with zero raw stack leaks. |
| **Single Source of Truth (DRY)** | `filterOrders` reused in UI + API; `normalizeEmail`/`normalizeReference` reused in seed + service | Eliminates drift between seeding, server validation, and client filtering. |
| **Atomic Persistence + Cache Invalidation** | `prisma.$transaction` + optimistic `updateMany` + post-commit `SCAN`/`DEL` | Prevents race conditions, guarantees zero history rows on rejected `400`/`409` calls, and prevents stale cached reads after commits. |

---

## API Routes

| Method & Path | Purpose | Notable Behavior |
|---|---|---|
| [`GET /api/orders?stage=&risk=`](https://globeia-ynol.vercel.app/api/orders) | Ops queue, summary counts & Top 10 | Validated filters (`400` on invalid); Redis cached (`X-Cache: HIT\|MISS\|BYPASS`, 60s TTL) |
| [`GET /api/orders/:reference`](https://globeia-ynol.vercel.app/api/orders/PT-1006) | Order detail + immutable history | Case-insensitive reference lookup; `404` if missing |
| `POST /api/orders/:reference/transition` | `ADVANCE`, `HOLD`, or `RESUME` | Server-enforced rules; `400`/`404`/`409` on violations; atomic `$transaction`; invalidates cache on commit |
| `POST /api/status` | Customer status lookup | `POST` keeps email out of URL logs; rate-limited (`20/60s/IP`, `429` + `Retry-After`); generic `404` prevents enumeration |
| [`GET /api/health`](https://globeia-ynol.vercel.app/api/health) | Dependency check | Returns `{ status, databaseEngine: "postgresql", database, redis }` |

*(Test direct server-side rule enforcement against the live API with any HTTP client, e.g. `POST https://globeia-ynol.vercel.app/api/orders/PT-1005/transition` with `{"action":"HOLD","actorName":"Reviewer","holdReason":"Test"}` → returns `409 Conflict` and leaves the database unchanged.)*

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

## Optional: Run Locally (3 Commands)

Not required for review since the live deployment above is fully functional, but if you want to run locally:

```bash
npm install
npx prisma migrate deploy && npx tsx prisma/seed.ts
npm run dev
```

*(Configure `.env` from `.env.example` with a PostgreSQL `DATABASE_URL`. Optional: run `docker compose up -d` for local PostgreSQL + Redis, or omit `REDIS_URL` for automatic in-memory fallback. Run `npm run test` to execute all 46 tests.)*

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
