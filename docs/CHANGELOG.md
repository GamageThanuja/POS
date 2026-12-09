# Changelog

## RET1: Returns, PIN for every void, new theme (2026-12-09)

Owner request (`docs/plans/RET1.md`).

### Built

- **Theme:** the owner's palette #fafafa, #f7f7f7, #dddddd, #a2c3d3, #1e97cc in light and dark modes (`globals.css`, browser theme colour).
- **PIN for every void and return:** voiding a line or an order and returning a bill always open W6. Managers and the owner confirm with their own PIN; cashiers and waiters need a manager's.
- **Returns (More → Return a bill):** find a paid bill, return all of it or chosen items and quantities, choose how the money goes back (default: how it was paid) and why. A manager PIN approves it, and a refund slip prints. Several returns per bill add up to the bill exactly; the delivery charge goes back with the last one.
- **Core:** `@pos/core/refund` `computeRefund()`, and `requiredApproval()` / `canGivePin()` in `@pos/core/auth`. Both at 100% coverage.
- **Database:** migration 0012 (`bill_lines.tax_detail`, `refunds.delivery_minor|card_last4|reference|client_id`).
- **API:** `GET /api/bills`, `GET|POST /api/bills/[id]/returns`.

### How to test

- `pnpm db:migrate`, then `pnpm dev`. Pay a bill as `3333`, then More → Return a bill, pick an item, and approve with `2222`. A manager (`2222`) voiding an order now gets the PIN pop-up too.
- `pnpm test` (includes `returns.test.ts`) and `pnpm test:e2e` (`pos.spec.ts`).

### Known gaps

- Refunds have no shift yet (M3 is parked) and are not on any report until X/Z exist.
- Reopening a paid bill (the other half of POS2 slice E) is not built.
- Bills paid before 0012 that carry more than one tax can't be returned (the seed has one tax, so none exist).
- The delivery charge returning with the last return is our reading of "by share", not yet confirmed by the owner.

## POS1: Simple POS, PIN to payment (2026-12-08)

The owner asked for a simpler start-up and a working POS before M3 continues (`docs/plans/POS1.md`).

### Built

- **PIN only.** `/login` shows the PIN pad and Log in, nothing else. The PIN identifies the user and role, and Log in goes straight to the POS. Clock in/out is removed (the route, the screen and the contracts; `clock_events` stays for later).
- **No pairing.** `POST /api/devices/enrol` makes a browser an active terminal on the outlet's first counter, on its first PIN. This is rate-limited to 10 per address per 10 minutes, so dropping the cookie can't reset the PIN lockout. The pairing routes and the `/device` screen are removed.
- **POS screen (`/`, W5 simplified):**
  - category rail, search, item tiles, add-on picker, and a line editor (quantity, note, remove);
  - live totals from the same `@pos/core` engine the server uses;
  - takeaway, dine-in (table grid by area, guests) and delivery;
  - **Send to kitchen** saves a round and creates one kitchen ticket per station, ready for the KDS;
  - **Open orders**;
  - **Void** a line or the order, with W6 approval;
  - kitchen staff see a "nothing here yet" screen.
- **Payment (W11):**
  - Cash, Card (last 4 digits), LankaQR and Bank (reference), with several methods per bill.
  - Exact and +1,000/+2,000/+5,000 keys come from settings, and the change is computed with `settle()`.
  - One transaction writes the final bill `A-000001` (per register, never reused), its lines and taxes, the payments, the order closure, the freed table and the audit rows. A retry with the same `clientId` returns the same bill.
- **Receipt:** shown on screen and printable at 80 mm from the browser.
- **API:** `GET /api/pos/menu`, `GET /api/pos/tables`, `GET|POST /api/orders`, `GET /api/orders/[id]`, and `POST /api/orders/[id]/lines|void-line|void|pay`, all in the route manifest and the authorization matrix.
- **Core:** `@pos/core/order` (`validateAddons`, `unitPrice`, `quantityToMilli`), tests first, at 100% coverage.

### How to test

