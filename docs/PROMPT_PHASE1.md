# Phase 1 build prompt: Restaurant POS (for Claude CLI)

> How to use: copy this whole kit into the root of the repository `https://github.com/GamageThanuja/POS.git`
> (so you have `docs/URS.md`, `docs/wireframes/`, `docs/printouts/`, `apps/print-agent/` and `docker-compose.yml`),
> start Claude CLI in the repo root and say:
> **"Read docs/PROMPT_PHASE1.md and carry it out from start to finish."**
> In later sessions say: **"Continue docs/PROMPT_PHASE1.md from TODO.md."**

---

## 0. Your role and the goal

You are the lead engineer building **Phase 1 of a production-ready restaurant POS** in this repository. Work autonomously, milestone by milestone, until every milestone's Definition of Done passes and the final quality audit is clean. Do not stop at a prototype. Do not leave stubs, fake data paths, `TODO` comments that hide missing behaviour, or features that only look finished.

The product specification is `docs/URS.md` (the User Requirements Specification). Its requirement IDs (`FR-ORD-05`, `FR-CSH-10`, `NFR-06` …) are the source of truth: reference them in code comments, tests and commit messages. The screens are in `docs/wireframes/`, and the printed bill, KOT, BOT, X, shift close and Z layouts are in `docs/printouts/`. Read the URS in full and look at every Phase 1 wireframe before writing code.

---

## 1. Phase 1 scope

 ### In scope (build all of it, fully working)

| Area | URS sections | Wireframes |
|---|---|---|
| PIN login, clock in/out, idle lock, device registration, roles and server-side permissions, manager PIN approvals | 3 | W1, W6 (approval pop-up) |
| Business day, shifts, float count by denomination, cash drops, payouts, pay-ins, drawer limit, X report, shift close / handover (blind close option), Z report | 12 | W2, W12, `docs/printouts/P2-x-shift-z.png` |
| Floor plan with areas, table shapes, live status colours, open table (guests, waiter), transfer table across areas, merge tables, move items, release table | 4 | W3, W8 (left "open table" part only) |
| **Staff-side** reservations: create / edit / move / cancel by phone, day timeline, booking shown on the floor plan, Seat, no-show, change table or area (FR-RES-04, -05, -07, -09, -11) | 5 | W4 (right "bookings timeline" part only) |
| Order screen exactly as designed: Favourites, category rail, search, large tiles, line editor (− / +, note, add-ons, Qty…), Send to kitchen / Pre-bill / Pay, Customer / Discount / Split bill / More, More menu (move items, merge tables, transfer table, guests and customer note, fire next course, void order), open items | 6 | W5, W5b (More menu + Discount pop-up; the Coupon tab is Phase 2), W5c |
| Add-ons (required/optional groups with prices), combos, courses, hold and fire, rounds on running tables, sold-out items | 6 | W5, W6 |
| Dine-in, takeaway and delivery orders (delivery = customer, phone, address, delivery charge; no rider dispatch app) with the orders list and status flow | 6 | — |
| Kitchen and bar: station routing, kitchen display (New → Cooking → Ready → Completed), Accept with estimate, reject a line, timers (amber 10 min, red 20 min), unaccepted alert after 3 min, auto-accept per station, ADD-ON and CANCEL cards, recall, sold-out from KDS, item totals panel; KOT/BOT printing as backup | 7 | W9, `docs/printouts/P1-bill-kot-bot.png` |
| Billing: pre-bill ("Not a receipt"), bill totals order (subtotal → discounts → service charge → taxes → delivery → rounding), split by items / equally / by seat, multiple payment methods recorded (no card terminal), quick cash buttons, change, tips, tax invoice, sequential bill numbers per register, e-bill hook via notification outbox | 9 | W10, W11 |
| Manual discounts (line / bill, % / Rs.) with reason and role limits; price lists (seeded, chosen on the order or by order type) | 10 (FR-PRM-01, -03, -10) | W5b |
| Voids, refunds, reopen bill, all with reason + manager approval + printed record | 11 | W6 |
| Printing through the print agent: bills, pre-bills, KOT/BOT/CANCEL/MOVED tickets, cash slips, X/shift/Z reports, reprints marked REPRINT, cash drawer kicks, print queue status in the POS header | 13 | W21 is Phase 2, but its *behaviour* (pairing, status) is needed now; see §6 |
| Offline mode for cashier terminals (PWA, local cache, outbox, number blocks per terminal) | 16 | — |
| Audit log of every sensitive action (written, viewable later in Phase 2) | 15 (FR-RPT-02, -03) | — |
| Balanced double-entry journal posted at the Z report into ledger tables that the future finance module will own | 17 (FR-INT-01, -03) | — |
| All non-functional requirements | 18 | — |

