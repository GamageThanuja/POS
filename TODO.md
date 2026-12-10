# TODO — Phase 1 Restaurant POS

Source of truth: `docs/URS.md`. Build plan: `docs/PROMPT_PHASE1.md`. Rules: `CLAUDE.md`.
Tick `[x]` when an item is done and tested. Each milestone ends with its **Definition of Done (DoD)**: all its URS requirements implemented and tested, no lint/type errors, no console errors in Chrome, docs updated, `docker compose up` from a clean clone works. The owner approves each milestone before the next starts.

## Next steps

- 2026-12-11 · **Phase 2 started** on branch `phase-2` (`docs/PROMPT_PHASE2.md`, `docs/PHASE2_DECISIONS.md`). Owner request **P2-QR** done (`docs/plans/P2-QR.md`): QR ordering in `apps/guest` (`/g`), the back-office login and its Floor plan & QR page (`/admin`), the POS's QR orders inbox. Waiting for owner review. Next: the rest of P2-0/P2-1 (owner TOTP, password resets, user management), then P2-3 floor-plan editor and Gotenberg PDF cards.

- 2026-12-10 · **AUDIT1** done: kitchen status follows moved/merged lines, printer-only stations and old cards no longer block payment, void after a pre-bill closes the order. TODO ticks corrected for work done in POS1/POS2/RET1.

- 2026-12-10 · Owner request **STALLS** done (`docs/plans/STALLS.md`): Food stall, Ice cream stall, Juice bar and Bar, each with its own menu and kitchen screen, sold on one bill. The kitchen screen has no toasts.
- 2026-12-10 · Owner request **M6 kitchen display** done (`docs/plans/M6.md`): `/kds` per W9, kitchen staff land on it after the PIN; waiters see each station's status on the order and on Open orders. Gaps listed in the changelog (alert sound and push alerts to waiter/manager, floor-plan status, held courses / WAITING, printer mode). Waiting for owner review.
- 2026-12-09 · Owner request **RET1** done (`docs/plans/RET1.md`): new theme, returns of paid bills, a manager PIN for every void and return. To confirm with the owner: the delivery charge goes back with the last return of a bill.
- 2026-12-08 · Owner request **POS1** done: PIN-only start-up (no pairing, no clock in) and a working POS (order → send → pay → receipt). Plan: `docs/plans/POS1.md`. Waiting for owner review.
- 2026-12-08 · Owner request **POS2** (`docs/plans/POS2.md`) in progress: slices A (discounts, price lists, open items, combos), B (pre-bill, split bills) and C (floor plan, transfer/merge/move/release, live updates over Socket.IO) are done. Next: slice D, the kitchen display.
- M3 (shifts and cash) is **parked** by owner decision ("no shifts for now"): services in `git stash` "M3 shifts/cash services WIP"; schema migrations 0008/0009 are kept. The owner picks what comes next (gaps are listed in the POS1 changelog).
- Owner action: add the Chrome DevTools MCP server (see M0 below).

## Owner decisions

- 2026-12-10: staff PINs are exactly 4 digits; an order is paid only once the kitchen has finished it (all order types).

