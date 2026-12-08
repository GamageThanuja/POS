# Changelog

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