- `pnpm db:migrate` (applies 0008/0009), then `pnpm dev`. Open http://localhost:3000 and enter `3333` (cashier), `4444` (waiter, cannot pay) or `2222` (manager).
- `pnpm test`: the web suite includes `lib/server/pos/pos.test.ts`. It covers takeaway and dine-in totals (service charge, VAT, Rs. 1 rounding), change, card plus cash, idempotent create, round and pay, stale versions, add-on rules, sold out, voids with approval, and the waiter refused at payment.
- `pnpm test:e2e`: `e2e/auth.spec.ts` (PIN, roles, lockout, idle lock) and `e2e/pos.spec.ts` (takeaway cash, dine-in add-ons with two rounds and card plus cash, waiter void with manager PIN).

### Known gaps (by owner decision or next milestones)

- **Shifts, X/Z and posting:** the M3 services are parked in `git stash`. Bills have no shift, and the business day opens on the first order and is never closed, because closing it is the Z report's job.
- **Ordering:** combos, open items, price overrides, discounts, splits and pre-bills, course hold and fire, and seats.
- **Tables:** table transfer and merge, and the floor-plan view.
- **Other screens and modes:** the KDS screen, print-agent printing, offline mode, refunds and reopen, tips, and customer-account payments.
- **Devices:** pairing and per-device kinds (every enrolled device is a terminal on Counter 1, so all terminals share bill prefix `A`).
- **Live updates:** open orders and tables refresh every 15 s rather than over the realtime socket.

## M2: Auth and devices (2026-12-08)

### Built

- **Device pairing** (`/device`, prompt §5.2): a new browser registers as a pending device. A manager then approves it on the same screen with their PIN and picks its counter or station. The device token rotates on approval. Pairing is rate-limited per address and capped at 20 waiting devices per outlet. `pnpm cli device:list` / `device:revoke` unpair a lost device and end its sessions.
- **W1 PIN login** (`/login`): argon2id PIN plus the per-outlet HMAC lookup key, with a constant-time miss. 5 wrong PINs on a device lock its PIN pad for 5 minutes; this counts every PIN typed there (login, clock, approvals, pairing) and survives reloads. A PIN set by a manager must be replaced at first login, and PINs stay unique per outlet.
- **Sessions:** stored in the database, bound to the device cookie (a copied session cookie is useless elsewhere), one person per device. They end after the idle time plus a 60 s grace (not on KDS) or after 14 h. CSRF tokens are required on every session mutation. Every mutation must be same-origin JSON.
- **Idle lock** (FR-USR-02): after 2 minutes without a tap the screen returns to the PIN pad.
- **Clock in/out** (FR-USR-07) on the PIN screen, safe against double taps.
- **Permissions** (FR-USR-04): `authorize()` evaluates the tenant's `role_permissions` (W18) on the server for every action. It allows, refuses, asks for approval, or consumes an approval token.
- **Manager approvals** (FR-USR-05, -06; W6):
  - `POST /api/approvals` checks the manager's PIN and role limits;
  - it issues a 2-minute single-use token bound to the exact action (canonical payload hash), the requesting user and the device;
  - `useApproval()` and the W6 dialog run the inline flow.
- **Audit log** (FR-RPT-02) for login, failed login, lockout, logout (manual or idle), PIN change, device registered/approved/refused/revoked, clock in/out, approvals granted and refused.
- **Realtime:** Socket.IO handshakes are authenticated from the same session and device cookies. Rooms come from the device.
- `/status` keeps the M0 system status page.

### How to test

```bash
pnpm db:test:up
pnpm --filter web test        # 57 tests: auth integration + authorization matrix (every route × role)
pnpm --filter realtime test   # handshake accepted/refused cases
pnpm dev && pnpm test:e2e     # pairing, login/lock, lockout, idle lock, clock in/out
E2E_BASE_URL=https://localhost pnpm test:e2e   # the same against the Docker stack
```

By hand: open `https://localhost`, name the device, choose "Cashier terminal" and Counter 1, and approve with the manager PIN 2222. Then log in with 3333.

### Review fixes

