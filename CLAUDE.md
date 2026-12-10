# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

These project rules for the Restaurant POS apply to all work in this repo.

## What this project is

A web-based **restaurant POS** for one outlet (several cashier terminals, waiter tablets and phones, kitchen and bar screens) covering dine-in, takeaway and delivery, the floor plan, kitchen display, billing, cash and shift control, printing through a local print agent and offline billing. It shares PostgreSQL with the future finance and inventory modules and posts balanced journals to them.

- **Specification:** `docs/URS.md` (User Requirements Specification). Its requirement IDs (`FR-ORD-05`, `FR-CSH-10`, `NFR-06` …) are the source of truth. Reference them in code comments, tests and commit messages. The old SRS PDF (`SRS_POS_Platform_v1.1.pdf`, IDs like `POS-12`, `ADM-01`) is **superseded** for the POS.
- **Screens:** `docs/wireframes/` (W1–W26). **Printed layouts:** `docs/printouts/` (P1 bill/KOT/BOT, P2 X/shift/Z).
- **Build plan:** `docs/PROMPT_PHASE1.md`, progress in `TODO.md`.

### Phase 1 scope

In: everything in `docs/PROMPT_PHASE1.md` §1 — PIN login and devices, shifts and cash with X/shift/Z reports, floor plan, staff-side reservations, the order screen, add-ons/combos/courses, dine-in/takeaway/delivery, the kitchen display (KDS is **in scope**), billing and payments, manual discounts and price lists, voids/refunds/reopen, printing via print agent v3, offline cashier terminals, audit log, journal posting at the Z report.

### Phase 2 (branch `phase-2`, `docs/PROMPT_PHASE2.md`, owner decisions in `docs/PHASE2_DECISIONS.md`)

In progress: **QR ordering** (`apps/guest`, P2-6) and the **back office** (`apps/web/src/app/admin`, `/admin`), starting with its login and the table QR cards (`docs/plans/P2-QR.md`). Three parts, three folders: the POS and kitchen screen stay in `apps/web` (`/`, `/kds`), the back office is `/admin` in `apps/web` with its own email + password login (`bo_session`), and guests use `apps/guest` (`/g`) with its own database role `pos_guest`. Still out of scope (hidden, not greyed out): shifts/cash/X/Z/journal (git stash "M3 shifts/cash services WIP", migrations 0008/0009 untouched), print agent v3, reservations and online booking, offline, SMS/email.

Out of Phase 1 (design the data model and APIs so Phase 2 plugs in without rewrites): the back office web area (W13–W26; Phase 1 configuration comes from seed data and `pnpm cli`), QR ordering, the online booking page, coupons, gift cards and loyalty (behind feature flags that are off), inventory recipe deduction (the void "made / not made" flag is stored now).

## Tech stack (do not change without asking)

- **Monorepo:** pnpm workspaces + Turborepo, Node.js 22 LTS, TypeScript `strict` everywhere.
  - `apps/web` – Next.js 15 App Router: the POS, the KDS and the API route handlers. Tailwind CSS, shadcn/ui, TanStack Query, React Hook Form + Zod. `output: "standalone"`. PWA with Serwist.
  - `apps/guest` – Next.js 15 QR ordering app for guests' phones (`basePath: "/g"`, port 3001 under `pnpm dev`), connecting as `pos_guest`. Public route handlers only: the signed table token in the URL is the credential (`@pos/security/qr`), with rate limits and 100 kB bodies.
  - `apps/realtime` – Node Socket.IO service. Listens to PostgreSQL `LISTEN/NOTIFY` and pushes table, order, KDS, approval and print-job events to rooms per outlet, station and device. Print agents connect here too.
  - `apps/worker` – pg-boss worker: notification outbox, scheduled jobs (unaccepted-order and no-show timers), journal posting retries.
  - `apps/print-agent` – local ESC/POS print agent with a local HTTP API on `127.0.0.1:7777`. It is still v2.1; v3 (server link over WebSocket) is the M7 target.
  - `packages/db` – Drizzle ORM schema, SQL migrations, seed, menu import, `pnpm cli`.
  - `packages/core` – pure domain logic, no I/O, 100% unit-test coverage: money, totals engine, splits, change, shift maths, Z aggregation, posting rules, permission/limit checks, ESC/POS document models.
  - `packages/contracts` – Zod schemas and TS types shared by web, realtime, worker and print agent.
  - `packages/ui` – shared touch-first components.
  - `packages/notifications` – SMS and email adapters used by the worker's outbox.
  - `packages/security` – argon2id PIN hashing with a pepper and the HMAC lookup key.
  - `packages/config` – shared tsconfig/ESLint, env schema, pino logger.