- 2026-12-10 · Stalls: one cashier and one bill across every stall, staff work any stall, one Z report and one journal with sales broken down per stall (no separate books). Kitchen screen: a three-column board (New → Cooking → Ready, with Finish) and no toasts. A dine-in order the kitchen finished shows a toast on every POS each minute until it is served, and the floor plan shows the kitchen status.
- 2026-12-09 · Every void and every return needs a manager PIN, even for a logged-in manager or owner (who may confirm with their own PIN). Returns go back by any method, defaulting to how the bill was paid. Theme: #fafafa, #f7f7f7, #dddddd, #a2c3d3, #1e97cc.
- 2026-12-07 · Seed tax: one exclusive "VAT 18% (replace with the real registered rate)". W5 fixture → 8,900.00 + SC 890.00 + VAT 1,762.20 = **11,552.00**; W11 fixture → card 5,000.00 + cash 6,855.00 → change **303.00**.
- 2026-12-07 · Tax base = subtotal − discounts + service charge, per tax per bill, half-up to the cent. Rs. 1 total rounding is a separate line posted to a Rounding account.
- 2026-12-07 · Reuse the `milestone/M0` monorepo; replace Supabase per CLAUDE.md.
- 2026-12-08 · Tips → Tips payable; delivery → Delivery income; Rs. 1 rounding → Rounding account; refunds reverse income, service charge, tax and rounding by share; refunds are a separate report line and reduce payments per method.
- 2026-12-09 · No total rounding: bills are charged to the cent (seed `rounding.incrementMinor` = 1). The Rounding line and account stay for a future increment. Line discounts show the struck-through price and the price after it.
- 2026-12-08 · M2 approved. Opening float difference (counted vs float left by the previous shift) → Cash over/short. A float with no float left before it is cash moved from the safe (Dr Cash in drawer, Cr Cash in safe) at the Z.
- 2026-12-08 · Outlet renamed **Beach Park**. Rates confirmed: VAT 18% exclusive, service charge 10% on **dine-in only**. Takeaway orders need no customer name and go by their order number (migration 0011); delivery still needs name, phone and address. After Send the cart clears for the next order. Theme: owner palette #220633, #1e4308, #2c600c, #6b8f54, #e9efe6 with light and dark modes.
- Printouts P1/P2 have no tax line: match their layout field for field and add a tax line when tax is configured (FR-CSH-11, FR-PRN-08). Sample figures in P2 and W12 differ from each other; only the layout is a fixture.

---

## M0 — Foundation

- [x] Rewrite `CLAUDE.md` for Phase 1 (no Supabase, KDS in scope, URS IDs) and commit first
- [x] Remove Supabase from code, env schema, middleware, CI and docs
- [x] Packages: add `apps/realtime`, `packages/contracts`; move print agent into the workspace
- [x] Env: `.env` + `.env.example`, `pnpm setup:env` generating strong secrets
- [x] Docker: `db` (postgres:18.x pinned, healthcheck, 127.0.0.1 only in dev), `migrate`, `web`, `realtime`, `worker`, `caddy` (HTTPS, one origin incl. Socket.IO), `db-backup` (nightly, 30 days) + documented restore
- [x] Multi-stage Dockerfiles (pnpm fetch/deploy, non-root, HEALTHCHECK, no dev deps)
- [x] `docker-compose.override.yml` (dev) and `--profile test` disposable test DB
- [x] Health endpoints (`/api/health`, realtime `/health`, worker heartbeat), pino structured logging with request IDs and secret redaction
- [x] Lint/format/typecheck, Vitest, Playwright setup green; CI workflow updated
- [ ] Chrome DevTools MCP check against `https://localhost` (blocked: owner runs `claude mcp add chrome-devtools -- npx -y chrome-devtools-mcp@latest`; Playwright covers console checks meanwhile)
- [x] `docs/plans/M0.md`, `docs/CHANGELOG.md`, README updated
- **DoD:** `pnpm setup:env && docker compose up -d --build` from a clean clone serves `https://localhost`; all checks green.

## M1 — Data and core

- [x] `docs/plans/M1.md`: full schema design (prompt §5.1)
- [x] Drizzle schema + migrations for every Phase 1 table; UUIDv7, bigint money, audit columns, FKs, checks
- [x] RLS on `app.tenant_id`; app role without UPDATE/DELETE on `audit_log`
- [x] Seed (prompt §5.6): tenant, outlet, 3 areas / 22 tables, stations, printers, roles + limits (W18), one user per role with dev PINs, 60+ item Sri Lankan menu, add-ons, combos, 2 price lists, payment methods, quick cash, cash settings, KDS timers, placeholder taxes + service charge
- [x] `packages/core` at 100% coverage: totals engine, splits, change, shift maths, Z aggregation, posting rules, permission/limit checks
- [x] Tests: RLS tenant isolation, migration up from empty
- [x] CLI: menu template/import with dry run (W16), user list/add/reset-pin/deactivate, audited (agent and shift commands in M7/M3)
- **DoD:** as above.

## M2 — Auth and devices (URS §3; W1, W6)