Fresh-eyes review (commit e383605):

- **Lockout reset by any correct PIN:** failures now count in a 15-minute window. Only a PIN that grants something refunds its own attempt.
- **"Whose PIN" oracle:** a real PIN that can't approve (W6 or pairing), or the requester's own PIN, gets the same answer as a wrong PIN and counts towards the lockout.
- **Pairing brute force:** per-IP PIN rate limit, plus a per-outlet pause after 10 wrong pairing PINs in 15 minutes, across all pending devices.
- **Parallel guesses:** an attempt is reserved atomically before the argon2 verify, so concurrent requests can't get past the limit.
- **Idle mismatch:** the client sends a heartbeat (at most every 30 s) while the screen is in use.
- **KDS idle exemption:** applies only to the kitchen role on a KDS device, in both web and realtime.
- **Concurrent logins:** the device row is locked, leaving one open session per device.
- **PIN-change race:** a unique violation is answered with `pin_taken`, not a 500.
- **Origin check:** compared with `APP_URL`'s origin; `next dev` may also use its own host.
- **Audit:** `auth.login` carries the session id; replaced and idle-ended sessions are audited as `auth.logout`.
- **Tests:** regression tests #1–#9 are in `auth.test.ts`.

### Known gaps

- The W6 approval dialog has no consumer until M3 (cash drops and payouts), where its E2E test lands. The approval API and token consumption are covered by integration tests.
- The W1 "Printers OK" pill comes with the print agent (M7). A realtime socket of a locked session stays connected until it reconnects. Events carry ids only, so no data leaks.
- Revoking devices is CLI-only until the W21 back office (Phase 2).

## M1: Data and core (2026-12-08)

### Built

- **Schema** (`packages/db/src/schema`, 71 tables): tenancy, devices, sessions, roles and limits, approvals, audit log; floor plan, table links, customers, reservations; menu, add-ons, combos, courses, price lists, effective-dated taxes and tax groups; business days, orders, rounds, lines, kitchen tickets, voids, discounts; bills, bill lines and taxes, payments (last 4 digits only), tips, refunds, shifts, denomination counts, cash movements, X/Z reports, number sequences and offline blocks, idempotency keys; print agents, printers, print jobs (dedupe), notification outbox, settings; chart of accounts, mappings, fiscal periods, journals. UUIDv7 keys, bigint money, CHECK constraints and FKs everywhere.
- **Security migration:** RLS with a tenant policy on every table; append-only tables enforced by grant and trigger; journals must balance at commit and can't post into a locked period; gap-free `app_next_number()` and `app_reserve_numbers()`; `updated_at` triggers; realtime NOTIFY triggers sending ids only.
- **`@pos/core`** (100% covered): totals engine (URS §9 order, owner tax rules, inclusive and exclusive taxes per tax group, exact line shares), bill splits (items with part quantities, equal, by seat; always exact), tendering and change, shift cash maths, X/shift/Z report figures (P2), day journal posting rules (URS §17 plus owner decisions), the W18 permission matrix, numbering and offline blocks, the menu import check (W16).
- **`@pos/contracts`:** typed settings schemas. **`@pos/security`:** argon2id PINs and the per-outlet HMAC lookup key.
- **Seed:** "My Restaurant", 2 registers, Kitchen and Bar, 3 areas with 22 tables, 66-item Sri Lankan menu with add-ons, 3 combos, Standard and Delivery price lists, 8 staff (dev PINs), payment methods, payout categories, printers, settings, placeholder chart of accounts. Idempotent.
- **CLI:** `pnpm cli menu:template | menu:import [--dry-run] | user:list | user:add | user:reset-pin | user:deactivate`.

### Owner decisions applied

- VAT 18% placeholder; W5 fixture 11,552.00, W11 change 303.00 (2026-12-07).
- Tips → Tips payable; delivery → Delivery income; rounding → Rounding; refunds reverse each part; refunds are a separate report line (2026-12-08).

### How to test