- **Database:** local **PostgreSQL 18** in Docker. No Supabase. Access is server-side only through Drizzle, with a **transaction** for every business operation.
- **Auth:** the app's own sessions: PIN login on registered devices, argon2id PIN hashes plus an HMAC lookup key, httpOnly + Secure + SameSite=Strict DB-backed session cookies, CSRF protection on mutations.
- **Realtime:** `apps/realtime` (Socket.IO). Clients reconcile from server state after reconnecting.
- **File storage:** Docker volume mounted at `/data/uploads`.
- **Row Level Security** on every business table as defence in depth: policies on `current_setting('app.tenant_id')`, set with `set_config(..., true)` inside each transaction.
- **POS offline:** PWA, Dexie (IndexedDB) local store, outbox syncing to `/api/sync` with idempotency keys; per-terminal number blocks.
- **Tests:** Vitest, Playwright (multi-context E2E), Chrome DevTools MCP, Lighthouse, autocannon/k6.
- **Deployment:** Docker Compose on one Ubuntu server or on-site mini PC (`db`, `migrate`, `web`, `realtime`, `worker`, `caddy`, `db-backup`). No cloud dependency. Timezone `Asia/Colombo`, currency LKR.

## Commands

pnpm 9 via corepack, Node 22 (`.nvmrc`). Run from the repo root. Turborepo fans `lint`, `typecheck` and `test` out to every workspace.

```bash
pnpm install && pnpm setup:env                 # .env with fresh secrets
docker compose up -d --wait db                 # dev PostgreSQL on 127.0.0.1:5432
pnpm db:migrate && pnpm db:seed                # bootstrap roles, migrate, seed the demo outlet
pnpm dev                                       # web :3000, realtime :4000, worker
pnpm lint && pnpm typecheck && pnpm test       # required before every commit (ESLint is --max-warnings=0)
pnpm format:check                              # CI runs it too
pnpm db:test:up                                # disposable test DB on 127.0.0.1:54329 (needed by DB/realtime tests)
pnpm test:e2e                                  # Playwright against pnpm dev (run pnpm db:migrate first after a new migration)
E2E_BASE_URL=https://localhost pnpm test:e2e   # E2E against the full Docker stack behind Caddy
pnpm check:env                                 # validate .env against the env schema
pnpm db:generate                               # drizzle-kit migration from schema changes
pnpm build                                     # CI also runs format:check, db:migrate, db:seed, build, then E2E
pnpm db:reset -- --force                       # drop and re-create app schemas (dev only)
pnpm cli help                                  # config CLI (menu import, users); needs --by owner/manager + PIN
docker compose up -d --build --wait            # full stack at https://localhost (Caddy); alias pnpm stack:up / stack:down
docker compose exec db-backup sh /usr/local/bin/backup-loop.sh --now   # backup now; restore: scripts/restore.sh backups/<file>.dump
```

One package or one test:

```bash
pnpm --filter @pos/core test                               # core with 100% coverage thresholds
pnpm --filter @pos/core exec vitest run src/pricing/totals.test.ts
pnpm --filter @pos/db exec vitest run src/phase1.test.ts -t "tenant"
pnpm --filter web exec playwright test <file>
```

Integration tests (`packages/db`, `apps/web`, `apps/realtime`) run only when `TEST_DATABASE_URL` is set (it is in `.env`; each `vitest.config` loads the root `.env`). They reset their database through `@pos/db/testing` and run files serially. `packages/db` uses `TEST_DATABASE_URL` itself; web and realtime use sibling databases (`<name>_web`, `<name>_realtime`) so Turborepo can run the suites in parallel. Web route handlers are tested by calling them with real `Request`s through `apps/web/test/client.ts`, which keeps cookies and CSRF like a browser.

E2E specs (`apps/web/e2e`) use `helpers.ts`: device enrolment is rate-limited per address, so each test sets its own `x-forwarded-for` with `ownAddress()`; enter PINs with `typePin()`/`loginWithPin()`, because keys typed before hydration are lost; `watchConsole()` fails a test on unexpected console errors.

## Architecture

