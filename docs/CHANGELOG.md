# Changelog

## P2-QR: QR ordering and the back-office QR cards (2026-12-11)

Phase 2 starts on branch `phase-2`. Plan: `docs/plans/P2-QR.md`.

- **Three parts, three folders.** POS and kitchen screen stay in `apps/web`. The back office is `apps/web/src/app/admin` at `/admin`. QR ordering is the new app `apps/guest` at `/g` (Caddy routes `/g` to it; `pnpm dev` runs it on port 3001).
- **Guests' database role `pos_guest`** (migration 0013). It reads the menu, its own table and that table's current order, and may only add QR orders and table calls. Restrictive policies hold every order row to the scanned table's seating. It has no access to users, sessions, audit, bills, payments, the ledger or settings; two feature switches are readable through `guest_setting()`.
- **Table QR tokens** (`@pos/security/qr`): one fixed HMAC-signed token per table. "New QR" in the back office bumps its version, and the old card stops working.
- **Back-office login** (decision B1): email and password (argon2id) for the owner and managers only, 5 wrong passwords lock it for 15 minutes, its own `bo_session` cookie and CSRF, and audit rows for login, logout, lockout and every change. A POS session never opens the back office.
- **Back office · Floor plan & QR:**
  - turn QR ordering on for the outlet;
  - choose whether a waiter approves every QR order;
  - turn QR on or off per table;
  - make a new QR;
  - print one card or all of them (A6, the browser's print).
- **Guest menu** (`/g/t/<token>`):
  - categories, add-ons, notes, a basket;
  - Send, and each order's status ("waiting for a waiter", "sent to the kitchen", "not accepted: reason");
  - the table's order with each dish's kitchen status and the items total;
  - Call waiter and Ask for the bill.
  - Ordering works only while QR is on and staff have the table open. The menu can be browsed any time.
- **Rules:**
  - The first QR order of a seating waits for a waiter (D2). Later ones go straight to the kitchen, credited to that waiter.
  - Prices are always recomputed from the menu when the round is sent.
  - Limits: 20 per item, 30 lines, 5 orders per table per 10 minutes, rate limits per address and table, 100 kB bodies.
- **POS:**
  - A **QR** button counts what waits. Its dialog approves or turns down guests' orders (with a reason the guest sees) and clears calls.
  - The floor plan marks tables with something waiting.
  - Kitchen screens keep the list loaded, so queued rounds reach the kitchen.
  - A closed table's open requests and calls are closed too.
- **Owner changes (2026-12-11, same day):**
  - A guest can order from a free table. The POS alerts the waiter or cashier, who checks the table and accepts the order. Accepting opens the table and sends the order to the kitchen. Turning it down ("Nobody at this table") leaves the table free. Migration 0014 makes `order_id` optional on QR orders and calls.
  - Every QR order waits for a waiter by default.
  - Call waiter / Ask for the bill and new QR orders pop up over the POS, again every 20 s until accepted.
  - The POS header keeps New order, QR, Floor plan and Open orders on one line.
  - The guest app was redesigned: compact cards, a cart icon with a count, + / − on each dish, search, and messages that fade after 2 s.
- **Idle lock (owner 2026-12-11, FR-USR-02):** the POS locks after 15 minutes without a tap (was 2); the server ends the session after 15 minutes plus a minute's grace. Kitchen staff never time out, on any device, so the kitchen monitor stays up all service (it used to stay up only on a device registered as a kitchen screen). Sessions still end after 14 hours.
- **Fix:** the device lock now waits for queries in flight before logging out, and polls check a "session ending" flag. A poll never reaches the server with the ending session (the idle-lock and role E2E tests were flaky under load).
- **How to test:**
  1. Run `pnpm db:migrate && pnpm db:seed && pnpm dev`.
  2. Log in to http://localhost:3000/admin with `owner@beachpark.test` / `owner-dev-pass`, then turn QR ordering on and QR on for a table.
  3. Seat that table in the POS, then open the card's link with the host changed to `localhost:3001`, or set `GUEST_PUBLIC_URL`.
  4. Tests: `pnpm test` (guest, web QR and back-office suites); `pnpm --filter web exec playwright test e2e/qr.spec.ts`.
- **Known gaps:**
  - owner TOTP and password resets (P2-1);
  - Gotenberg PDF cards (P2-3);
  - a guest Socket.IO namespace (guests poll every 5 s);
  - combo items on the QR menu;
  - table code (D3) and takeaway QR (D5).

## CLEAN1: Code clean-up (2026-12-11)

- **POS screen split up** (`apps/web/src/app/pos`): `pos-screen.tsx` keeps the state and the actions (1,739 → about 1,090 lines); what it shows moved to `order-lines.tsx` (kitchen chips, sent rounds, unsent lines, split parts), `order-totals.tsx` (totals, order-type band), `menu-panel.tsx` (categories, items, Send/Pay), `toasts.tsx` (toasts and the "food ready" alert with their timers) and `more-actions.ts` (the More list).
- **Shared by the POS and the kitchen screen:** `components/app-header.tsx` (one header) and `lib/use-stored-choice.ts` (the stall or station a device remembers).
- **Removed, unused:** `@pos/ui` badge, card, input, label and separator (and the two Radix packages only they used), the `@pos/db/migrate` export (`tooling.ts`), old schema helpers in `schema/common.ts`, and `docs/README-KIT.md` (set-up instructions for the starter kit, already done).
- No behaviour change: all unit, integration and E2E tests pass unchanged.

## AUDIT1: Audit fixes (2026-12-10)

- **Kitchen status follows the lines.** `kitchenOf` and `preparingOrders` (kds.ts) find kitchen cards through the lines on the order now, not the order that sent them. Lines moved to another table (FR-TBL-08) or merged (FR-TBL-07, -09) bring their cards along: the target order can't be paid while the moved dish is cooking, the source order isn't held by a dish it no longer has, and the ready alert follows the dish.
- **An order waits only for its own unfinished items:** a card counts while it is New, or Cooking with some of this order's items not done; cards with nothing live left don't count.
- **Printer-only stations** have no screen to finish a card, so their cards never block payment.
- **Old unfinished cards stay on the kitchen screen** while their order is open (they used to drop off after 24 h and then blocked payment for good).
- **Void after a pre-bill:** voiding the last item closes the order even when a pre-bill was printed, and voiding an order marks its printed pre-bill replaced (it stayed "open").
- Tests: moved-lines kitchen test (kds.test), void-after-pre-bill test (bills.test); `finishKitchen()` finishes cards through the order's lines.

## FIX1: Owner bug list (2026-12-10)

- **PINs are exactly 4 digits** (owner 2026-12-10; the URS FR-USR-01 allows 4–6): `pinSchema`, `PIN_PATTERN`, the CLI and the keypad (stops at 4).
- **Login screen:** the outlet name and clock are centred in the left panel.
- **Pay only finished orders:** `preparingOrders()` (kds.ts) finds orders with a New/Cooking card that still has something to make; `payOrder` refuses them (409) and `OrderView.kitchen.preparing` disables Pay ("Kitchen still preparing"); the open order polls every 10 s while preparing. Applies to every order type.
- **Stall dropdown** is drawn by the app (button + listbox, keyboard accessible) instead of the native `<select>`, so it looks the same on macOS, Windows and Android; the arrow has room.
- Tests: `finishKitchen()` test helper; E2E `sendAndReopen` finishes and serves the kitchen through the API (opt out with `{ finishKitchen: false }`); new kds.test case for the payment gate.

## STALLS: Several stalls in one outlet (2026-12-10)

Owner request (`docs/plans/STALLS.md`).

### Built

- **Stalls:** Food stall, Ice cream stall, Juice bar and Bar, each with its own menu and its own kitchen screen. One cashier sells from all of them on one bill. A stall is a station, so there is no schema change.
- **POS:** a stall dropdown in the header, next to the light/dark button. The POS shows only that stall's menu, and search stays inside it. The choice is remembered on the device. To add another stall's item to the same bill, switch the dropdown. The user's name and Online status sit in the middle of the header in one bordered chip.
- **Demo menu:** the Juice bar takes over the Drinks and adds Smoothies. The new Ice cream stall has 6 items and a Toppings add-on. The Kitchen is now called "Food stall".
- **Kitchen screen:** the same header as the POS: clock and Completed on the left, the user and Online chip in the middle, the stall dropdown, light/dark button and Log out on the right (`components/user-status.tsx`, `components/stall-select.tsx`). No toasts (owner request). A refused change just reloads the cards. Each stall's sold-out list shows only its own items.

### How to test

- `pnpm db:seed` (it adds the stalls to an existing database), then log in as a cashier (3333) and switch stall tabs. A mixed order sends one card to each stall's kitchen screen.

### Known gaps

- The per-stall sales breakdown comes with the Z report (M3, parked). Order lines already store their stall.
- Users can't be limited to one stall yet.

## M6: Kitchen display (2026-12-10)

Owner request (`docs/plans/M6.md`; URS §7, W9).

### Built

- **`/kds` screen (W9, as a board):** station tabs (Kitchen, Bar) and three columns, New orders → Cooking → Ready, with counts (owner request 2026-12-10). Completed orders sit behind a "Completed" button in the top bar. Each card shows the table or takeaway name, order number, waiter, guests, a timer, and the items with add-ons, notes and course headings. Kitchen staff (PIN 5555) land here after the PIN. Managers and the owner can open it too.
- **Flow:** pick an estimate (10/15/20/30 min) → Accept moves the card to Cooking ("Ready by 13:15") → **Finish** moves it to Ready → Served clears it to Completed. Ticking single items is optional: when the last one is ticked, the card moves to Ready on its own. Recall works within 30 minutes.
- **Timers and alerts:** amber after 10 min and red after 20 (per station). A card not accepted within 3 min gets a flashing "Not accepted" bar. The Bar station accepts automatically.
- **Special cards:** ADD-ON for later rounds. CANCEL and MOVED notices clear with OK. An item voided after it was sent is struck through in red on its card. A card with nothing left to cook clears with OK.
- **Reject a line** before accepting, with a reason. The waiter sees "Kitchen: Out of stock · void it" on the order and voids it with the manager PIN.
- **Side panel:** totals of every item still to cook. Mark an item sold out (the POS greys it out) and undo.
- **Waiter side:** the order shows each station's status ("Kitchen: Cooking · ready by 13:15"). Open orders cards carry a badge: Waiting for kitchen, Cooking, Ready to serve or Served.
- **Food ready alert (owner request 2026-12-10):** when the kitchen taps Finish on a dine-in order, every POS shows a green "Table 3 is ready" toast. It repeats every minute until the kitchen taps Served. Tapping it opens the order, or the floor plan when several tables are waiting.
- **Floor plan:** busy tables show the kitchen's status (Waiting, Cooking, Ready, Served). A table with food ready gets a green ring and a flashing "Ready" chip, and the legend has "Food ready".
- **Live:** `kds.ticket.updated` and `item.availability` refresh the KDS and the waiters' orders. The KDS also polls every 10 s.
- **API:** `GET /api/kds`, `POST /api/kds/tickets/[id]/{accept,line,finish,serve,recall,reject}`, `POST /api/kds/sold-out`. Every change checks the card's version (rule 15) and writes an audit row.
- **Core:** `@pos/core/kitchen` (timers, alerts, recall window, status after a tick, item totals, order status), at 100% coverage.

### How to test

- `pnpm --filter web exec vitest run src/lib/server/kds`, then `pnpm --filter web exec playwright test e2e/kds.spec.ts`.
- By hand: log in as a waiter (4444) in one browser and send an order. Log in as kitchen (5555) in another and accept, tick and serve it. Watch the waiter's order update.

### Known gaps

- No alert sound, and no push alert to the waiter's or manager's device for unaccepted orders (FR-KIT-14). The flash on the KDS and the status on the waiter's order are in.
- The floor plan doesn't show kitchen status yet (FR-KIT-13).
- Held courses / WAITING (FR-KIT-07) wait for course firing. All courses fire at once today.
- Station printer modes (FR-KIT-10) come with M7 printing.
- The kitchen performance report is Phase 2. Accept, ready, done and served times are stored.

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