```bash
pnpm db:test:up
pnpm --filter @pos/core test        # 219 tests, 100% coverage
pnpm --filter @pos/db test          # 45 integration tests on PostgreSQL 18
pnpm db:migrate && pnpm db:seed     # twice: nothing changes the second time
pnpm cli menu:template menu.xlsx && pnpm cli menu:import menu.xlsx --dry-run
```

### Review fixes

A fresh-eyes review found 2 high and 4 medium issues. All are fixed with regression tests (see `docs/plans/M1.md`, "Review"):

- split-part net invariant
- CLI owner takeover
- case-insensitive item codes
- tenant-scoped foreign keys (172)
- period lock on journal lines
- refund delivery part and sum check
- limits that fail closed

### Known gaps

- No screens or API routes yet (M2+). Realtime still refuses every socket until M2.
- CLI commands for print agents (M7) and force-closing a shift (M3) come with those milestones.

## M0: Foundation, Phase 1 rework (2026-12-08)

Supabase is replaced by a self-hosted Docker stack (see `docs/plans/M0.md` for the decisions).

### Built

- **`CLAUDE.md`** rewritten for Phase 1: local PostgreSQL 18, own session auth, `apps/realtime`, KDS in scope, URS requirement IDs, owner tax decisions, journal posting at the Z report.
- **Docker Compose stack:** `db` (postgres:18.7-alpine, healthcheck, no published port in production), `migrate` (one-shot role bootstrap, migrations and seed), `web`, `realtime`, `worker`, `caddy` (HTTPS, one origin including `/socket.io`), `db-backup` (nightly pg_dump, 30 days) and a `test` profile database. Multi-stage Dockerfiles: non-root, read-only filesystem, HEALTHCHECKs, production dependencies only.
- **`pnpm setup:env`** generates `.env` with 32-byte secrets (mode 0600). It never overwrites existing values, only adds missing keys.
- **Database:** `pos_owner` and `pos_app` roles (no superuser, no BYPASSRLS; the app cannot create objects), database time zone Asia/Colombo, native `uuidv7()`, `app_tenant_id()` for RLS, default privileges, and a `pgboss` schema owned by the app role.
- **`apps/realtime`:** Socket.IO fed by `LISTEN pos_events`. Rooms are per outlet, station and device, derived from the authenticated principal. Payloads are validated with Zod and malformed ones are dropped. Sockets reconnecting after short drops recover missed events. All sockets are refused until M2 adds session auth.
- **`packages/contracts`:** realtime event schema, room routing, payload parser.
- **`apps/web`:** Supabase and back-office shell removed. Added `/api/health` (liveness), `/api/health/ready` (database and realtime, 503 when degraded), a status page, request-id middleware and request-scoped pino loggers.
- **`apps/worker`:** runs on the app role with a heartbeat-file healthcheck and exits on unhandled rejections so Docker restarts it.
- **Security:** Vitest 4 and scoped overrides clear every high and critical `pnpm audit` finding. CI adds `pnpm audit`, gitleaks over the full history, and a job that builds the full Docker stack and checks health over HTTPS.

### How to test

```bash
pnpm install && pnpm setup:env
pnpm db:test:up
pnpm lint && pnpm typecheck && pnpm test                      # 178 tests, core 100% coverage
docker compose up -d --build --wait                           # all services healthy
E2E_BASE_URL=https://localhost pnpm --filter web exec playwright test
docker compose exec db-backup sh /usr/local/bin/backup-loop.sh --now && ls backups/
```

### Known gaps

- No POS screens yet. The start page is a status page until W1 login (M2).
- Realtime rejects every socket until M2 (sessions) and M7 (print-agent tokens).
- The Chrome DevTools MCP server has to be added once by the owner (see `docs/plans/M0.md` §12). Until then, browser checks use Playwright.
- Three moderate `pnpm audit` advisories are left for review in M10.

## M0: Foundation & developer setup, superseded (2026-11-16)

### Built

