# P2-QR: QR ordering and the back-office QR cards (owner request 2026-12-11)

The owner asked to start Phase 2 with QR ordering, in its own folder, and to give the
back office (its own folder) a page that generates a QR for every table. Owner answers
(2026-12-11): folders as in `PHASE2_DECISIONS.md` (B2, D1) and the real back-office
login now (B1 without TOTP; TOTP comes with P2-1).

This slice takes what QR ordering needs from P2-0, P2-1 and P2-3 and builds P2-6:

| Part                             | Folder                                           | Address     |
| -------------------------------- | ------------------------------------------------ | ----------- |
| POS and kitchen screen (Phase 1) | `apps/web/src/app/pos`, `apps/web/src/app/kds`   | `/`, `/kds` |
| Back office                      | `apps/web/src/app/admin` (+ `lib/server/admin`)  | `/admin`    |
| QR ordering (guests)             | `apps/guest` (separate Next.js app, own DB role) | `/g`        |

## 1. Schema (migration 0013)

- `dining_tables.qr_token_version` (int, default 1). The QR on a table card is a
  signed token: `base64url(table id ‖ version ‖ HMAC-SHA256(QR_TOKEN_SECRET, …)[0..16])`.
  Rotating bumps the version, so the old card stops working.
- `qr_orders`: what a guest sends. The guest's UUID is the id (a resend is a no-op).
  Lines as JSON (item, quantity, add-ons, note); status `pending` (waits for the waiter),
  `queued` (later rounds, straight to the kitchen), `sent`, `rejected`.
- `table_calls`: Call waiter and Ask for the bill (`waiter` | `bill`), done by staff.
- `order_rounds.source` (`staff` | `qr`). `sent_by` stays required: a QR round that
  skipped approval is credited to the waiter who approved the seating's first QR order.
- `bo_sessions`: back-office sessions (own cookie `bo_session`, hashed token, CSRF,
  12 h idle expiry); `users.password_failures`, `users.password_locked_until`.
- Realtime: `qr_orders` and `table_calls` emit `qr.updated`; POS screens refetch.

## 2. The guest app and its database role

- Role **`pos_guest`** (bootstrap creates it, password `DB_GUEST_PASSWORD`). Grants:
  SELECT on the menu, the outlet's name and its tables, plus this table's order, lines,
  add-ons and kitchen cards; INSERT on `qr_orders` and `table_calls`. Nothing else: no
  users, sessions, devices, audit log, bills, payments or settings other than the menu.
- Defence in depth: RESTRICTIVE policies for `pos_guest` limit `orders`, `order_lines`,
  `kitchen_tickets`, `qr_orders` and `table_calls` to `app.guest_table_id` /
  `app.guest_order_id`, set per transaction like `app.tenant_id`.
- The token is checked in the app (HMAC with `QR_TOKEN_SECRET`), then a SECURITY DEFINER
  resolver `guest_table(uuid)` gives the tenant, the token version and whether the table
  is open; the version must match.
- Guests write only a request row. **The staff side turns it into an order**: approving
  in the POS creates the round with the waiter's id; `queued` rounds are turned into
  rounds by `processQueuedQr()` whenever a POS or kitchen screen loads its QR list
  (realtime makes that immediate). Prices are always recomputed on the server.

## 3. Rules (URS §8, decisions D2–D5)

- The menu is browsable any time; ordering needs QR ordering on for the outlet
  (`features.qrOrdering`) and the table, and the table open with an order
  (FR-QR-08). A paid table ends the seating: the same QR is browse-only again.
- First QR order of a seating: waiter approval (D2). Later ones go straight to the
  kitchen unless `qr.approveEveryRound` is on.
- Limits (FR-QR-10): quantity per item ≤ 20, ≤ 30 lines, ≤ 5 orders per table per
  10 minutes, rate limits per address and per token, 100 kB bodies.
- The guest sees its table's items and their kitchen status and a running total of the
  items (service charge and VAT are added on the bill), never other tables or staff.
- Table code (D3) stays off and is not built in this slice; takeaway QR (D5) neither.

## 4. Back office in this slice

- `/admin/login`: email and password (argon2id), 5 failures lock the account for
  15 minutes, `bo_session` cookie (httpOnly, Secure, SameSite=Strict), CSRF header
  on every change, audit rows for login, logout and every change. Owners and managers
  only; a POS PIN never opens the back office. Password resets (B3, including
  `pnpm cli user:reset-password` for the owner) and the owner's TOTP come with P2-1.
- `/admin/qr` (Floor plan & QR): turn QR ordering on or off, per table too; rotate a
  table's QR; print one card or all of them (A6, browser print). Gotenberg PDFs come
  with P2-3; until then the browser prints the cards.
- The navigation lists only what is built.

## 4a. Decisions made while building (2026-12-11)

- Guests' phones poll every 5 seconds; the read-only guest Socket.IO namespace comes later.
- Combo items are not on the QR menu yet (their choice groups need their own guest
  screen); guests order them through the waiter.
- The guest sees a running total of items only; the bill adds service charge and VAT.
- Under `pnpm dev` the guest app runs on port 3001 (`/g`); set `GUEST_PUBLIC_URL`
  (e.g. `http://<lan-ip>:3001/g`) for the printed cards to work from a phone on the LAN.
- The device lock now waits for queries in flight before logging out, so a poll never
  reaches the server with the session being ended.

## 4b. Owner flow (2026-12-11)

- A guest may order from a **free** table. The POS shows it ("table not open yet"); the
  waiter or cashier checks someone sits there and accepts it, which opens a dine-in
  order on the table (waiter = who accepted) and sends the round to the kitchen. Or
  turns it down ("Nobody at this table"). Unaccepted requests lapse after 2 hours.
  `qr_orders.order_id` and `table_calls.order_id` are null for such rows (migration 0014).
- Every QR order waits for a waiter by default (`qr.approveEveryRound` seeds on; the
  back office can still switch it off).
- Guests' calls and new QR orders show as alerts over the POS, again every 20 s
  (10 s each time) until accepted; Call waiter works from a free table, Ask for the
  bill needs an order.
- POS header: New order, QR, Floor plan, Open orders on one line.
- Guest app: compact cards, cart icon with a count, + / − on each dish, search,
  messages that fade after 2 s.

## 5. POS changes

- A **QR orders** button with a count when something waits; the dialog lists pending
  orders (Approve sends to the kitchen, Reject asks a reason) and table calls (Done).
- The floor plan flashes a table red while it has a pending QR order or a call.
- Permission: approving and rejecting use `order.take`; calls use `table.manage`.

## 6. Tests

- Unit: token sign/verify (`packages/security`), guest limits.
- DB: `pos_guest` can't read users, sessions, audit rows, bills or another table's order.
- Integration (web): approve → round + kitchen card, second round straight through,
  reject, closed table refused, rotated token refused, tampered prices ignored, idempotent
  resend, back-office login, lockout, QR page permissions.
- E2E: guest phone + waiter + kitchen: scan, order, approve, cook, second round, ask for
  the bill, pay, the QR is browse-only.