- **Request path:** browser → Caddy (one HTTPS origin, `/socket.io/*` to realtime) → `apps/web` route handlers → `@pos/db` (Drizzle over postgres.js). Domain maths is done in `@pos/core` (pure, no I/O); the web and worker only load and persist data and call it.
- **Database roles** (`packages/db/src/bootstrap.ts`): `pos_owner` owns the schema and runs migrations, seed and the CLI; `pos_app` (`DATABASE_URL`) is what web, realtime and worker use. It is not superuser, cannot bypass RLS, and owns only the `pgboss` schema. `pos_guest` (`GUEST_DATABASE_URL`, apps/guest) gets only the grants in migration 0013: the menu, its table's current order (RESTRICTIVE policies on `app.guest_table_id` / `app.guest_order_id`) and inserts into `qr_orders` and `table_calls`; settings only through `guest_setting()`. `ADMIN_DATABASE_URL` / `MIGRATION_DATABASE_URL` / `DATABASE_URL` map to superuser / owner / app.
- **Tenant isolation:** every table with `tenant_id` has a `tenant_isolation` policy on `app_tenant_id()` and is `FORCE`d (so seed and CLI must set the tenant too). Every business transaction must start with `select set_config('app.tenant_id', $tenant, true)`. `devices`, `sessions`, `print_agents` and `outlets` are RLS-enabled but not forced. Lookups made before the tenant is known go through `SECURITY DEFINER` resolvers owned by `pos_owner` (`auth_outlet_directory()`, `auth_device_tenant()`, `auth_session_tenant()`, migration `0006`), which return ids only. Composite `(tenant_id, id)` FKs stop references across tenants, because FK checks bypass RLS (migration `0005`).
- **Migrations** (`packages/db/migrations`): tables come from `drizzle-kit generate` off `src/schema/*`. RLS, grants, triggers (journal balance, immutability, period lock, audit-log protection) and `pg_notify` are hand-written SQL migrations. Read the existing `00xx_*.sql` before adding integrity rules, because many are enforced in the database and not in TypeScript.
- **Realtime:** DB triggers call `pg_notify('pos_events', …)`. `apps/realtime` `LISTEN`s and fans events out to Socket.IO rooms per outlet, station and device. Events carry ids only: the web client (`apps/web/src/lib/use-realtime.ts`) invalidates the TanStack Query keys they touch, refetches everything after a reconnect, and keeps query polling as the fallback. `REALTIME_PUBLIC_URL` is `same-origin` behind Caddy, the realtime service's URL under `pnpm dev`, or unset (polling only).
- **Auth (M2, `apps/web/src/lib/server/auth`):** a browser gets a device first (`pos_device` cookie). Since POS1 it enrols itself as a terminal on the outlet's first counter (`POST /api/devices/enrol`, rate-limited per address); manager-approved pairing is deferred. Users then log in by PIN alone (`pos_session` cookie, bound to that device); there is no clock in. Route handlers use `route()` from `lib/server/http.ts` (error envelope, same-origin JSON guard), `requireSession()` (CSRF on mutations) and `authorize()` (W18 matrix from `role_permissions`; consumes `X-Approval-Token` for manager approvals). Every new API route must be added to `lib/server/route-manifest.ts`, or the authorization-matrix test fails. Write audit rows with `writeAudit()` in the same transaction.
- **POS (POS1, `apps/web/src/lib/server/pos`, `apps/web/src/app/pos`):** order and payment services run in one tenant transaction per request and always reprice from the database (`resolveLines`, `orderTotals` with `@pos/core/pricing`). Orders lock with `lockOrder()` (version check, rule 15); idempotency comes from the client's `clientId` (orders, bills) and line ids. Route handlers call `sessionFor(req, permission)` first, so a role that W18 denies gets a 403 before the body is read; approval-gated actions then call `authorize()` with a binding that matches the screen's W6 payload exactly. Pass id arrays to SQL as `sql.param(ids)`; a bare array expands into `($1, $2)`.
- **Back office and QR (P2-QR):** `/admin` pages and `/api/admin/*` use `requireAdmin()` (`lib/server/admin/session.ts`): owners and managers, email + password (argon2id, 5 failures lock 15 min), `bo_session` cookie + CSRF; route-manifest `auth: "admin"`. Guests only write request rows; staff turn them into rounds (`lib/server/pos/qr.ts`): Approve on the POS for a seating's first QR order, later ones are sent when a POS or kitchen screen loads `/api/pos/qr`, credited to the approving waiter.
- **Background work:** `apps/worker` runs pg-boss jobs (notification outbox, timers, journal-posting retries). Request handlers enqueue and never call providers directly.
- **Shared packages:** `@pos/contracts` holds the Zod wire schemas shared across apps and the print agent. `@pos/config` holds the env schema (`check:env`), the root `.env` loader, the pino logger with redaction, and shared tsconfig/ESLint.
- **Seed:** `packages/db/src/seeds` loads the outlet "Beach Park" (dev PINs are in README). Tests rely on its fixed IDs (e.g. `SEED_TENANT_ID`) and on the wireframe fixtures: W5 totals in `packages/core/src/pricing/fixtures.ts`, W11 tender in `payment/tender.test.ts`.
- **Infra:** Dockerfiles live in each app/package. Caddy and backup config are in `deploy/`.