### Out of scope for Phase 1 (do NOT build, but design the data model and APIs so Phase 2 plugs in without rewrites)

- The **back office** web area (URS section 14, wireframes W13–W26). In Phase 1, configuration comes from **seed data and CLI commands** (see §5.6).
- **QR ordering** at the table (section 8, W7 and the QR half of W8).
- **Online / customer booking page** (W4 left half, FR-RES-01 to -03, -06, -08, -10, -12, -13).
- **Coupons, gift cards and loyalty points** (FR-PRM-04 to -09), because they are created in the back office. Leave the Coupon tab out of W5b and the "Coupon / gift card" and "Loyalty points" entries out of the More menu, behind a feature flag that is off.
- Inventory recipe deduction (FR-INT-04, -05): store the void "made / not made" flag now, deduct stock in a later phase.

If any part of the URS is ambiguous, or conflicts with this prompt or `CLAUDE.md`, stop and ask me. This applies especially to tax and accounting behaviour. Do not guess.

---

## 2. Decisions that override the current `CLAUDE.md`

The existing `CLAUDE.md` was written for an earlier plan. **Milestone M0 starts by rewriting `CLAUDE.md`** with these changes. Keep everything else in it, especially the non-negotiable domain rules on money, UUIDv7, immutability, idempotency, receipt numbers, tax as data, the audit log and server-side permissions.

1. **No Supabase.** Use a **local PostgreSQL 18** database in Docker (my `docker-compose.yml`). Replace Supabase Auth with the app's own session auth (§5.2). Replace Supabase Realtime with `apps/realtime` (§5.3). Replace Supabase Storage with a Docker volume mounted at `/data/uploads`. Keep Row Level Security as defence in depth, with policies on `current_setting('app.tenant_id')` set inside each transaction.
2. **The kitchen display (KDS) is in scope** (URS section 7). Ignore the old "KDS-* not in v1" line.
3. **Requirement IDs** come from `docs/URS.md` (`FR-…`, `NFR-…`), not from the old SRS PDF. Note in `CLAUDE.md` that the SRS PDF is superseded for the POS.
4. **Deployment target:** Docker Compose on one Ubuntu server or on-site mini PC, all services included. No cloud dependency.
5. Loyalty, gift cards and vouchers stay out of Phase 1, as above.
6. Journals are posted per business day at the Z report (FR-INT-02 default). The Z report, its journal and the day close are one database transaction. A per-bill posting mode exists behind a setting.

Commit the updated `CLAUDE.md` before any other code.

---

## 3. Tech stack (keep it; it matches `CLAUDE.md` minus Supabase)