- [x] PIN login (argon2id + HMAC lookup), lockout after 5 tries per device (NFR-06)
- [x] DB sessions, httpOnly/Secure/SameSite=Strict cookies, CSRF, idle lock 2 min (FR-USR-02)
- [x] Device registration/pairing approved by manager PIN
- [x] Server-side role permissions with limits (FR-USR-04)
- [x] Inline manager approvals, single-use action-bound tokens (FR-USR-05, -06)
- [x] Clock in/out (FR-USR-07)
- [x] Audit log writer (FR-RPT-02, -03)
- [x] Tests incl. authorization matrix scaffold

## POS1 — Simple POS (owner request 2026-12-08; docs/plans/POS1.md)

- [x] PIN screen is the only start-up step; role from the PIN; clock in/out removed
- [x] No device pairing: a browser enrols as a terminal on the first counter (rate-limited)
- [x] Menu with prices per order type, add-ons with min/max/required (FR-ORD-04), sold out (FR-ORD-10)
- [x] Takeaway, dine-in (table + guests), delivery (charge from settings); rounds sent to the kitchen with tickets per station (FR-ORD-03)
- [x] Open orders across terminals; optimistic locking "changed by X" (rule 15)
- [x] Void line / void order with reason, "made?" and W6 approval (FR-VOID-01, -02)
- [x] Payment: several methods, cash change, card last 4, references; final bill per register; idempotent (FR-BIL-05..-08, -13)
- [x] On-screen receipt with browser print

## M3 — Shifts and cash (URS §12, §17; W2, W12, P2) · PARKED (owner: no shifts for now)

- [ ] Business day; open shift with float count by denomination (FR-CSH-01, -02)
- [ ] Drops, payouts (category), pay-ins with slips; drawer limit warning (FR-CSH-03, -04, -05)
- [ ] X report (FR-CSH-08), shift close with blind close, difference limit approval, handover (FR-CSH-06, -07, -09, -13)
- [ ] Z report Z-0001…, blocked until all shifts/orders closed, irreversible; journal posted in the same transaction (FR-CSH-10..12, FR-INT-01..03)
- [ ] Reports match P2 field for field
- [ ] CLI: `shift:list`, `shift:close` for a stuck shift (manager PIN, audited), `day:status`

## M4 — Floor plan and reservations (URS §4, §5; W3, W8 left, W4 right)

- [x] Areas as tabs, table shapes, status colours, phone list view (FR-TBL-01..05, -11) (POS2 slice C)
- [x] Open (guests, waiter), transfer, merge, move items, release (FR-TBL-06..10), MOVED notes (FR-TBL-12) (POS2 slice C)
- [ ] Staff reservations: create/edit/move/cancel, day timeline, floor markers, Seat, no-show, change table (FR-RES-04, -05, -07, -09, -11)
- [x] Live updates < 2 s (POS2 slice C)

## M5 — Order screen (URS §6, §10; W5, W5b, W5c, W6)

- [ ] Favourites, category rail, search, tiles, line editor (FR-ORD-01, -02, -17..-21)
- [ ] Rounds, add-ons, combos, courses, hold and fire, seats, sold-out, remove vs void (FR-ORD-03..-12)
- [x] More menu, open items (FR-ORD-22, -23) (POS2 slice A)
- [x] Manual discounts with limits, price lists (FR-PRM-01, -03, -10) (POS2 slice A)
- [ ] Customer attach; takeaway and delivery orders list with status flow (FR-ORD-13..-16)
- [x] Optimistic locking with "changed by X, reloaded"

## M6 — Kitchen (URS §7; W9)

- [x] Station routing, one ticket/card per station (FR-KIT-01)
- [x] KDS tabs, cards, item totals, timers, ADD-ON/CANCEL/MOVED cards (FR-KIT-02..-06)
- [ ] Held courses greyed as WAITING (FR-KIT-07; needs course firing)
- [x] Accept with estimate, reject line, unaccepted flash, auto-accept (FR-KIT-13..-15)
- [ ] Unaccepted alert to the waiter's and manager's devices (FR-KIT-14), acceptance on the floor plan (FR-KIT-13)
- [x] Sold-out from KDS with undo, recall within 30 min (FR-KIT-08, -09); per-line done times stored (FR-KIT-12)
- [ ] Screen/printer modes (FR-KIT-10; with M7 printing)
- [x] Waiter sees each station's status, estimate and rejected lines on the order and Open orders