## Non-negotiable domain rules

1. **Money** is stored as integer minor units (`bigint` cents) plus a currency code. Never use floating point for money. All maths goes through `packages/core/money`.
2. **Quantities** are `numeric(18,3)`.
3. **IDs** are UUIDv7 (`uuidv7()` in PostgreSQL 18; generated on the client for offline records).
4. Every business table has `tenant_id`, `created_at`, `created_by`, `updated_at`, `updated_by`. Master data is archived, never hard-deleted. Foreign keys and check constraints everywhere.
5. **Double-entry accounting:** every journal balances (debits = credits) or the transaction fails (FR-INT-01). Posted journals are **immutable**; corrections are reversing entries.
6. **Journals are posted per business day at the Z report** (FR-INT-02 default). The Z report, its journal and the day close are **one database transaction**. A per-bill posting mode exists behind a setting.
7. **Payments are recorded, not processed.** No gateway, no card capture. Card payments store only the method, the last 4 digits and the approval/reference. Never add fields for a full card number, expiry date or CVV.
8. Every write endpoint a POS can call is **idempotent** (`Idempotency-Key` header or client UUID). A double tap never creates duplicates.
9. **Bill numbers** are sequential per register and never reused, including numbers issued offline from a terminal's reserved block; voided bills keep their number (FR-BIL-13, FR-OFF-03).
10. **Tax rates** are data, not code: effective-dated, inclusive or exclusive, per tenant.
11. **Bill totals order** (URS §9): subtotal → discounts → service charge → taxes → delivery charge → rounding. Owner-approved defaults: tax base = subtotal − discounts + service charge, computed per tax per bill, rounded half-up to the cent; total rounding is a setting (`rounding.incrementMinor`); any rounding is a separate line posted to a Rounding account. The owner turned rounding off on 2026-12-09 (increment 1 cent: bills are charged to the cent). Seed taxes are the owner's rates (2026-12-08): VAT 18% exclusive, service charge 10% on dine-in only.
12. **Audit log:** every sensitive action (login, void, refund, discount, price change, reprint, drawer open, drop, payout, shift open/close, Z report, settings change, approvals) is written to `audit_log` with user, approver, device, time and before/after JSON. The app role has no UPDATE/DELETE on it (FR-RPT-02, -03).
13. **Permissions** are checked on the server for every request, by role and outlet. Manager approvals are single-use tokens bound to the exact action, recording approver and reason (FR-USR-05, -06). Never trust the client.
14. SMS and email go **only through the notification outbox** (`notification_outbox` → worker). Never call a provider from a request handler.
15. **Concurrency:** orders carry a `version` column; a stale write is rejected and the client reloads ("Table changed by Nimal, reloaded"). Never silently overwrite.
16. All times in `Asia/Colombo`; the business day changes only at the Z report (NFR-09, FR-CSH-12).

## Working rules for Claude

- Work milestone by milestone from `TODO.md`; tick `[x]` items as they are done. Don't start the next milestone until the current one's **Definition of Done** passes.
- Before each milestone, write `docs/plans/M<n>.md` (schema, endpoints, screens, tests, decisions). Then implement it.
- Run `pnpm lint && pnpm typecheck && pnpm test` (and `pnpm format:check`, which CI enforces) before every commit. Never commit failing code.
- Small commits, Conventional Commits with requirement IDs, e.g. `feat(order): hold and fire courses [FR-ORD-08]`.
- Write tests first for `packages/core` and posting rules.
- No stubs, fake data paths or TODO comments that hide missing behaviour. Out-of-scope work is listed in the milestone summary.
- **Secrets:** never print, log, commit or hard-code them. They live in `.env` (git-ignored), generated by `pnpm setup:env`. Keep `.env.example` current with placeholders.
- If the URS is ambiguous or conflicts with these rules, stop and ask. Never guess on accounting or tax behaviour. Ask before changing the stack or the Phase 1 scope.
- At the end of each milestone, add a section to `docs/CHANGELOG.md` (what was built, how to test, known gaps) and keep the "Next steps" note at the top of `TODO.md` current.