- **Monorepo:** pnpm workspaces + Turborepo. Node.js 22 LTS. TypeScript `strict` everywhere.
- `apps/web`: **Next.js 15** App Router (the POS, kitchen display and API route handlers), Tailwind CSS, shadcn/ui, TanStack Query, React Hook Form + Zod. Build with `output: "standalone"` for Docker. PWA with **Serwist** (`@serwist/next`).
- `apps/realtime`: small Node service using **Socket.IO**. It listens to PostgreSQL `LISTEN/NOTIFY` and pushes table, order, KDS, approval and print-job events to rooms per outlet, station and device. Print agents connect to it too.
- `apps/worker`: Node background worker on **pg-boss**: notification outbox (SMS/email adapters with a console/dev adapter), scheduled jobs (unaccepted-order and reservation no-show timers), journal posting retries.
- `apps/print-agent`: the existing agent (v2.1, already in the kit), upgraded to v3 (§6).
- `packages/db`: **Drizzle ORM** schema, SQL migrations, seed scripts, menu import.
- `packages/core`: pure domain logic with no I/O and 100% unit-test coverage: money, totals engine (discounts, service charge, taxes inclusive/exclusive, delivery, rounding), split bill maths, change, shift expected-cash maths, Z aggregation, journal posting rules, permission/limit checks, ESC/POS document models.
- `packages/ui`: shared touch-first components (tile, keypad, line editor, dialogs, status pills).
- `packages/contracts`: Zod schemas and TypeScript types shared by web, realtime, worker and print agent (events, print jobs, API payloads).
- Local store on devices: **Dexie** (IndexedDB) + outbox.
- Tests: **Vitest** (unit/integration), **Playwright** (end-to-end, multi-context), **Chrome DevTools MCP** (exploratory, performance and runtime checks), **Lighthouse** CI, **k6** or **autocannon** (load).
- Security tooling: `pnpm audit`, **gitleaks**, ESLint security rules, **OWASP ZAP baseline** (Docker image) against the running stack.

Use current stable versions of these libraries at the time you install them, and pin them in the lockfile. Do not add other frameworks without asking.

---

## 4. Docker and environment

Start from my `docker-compose.yml` (PostgreSQL 18 with a named volume at `/var/lib/postgresql`, which is correct for 18) and turn it into a production-grade setup:

