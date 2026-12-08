# POS1: Simple POS, PIN to order to payment (plan)

Owner request (2026-12-08): before M3 continues, simplify the start-up and finish a working POS.
The owner's answers are marked **(owner)**.

## 1. Decisions

- **(owner)** **The PIN screen is the only start-up step.** A PIN identifies the user and their role (owner, manager, cashier, waiter, kitchen). Clock in/out is removed from the screen and the API. The `clock_events` table stays for a later attendance feature (FR-USR-07 is deferred).
- **(owner)** **No device pairing for now.** The first visit from a browser enrols it automatically as an active **terminal** on the outlet's first counter (`POST /api/devices/enrol`). This keeps the device-bound session, the per-device PIN lockout and the bill numbering per register, so manager-approved pairing can come back later without schema changes.
  - Enrolment is rate-limited per client address. Without that limit, clearing the device cookie would reset the PIN lockout.
  - When the server runs more than one outlet, enrolment is refused, because there is no picker yet.
- **(owner)** **No shifts for now.** Sales are recorded without a shift (`bills.shift_id` and `payments.shift_id` are nullable). The M3 shift and cash services are parked in `git stash` ("M3 shifts/cash services WIP"). Their schema migrations 0008/0009 and the business-day helper stay, because billing needs them.
- **(owner)** **Order and pay first.** Floor plan editing, KDS screens, printing through the agent, offline mode, discounts, splits, refunds and the Z report come later, in that milestone order.
- The business day opens on the first order (FR-CSH-10) and stays open until a Z report exists, which comes with the parked M3 work.

## 2. Flows

1. **PIN.** Enter a PIN on `/login`. Login opens the session and goes straight to `/`, the POS. Kitchen staff see a "no POS access yet" screen with Lock.
2. **New order.** Choose the order type:
   - **Takeaway:** a customer name, which the DB requires;
   - **Dine-in:** a table, picked from a grid of the free tables in each area, plus the number of guests;
   - **Delivery:** name, phone and address. The delivery charge comes from the `delivery` setting (fixed mode, or a zone picked from the list).
3. **Menu.** Category tabs and item buttons, with prices from the price list for that order type, else the item price. Sold-out items are disabled. Items with add-on groups open a picker that enforces each group's min/max and required rules (FR-ORD-04). **Combos are not offered yet** (FR-ORD-05 comes later).
4. **Cart.** Draft lines are held on the screen: change quantity, add a note, remove. Totals are previewed live with the same `@pos/core` totals engine the server uses.
5. **Send** (FR-ORD-03). Saves the draft lines as a new round with status `sent`. It creates one `kitchen_tickets` row per station, with its lines, ready for the KDS milestone, and marks a dine-in table occupied. All courses fire at once; hold and fire (FR-ORD-08) is deferred.
6. **Open orders.** A list of running orders (table or name, number, total), so any terminal can resume one and add another round.
7. **Void.** A sent line can be voided with a reason and the "already made?" flag. A whole order can be voided only while it has no bill. Both need the W18 permission (`order.void_line`, `order.void_order`), which by default needs a manager approval through W6 (FR-USR-05, -06, FR-VOID-01, -02).
8. **Pay** (W11, FR-BIL-05..-08). This needs `payment.take`, so waiters cannot pay.
   - Choose the methods: Cash, Card (last 4 digits), LankaQR or Bank (reference). The credit method "Customer account" and the methods behind feature flags are hidden.
   - The quick cash keys come from the `quick_cash` setting.
   - Change is computed by `settle()`. One request records the whole settlement atomically:
     - a final bill numbered per register (`A-000001`, FR-BIL-13), with its bill lines and bill taxes;
     - the payments;
     - the order closed as `paid`, and the table freed;
     - the audit rows.
9. **Receipt.** The paid bill is shown on screen with a **Print** button that uses the browser's print dialog (80 mm layout). Printing through the print agent comes with M7.

## 3. API (all session-bound; mutations need CSRF; every mutation is idempotent)

| Route                             | Permission           | Notes                                                                    |
| --------------------------------- | -------------------- | ------------------------------------------------------------------------ |
| `POST /api/devices/enrol`         | public, rate-limited | replaces register/approve/outlets/me                                     |
| `GET /api/pos/menu`               | session              | menu, add-ons, payment methods, totals config, POS settings              |
| `GET /api/pos/tables`             | session              | areas, tables, status, current order                                     |
| `GET /api/orders`                 | session              | open orders with totals                                                  |
| `POST /api/orders`                | `order.take`         | `clientId` (UUIDv7) = idempotency key; creates and sends round 1         |
| `GET /api/orders/[id]`            | session              | order, lines, totals                                                     |
| `POST /api/orders/[id]/lines`     | `order.take`         | `version` check (rule 15); line ids from the client make a retry a no-op |
| `POST /api/orders/[id]/void-line` | `order.void_line`    | W6 approval bound to {line, reason, made}                                |
| `POST /api/orders/[id]/void`      | `order.void_order`   | W6 approval bound to {order, reason}                                     |
| `POST /api/orders/[id]/pay`       | `payment.take`       | `clientId` → `bills.client_id`; a retry returns the same bill            |

Prices, tax rates, add-on prices and totals are always recomputed on the server from the database. The client only sends ids, quantities and notes.

## 4. Core (tests first, 100% coverage)

- `@pos/core/order`:
  - `validateAddons(groups, selectedOptionIds)` checks min/max/required per group and that each option belongs to the item and is active. It returns the add-on lines and their price total.
  - `unitPrice(base, addons)`.

## 5. Tests

- `packages/core`: unit tests for the add-on rules.
- `apps/web` integration (real `Request`s through `test/client.ts`):
  - enrolment;
  - login with no pairing;
  - the clock route is gone;
  - takeaway create → pay (W5/W11 totals and change);
  - dine-in send, add a round, then pay, with the table freed;
  - idempotent create and pay;
  - stale version → 409;
  - void line and void order need approval;
  - a waiter cannot pay;
  - a sold-out or wrong-outlet item is refused;
  - required add-ons are enforced.
- The authorization matrix covers every new route.
- E2E: PIN → takeaway order → cash payment → receipt; lockout; idle lock.

## 6. Out of scope here (listed in the changelog)

Out of scope here (listed in the changelog):

- combos;
- open items;
- price overrides;
- discounts;
- splits and pre-bills;
- course hold and fire;
- table transfer, merge and floor-plan view;
- KDS screens;
- print agent printing;
- offline mode;
- refunds and reopen;
- shifts, the X and Z reports and journal posting;
- tips and customer-account payments;
- device pairing;
- clock in/out.