## M7 — Printing (URS §13; P1, P2)

- [ ] Print agent v3: server link, pairing, revocable token, backoff, ack (prompt §6)
- [ ] Templates: pre-bill, bill, tax invoice, KOT/BOT with ADD-ON/CANCEL/MOVED/REPRINT, slips, X/shift/Z
- [ ] Queue, printer status in header, print-once (FR-PRN-05, -06, -09)
- [ ] Reprints with approval; drawer rules (FR-PRN-04, -07)
- [ ] Windows service + systemd unit, install guide; fake printer + ESC/POS→PNG tests

## M8 — Billing and payments (URS §9, §11; W10, W11)

- [x] Pre-bill, split by items/equally (FR-BIL-01..-03) (POS2 slice B)
- [ ] Split by seat (FR-BIL-04; needs seats FR-ORD-09)
- [x] Multi-method payments, quick cash, change, references (FR-BIL-05..-08, -10) (POS1)
- [ ] Tips (FR-BIL-11)
- [ ] Tax invoice, bill numbers, e-bill via outbox (FR-BIL-12..-14)
- [x] Voids and refunds with manager PIN and refund slip (RET1)
- [ ] Reopen a paid bill with approval and printed record (URS §11)

## M9 — Offline (URS §16)

- [ ] `docs/plans/M9.md` with sync conflict rules
- [ ] PWA cache, Dexie store, outbox, `/api/sync`, number blocks, banner (FR-OFF-01..-07)
- [ ] E2E with `web` and `db` containers stopped

## M10 — Hardening

- [ ] Security (prompt §9.4), performance (§9.3), accessibility, error handling (§9.5)
- [ ] Backup/restore test, operations runbook

## M11 — Final audit and deliverables

- [ ] Full quality audit (prompt §9) until green; `docs/QA_REPORT.md`
- [ ] `README.md`, `docs/INSTALL.md`, `docs/PHASE2_NOTES.md`
- [ ] Push `phase-1-pos`, open the PR

## Phase 2 (docs/PROMPT_PHASE2.md; decisions docs/PHASE2_DECISIONS.md)

### P2-QR — QR ordering and back-office QR cards (owner request 2026-12-11; docs/plans/P2-QR.md)

- [x] Three folders: POS + kitchen in `apps/web`, back office `apps/web/src/app/admin` (`/admin`), guests `apps/guest` (`/g`)
- [x] `pos_guest` database role with minimal grants and restrictive policies (migration 0013), isolation tests
- [x] Signed, rotatable table QR tokens (`@pos/security/qr`)
- [x] Back-office login: email + password (argon2id), lockout, `bo_session`, CSRF, audit (B1); dev logins in the seed
- [ ] Owner TOTP, password resets and `pnpm cli user:reset-password` (B1, B3; P2-1)
- [x] Back office · Floor plan & QR: QR ordering on/off, approve every round, per-table QR on/off, new QR, print one or all cards (A6, browser print)
- [ ] QR cards as Gotenberg PDFs (B6; P2-3)
- [x] Guest menu at `/g/t/<token>`: browse any time, order only while the table is open and QR is on (FR-QR-02, -03, -08)
- [x] First order of a seating waits for the waiter; later rounds go straight to the kitchen (D2, FR-QR-04); owner 2026-12-11: every order waits by default
- [x] Owner 2026-12-11: POS idle lock 15 minutes; the kitchen monitor never locks for kitchen staff
- [x] Owner 2026-12-11: order from a free table; accepting opens the table; repeating POS alerts for calls and QR orders; compact guest app with cart icon
- [x] Guest order status, running items total, Call waiter / Ask for the bill (FR-QR-05, -07)
- [x] Limits: quantities, lines, 5 orders per table per 10 minutes, rate limits, 100 kB bodies (FR-QR-10)
- [x] POS: QR inbox (approve / turn down / calls done), floor plan marks tables with something waiting
- [ ] Read-only guest Socket.IO namespace (guests poll every 5 s for now)
- [ ] Combo items on the QR menu
- [ ] Table code (D3, off by default) and takeaway QR (D5)