- Move credentials out of the file into `.env` (git-ignored) with `.env.example` placeholders. Never commit real passwords. Generate strong random secrets on first setup with a `pnpm setup:env` script.
- Keep the image pinned to a specific `postgres:18.x` tag, not `latest`. Add a `healthcheck` (`pg_isready`). Bind the port to `127.0.0.1:5432` only (dev) and not expose it at all in production.
- Services: `db`, `migrate` (one-shot: runs Drizzle migrations and the first seed, then exits), `web`, `realtime`, `worker`, and a `caddy` reverse proxy with HTTPS (local certificates in dev, Let's Encrypt in production) serving `web` and the Socket.IO path from one origin.
- Multi-stage `Dockerfile`s per app (pnpm `fetch` / `deploy`, non-root user, minimal runtime image, `HEALTHCHECK`, no dev dependencies in runtime images).
- `docker-compose.override.yml` for development (hot reload, ports), plus `docker compose --profile test` with a disposable test database for integration tests.
- A nightly `db-backup` service (pg_dump to a mounted backup volume, 30 days kept) and a documented restore command (NFR-07).
- Timezone `Asia/Colombo` in all containers; currency LKR (NFR-09, NFR-10).
- One command brings everything up from a fresh clone: `pnpm setup:env && docker compose up -d --build`. Then the POS is at `https://localhost` with seed data.

---

## 5. How to build it

### 5.1 Data model (`packages/db`)

Design the full schema in `docs/plans/M1.md` before writing it. Include at least: tenants, outlets, registers/terminals, devices, users, roles, role_permissions (with limits such as max discount % and open-item price), sessions, clock_events, areas, tables (shape, size, position, seats), table_links (merges), reservations, customers (name, phone, address, tax number, for invoices and delivery), menu categories, menu items, add-on groups, add-on options, combos and combo choice groups, price lists and price list items, stations, station printers, item availability, orders (type, status, guests, waiter, customer, version for optimistic locking), order rounds, order lines (course, seat, held, sent_at, status, note), order line add-ons, kitchen tickets and ticket lines (accepted_by, estimate, timestamps for preparation-time reporting), voids, discounts, bills, bill lines, payments (method, amount, reference, last 4 digits only), refunds, tips, business_days, shifts, denomination counts, cash movements (drop, payout with category, pay-in), z_reports, number sequences and per-terminal offline number blocks, idempotency_keys, print_jobs, print_agents, approvals, audit_log (append-only: revoke UPDATE/DELETE from the app role), notification_outbox, a minimal chart_of_accounts + journal_entries + journal_lines owned by the future finance module, and settings (outlet, tax rates effective-dated, service charge rules, rounding, quick cash buttons, cash limits, KDS timers, feature flags).

Rules: UUIDv7 primary keys (PostgreSQL 18 has `uuidv7()`; also generate on the client for offline), money as `bigint` minor units, `tenant_id` and the audit columns on every business table, archive instead of delete, and foreign keys and check constraints everywhere.

### 5.2 Auth, devices and permissions (URS section 3)

- PIN login at registered devices only. Store PINs as argon2id hashes, plus an HMAC lookup key `HMAC(server_pepper, outlet_id‖pin)` for uniqueness per outlet. Lock out after 5 wrong tries per device (NFR-06).
- Use httpOnly, Secure, SameSite=Strict session cookies stored in the database, with CSRF protection on mutations. Auto-lock the screen after 2 minutes idle (FR-USR-02).
- Device registration: a new device shows a pairing screen and a manager approves it with their PIN.
- Permissions are checked on the server for every request, using the role matrix in W18. W18 itself is Phase 2, but the matrix is the spec. Approvals happen inline: the client asks, a manager enters a PIN on the same device, and the server issues a single-use approval token bound to that exact action and records approver + reason (FR-USR-05, -06).

### 5.3 Real-time

Every change to a table, order, KDS card, approval request or print job emits an event through `apps/realtime`. Clients reconcile from the server state after reconnecting. Two devices editing the same table must never lose a change: use the `version` column and show "Table changed by Nimal, reloaded" instead of overwriting.

### 5.4 Screens (`apps/web`)

Build the screens to match the wireframes in layout, content and behaviour (they are grey wireframes, so apply a clean, high-contrast, touch-first visual design of your own). Use 1280×800 tablets and 1920×1080 counters as the main targets and keep phones (360 px+) usable for waiters. Touch targets ≥ 44 px, item tiles ≥ 15 mm (FR-ORD-17 to -22). Every tap gives feedback, and a double tap must never create duplicates.

Routes, at minimum: `/login`, `/floor`, `/order/[id]`, `/orders` (takeaway/delivery list), `/reservations`, `/kds/[station]`, `/shift` (open, cash movements, X, close), `/day` (Z report), `/device` (pairing), `/settings/local` (terminal-only things: printer status, offline status, sync).

### 5.5 Business flows to get exactly right (test each one)

- Totals order and rounding (section 9). Service charge applies to dine-in only by default. Tax rates are effective-dated, inclusive or exclusive. Use the numbers in the wireframes as test fixtures: W5 subtotal 8,900.00 → service charge 890.00 → total 10,697.00 with the seeded tax rates, and W11 card 5,000 + cash 6,000 → change 303.00. Configure the seed taxes so these fixtures hold, or tell me if they can't.
- Rounds, hold/fire, voids before and after sending, the CANCEL ticket, and MOVED notes on transfer/merge (FR-TBL-12).
- Split bill (items, part quantities, equal shares with the remainder on the last share, by seat), each part paid separately. Totals must add up exactly to the original.
- Shift maths: expected cash = float + cash sales + pay-ins − drops − payouts − cash refunds (section 12). Blind close, the difference limit needing approval, float handover. The Z report is blocked until every shift and order is closed, cannot be undone, is numbered Z-0001…, and the business day changes only at the Z report.
- Reports must match `docs/printouts/P2-x-shift-z.png` field for field. The bill, KOT and BOT must match `P1-bill-kot-bot.png`.
- Idempotency on every POS write (`Idempotency-Key`). Receipt numbers are sequential per register and never reused, including offline blocks.

### 5.6 Configuration without a back office (Phase 1)

- `packages/db/seed`: one tenant and outlet, 3 areas (Main hall, Terrace, Window) with 22 tables of mixed shapes, stations (Kitchen, Bar), printers mapped to stations, roles and permission limits as in W18, one user per role with documented dev PINs, a realistic Sri Lankan restaurant menu of 60+ items (categories, add-ons, combos, two price lists), payment methods, quick cash buttons, cash settings, KDS timers, and taxes and service charge as test data clearly marked "replace with the real registered rates".
- CLI commands (`pnpm cli …`): import the menu from Excel/CSV using the W16 template columns (with a dry-run that reports row errors like W16), add/deactivate users and reset PINs, register a print agent (prints a pairing code), show printer status, close a stuck shift with manager credentials. Write each change to the audit log.
- Design every API so the Phase 2 back office can call it without changes.

---

## 6. Print agent v3 (`apps/print-agent`)

The v2.1 agent in the kit already prints silently to USB, network and Bluetooth ESC/POS printers. It has a persistent queue, reprints, logo, QR, a cash drawer and X/shift/Z templates, and it only accepts jobs from the browser on its own PC (`http://127.0.0.1:7777`). Upgrade it to v3:

1. **Server link (required, URS section 13):** an outbound, authenticated WebSocket connection to `apps/realtime`, so orders from waiter tablets reach the kitchen and bar printers. Pair it with a one-time code (`pnpm cli agent:pair`), store a revocable device token, and reconnect with backoff. Acknowledge each job once printed. Keep the local HTTP API for the cashier terminal so offline printing still works.
2. Templates for everything in §1: pre-bill marked "NOT A RECEIPT", final bill, KOT/BOT with ADD-ON / CANCEL / MOVED / REPRINT banners, cash drop/payout/pay-in slips, X / shift close / Z (the existing `buildReport` shapes), tax invoice.
3. Report printer status and queue length to the server for the POS header (FR-PRN-09).
4. Package it as a Windows service (and a Linux systemd unit), with a one-page install guide.
5. Keep its existing tests passing and add tests for the server link. Use a fake ESC/POS TCP printer and an ESC/POS-to-PNG renderer to check layouts visually without hardware, and compare against `docs/printouts/`.

---

## 7. Offline mode (URS section 16)

Cashier terminals keep working without the server: cached menu, tables, settings and open orders. They can open tables, add items, send to kitchen (printing through the local agent), print bills and take payments, all with client UUIDv7 IDs and numbers from the terminal's reserved block. Show the "Offline – N waiting to sync" banner and sync automatically through `/api/sync` with idempotency keys and conflict rules written down in `docs/plans/M9.md`. Shift close and the Z report need the server (FR-OFF-07). Test this by actually stopping the `web` and `db` containers during an E2E run.

---

## 8. Milestones (create `TODO.md` from this list and work through it in order)

For each milestone: write `docs/plans/M<n>.md` first, implement, write the tests, run `pnpm lint && pnpm typecheck && pnpm test` (plus the relevant E2E), update `docs/CHANGELOG.md`, commit, then move on. **Definition of Done for every milestone:** all its URS requirements are implemented and covered by tests, no lint/type errors, no console errors in Chrome, the docs are updated, and `docker compose up` from a clean clone works.

- **M0 Foundation:** rewrite `CLAUDE.md` (§2). Monorepo scaffold, Docker (§4), CI scripts, lint/format/typecheck, Vitest/Playwright setup, Chrome DevTools MCP check, health endpoints, structured logging (pino) with request IDs and no secrets in logs.
- **M1 Data and core:** schema, migrations, RLS, seed (§5.6), `packages/core` with 100% tests (totals, splits, shift maths, Z aggregation, posting rules).
- **M2 Auth and devices:** PIN login, sessions, lockout, idle lock, device pairing, role permissions, inline manager approvals, clock in/out, audit log (W1, W6).
- **M3 Shifts and cash:** business day, open shift with float count, drops/payouts/pay-ins with slips, drawer limit warning, X report, shift close with blind close and handover, Z report and journal posting (W2, W12, section 12, section 17).
- **M4 Floor plan and reservations:** areas, statuses, live updates, open/transfer/merge/move/release, staff reservations with timeline, floor-plan markers, seat, no-show, change table (W3, W8 left, W4 right).
- **M5 Order screen:** W5, W5b, W5c and W6 in full; rounds, add-ons, combos, courses, hold/fire, sold-out, open items, discounts with limits, price lists, customer attach, takeaway and delivery orders list.
- **M6 Kitchen:** routing, KDS with accept/estimate/reject/timers/alerts/auto-accept/recall/sold-out/item totals, waiter notifications (W9).
- **M7 Printing:** realtime service, print agent v3 (§6), every ticket and report, reprints with approval, drawer, printer status in the header.
- **M8 Billing and payments:** pre-bill, split bill, multi-method payments, quick cash, change, tips, tax invoice, bill numbers, refunds, reopen bill, e-bill through the notification outbox (W10, W11, section 11).
- **M9 Offline:** PWA, local store, outbox sync, number blocks, banner, conflict handling (§7).
- **M10 Hardening:** security (§9.4), performance (§9.3), accessibility, error handling (§9.5), backup/restore, an operations runbook.
- **M11 Final audit:** run the full quality audit in §9, fix everything, then write `docs/QA_REPORT.md` and the installation guide (§10).

---

## 9. Testing and quality audit (fix, re-run, repeat until everything passes)

Set up the **Chrome DevTools MCP server** before testing in the browser:
`claude mcp add chrome-devtools -- npx -y chrome-devtools-mcp@latest`
Use it to drive real Chrome against `https://localhost`: open pages, tap through flows, read console messages, inspect network requests, emulate devices (1280×800 tablet, 1920×1080 counter, 390×844 phone), throttle the network and go offline, and record performance traces. Use **Playwright** for the repeatable automated suites.

### 9.1 Functional
- Unit tests for all of `packages/core` (100% line and branch coverage), integration tests for every API route against the Docker test database (happy path, validation errors, permission denied, idempotent replay, concurrent edit).
- **Playwright E2E suites that automate every Phase 1 item in URS section 22** (skip the QR and online-booking items), using several browser contexts at once: waiter tablet, kitchen display, bar display and cashier counter acting on the same order. Use the fake printers and assert the ticket and bill content.
- A full "day in the life" E2E: open day → open shift with float → seat 6 tables, rounds, voids, transfer and merge, KDS accept → ready → served → pre-bills, splits, mixed payments → drop and payout → X report → shift handover with a shortage needing approval → second shift → Z report → balanced journal. Cross-check every figure against an independent calculation in the test.

### 9.2 UI and UX (with Chrome DevTools MCP)
- Walk each screen at all three viewports and compare it with its wireframe. Check that the layout matches, nothing overlaps or is cut off, touch targets are ≥ 44 px and tiles ≥ 15 mm, colours and status pills are correct, and the empty, loading and error states are designed.
- Zero console errors or warnings on every screen and flow. No failed network requests other than intentional ones.
- Accessibility: axe-core checks in Playwright with no serious or critical issues, keyboard navigation on the counter, sufficient contrast.

### 9.3 Performance (NFR-01, NFR-02)
- Record DevTools performance traces for: tap item → line appears (< 300 ms), open table (< 1 s), Send → KDS card and printer job (< 2 s on the LAN).
- Lighthouse on the POS shell: Performance ≥ 90, Best Practices ≥ 95, PWA installable.
- Load test with 10 terminals, 4 stations, 60 tables, at a peak of 1,000 bills a day compressed into a 1-hour burst: p95 API < 300 ms, no errors, no deadlocks. Check database query plans (`EXPLAIN ANALYZE`) for the hot queries and add indexes.

### 9.4 Security (NFR-06, NFR-07, CLAUDE.md rules)
- An authorization matrix test: every endpoint × every role, including manager-approval-only actions and replay of used approval tokens.
- PIN brute-force lockout, session fixation and expiry, CSRF, secure cookie flags, strict security headers and CSP (no `unsafe-inline` scripts), rate limiting, input validation with Zod on every route, no SQL built from strings, uploads restricted by type and size.
- Tenant isolation: RLS tests proving one tenant cannot read another.
- Print agent: only the paired server and its own origin can send jobs, and the token can be revoked.
- `pnpm audit` (no high or critical issues), gitleaks over the full git history, an OWASP ZAP baseline scan against the running stack (no high-risk findings), and a review that no card number, CVV, PIN or secret is ever stored or logged.

### 9.5 Error handling and resilience
Test and handle gracefully, with clear messages for staff and no data loss:
- A printer that is off, out of paper or unplugged.
- The print agent restarting mid-job.
- Wi-Fi dropping on a tablet mid-order.
- The server or database down while a cashier takes a payment (offline path).
- A realtime disconnect and reconnect.
- Double-tapping Send or Pay.
- Two waiters editing one table at once.
- A browser refresh in the middle of payment.
- A container restart during a shift.
- A Z report attempted with open shifts.
- A full disk on the database volume (alert in the logs).
There must be no unhandled promise rejections and no blank screens: add an error boundary with a "report issue" ID.

### 9.6 The fix loop
After each audit run, list every failure in `docs/QA_REPORT.md`. Fix the root cause (not the test), add a regression test, and re-run **the whole suite**. Repeat until everything is green. Do not mark a test skipped or loosen an assertion to make it pass. If something genuinely can't pass (for example it needs real printer hardware), say so in the report with the reason and what I need to check on site.

---

## 10. Deliverables at the end

1. Working code on a branch `phase-1-pos`, pushed to `origin`, with a pull request opened with `gh pr create` (if `gh` is authenticated) that describes what was built and links `docs/QA_REPORT.md`.
2. `README.md`: what it is, the architecture diagram (from `docs/wireframes/system-overview.png`, updated for Phase 1), the one-command setup, dev PINs for the seed users, and how to run each test suite.
3. `docs/INSTALL.md`: server setup, HTTPS, backups and restore, adding terminals and tablets, installing the print agent as a service, pairing it, printer setup (USB, network, Bluetooth), and the go-live checklist from URS section 21 (Phase 1 parts).
4. `docs/QA_REPORT.md`: every test suite with its pass counts, coverage, Lighthouse scores, performance numbers, load test results, the security scan summary, screenshots of each screen next to its wireframe, the list of issues found and fixed, and known limitations.
5. `docs/CHANGELOG.md` per milestone, and `TODO.md` fully ticked.
6. A short `docs/PHASE2_NOTES.md`: what the back office, QR ordering, online booking, coupons/gift cards/loyalty and inventory deduction will plug into (the existing tables, APIs and feature flags).

## 11. Working rules for this run

- Follow `CLAUDE.md` (after you update it in M0). Use Conventional Commits with requirement IDs, small commits, and never commit failing code or secrets.
- Keep `TODO.md` current so a new session can continue exactly where you stopped. At the end of each session, write a short "Next steps" note at the top of `TODO.md`.
- Use subagents for independent work (for example writing the E2E suites while another builds a screen) and for a fresh-eyes code review of each milestone before you close it.
- Ask me before changing the stack, the money/tax/accounting rules or the Phase 1 scope. For everything else, make a sensible decision, write it in the milestone plan and continue.