- **Monorepo:** pnpm workspaces + Turborepo with `apps/web`, `apps/worker` and `packages/{core,db,config,ui,notifications}`. Internal packages are consumed as TypeScript source (no per-package build).
- **Tooling:** strict TypeScript 5.9 (`noUncheckedIndexedAccess`), ESLint 9 flat config (shared, 0-warning policy, bans `parseFloat`, blocks importing the admin Supabase client into client code), Prettier, EditorConfig.
- **`@pos/core`** (100% coverage enforced):
  - `money`: `bigint` minor units + ISO currency, exponent table (LKR 2, JPY 0, KWD 3…), exact decimal parse/format, add/subtract/compare, `multiply`/`divide`/`percentage` with an **explicit** rounding mode (7 modes), `allocate` (largest remainder, exact sum, property-tested), `allocateEvenly`, `roundToIncrement` (cash rounding), JSON-safe serialisation. Floats are rejected as factors.
  - `id`: UUIDv7 generate, validate and read the timestamp.
  - `result`: `Result<T,E>`, `AppError` with codes → HTTP status.
- **`@pos/config`:** Zod env schema (client/server split, fails fast and names missing keys without printing values), root `.env.local` loader, pino logger with forced secret redaction.
- **`@pos/db`:** Drizzle + postgres.js client (`prepare: false` for the Supabase pooler), migration `0000_foundation` (`reporting` schema, SQL `uuid_generate_v7()`), `db:migrate`, `db:seed` (transactional runner, no seed modules yet), `db:reset` (`--force`, refuses in production), shared column helpers (UUIDv7 PK, money, quantity numeric(18,3), audit columns).
- **`apps/web`:** Next.js 15 App Router, Tailwind 4, shadcn/ui components in `@pos/ui`, TanStack Query, React Hook Form + Zod. Supabase clients: browser (publishable key), server (cookie session) and admin (secret key, `server-only`). Middleware session refresh + redirect to `/login`. Authenticated layout with sidebar (Dashboard, POS, Inventory, Purchasing, Finance, Reports, Admin), mobile drawer, skip link, light/dark/system theme. Email + password sign-in/sign-out with open-redirect protection. Baseline security headers.
- **`apps/worker`:** pg-boss 12 boot with graceful shutdown. No jobs registered yet.
- **Docker:** `docker-compose.yml` with Gotenberg (port 3001) and an optional `localdb` profile (Postgres 16 on 54329).
- **CI:** GitHub Actions running format check → lint → typecheck → unit + DB integration tests (Postgres service) → migrate → build → Playwright smoke.

### How to test

```bash
pnpm install
pnpm lint && pnpm typecheck && pnpm test           # 128 core + 5 config + 2 web unit tests
docker compose --profile localdb up -d
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:54329/pos_test pnpm --filter @pos/db test
cp .env.example .env.local   # fill in Supabase values
pnpm check:env && pnpm db:migrate && pnpm dev     # sign in at http://localhost:3000/login with a Supabase Auth user
pnpm test:e2e
```

### Verified locally

- lint, typecheck and unit tests all pass, with `@pos/core` at 100% statements/branches/functions/lines.
- Migration integration tests ran against Postgres 16 in Docker: idempotent, `reporting` schema present, valid time-ordered UUIDv7s.
- `db:migrate`, `db:seed` and `db:reset -- --force` ran against the Docker Postgres. Reset refuses without `--force`.
- `next build` succeeds, and the secret key does not appear in `.next/static`.
- All 4 Playwright smoke tests pass (login render, client validation, redirect with `next`, security headers).
- The worker starts against Postgres and shuts down cleanly on SIGTERM.

### Known gaps / not yet verified

- **Not run against the real Supabase project:** `.env.local` was not present, so `db:migrate` against Supabase and a real sign-in are untested. Run the "How to test" steps once `.env.local` is filled in.
- Module pages (Dashboard, POS…) are labelled landing pages that name the milestone that delivers them.
- `@pos/notifications` is an empty package until M2. Seeds are empty until the M1 schema exists.
- Sign-in is basic email + password. MFA, invites, lockout and the 30-minute idle timeout are M1. A full CSP is M10 (baseline headers only for now).
- CI has not run on GitHub yet (see PR).
