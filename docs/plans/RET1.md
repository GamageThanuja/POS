# RET1 — Returns, PIN for every void, new theme (owner request 2026-12-09)

The owner asked for a new colour theme, a way to return a paid order, and a
manager PIN to approve every return and every void. This covers the refund
half of POS2 slice E; reopening a paid bill is still to do.

## Owner decisions (2026-12-09)

- **PIN for every void and return**, even when a manager or the owner is logged
  in. A cashier or waiter needs a manager's (or the owner's) PIN; a manager or
  the owner may type their own PIN to confirm. Other approvals (discounts, price
  changes, reprints) are unchanged and still need someone else's PIN.
- **Money back by any method**, starting with the method the bill was paid by
  (the largest payment). Card refunds keep the last 4 digits, LankaQR and Bank a
  reference: recorded, not processed (rule 7).
- **Theme:** #fafafa, #f7f7f7, #dddddd, #a2c3d3, #1e97cc, in light and dark modes.

## Design

- **Core:** `@pos/core/auth` adds `ALWAYS_PIN` (`order.void_line`,
  `order.void_order`, `bill.refund`), `requiredApproval()` (an `allow` becomes
  `approval` for these) and `canGivePin()` (the approver must be allowed outright;
  only for these may they be the requester). `@pos/core/refund`
  `computeRefund()` works out a return from the bill lines:
  - shares are cumulative (`share(p + q) − share(p)`, half up), so returns made
    in several goes add up to the bill to the cent;
  - net, service charge and every tax are reversed by share (owner decision
    2026-12-08); income per report group is net less the inclusive tax;
  - a combo's parts follow their combo; a part can't be returned alone;
  - the bill's rounding follows the value returned;
  - **the delivery charge goes back with the last return** (the one that
    returns everything left). Partial returns give back line shares only. This
    is our reading of "by share"; ask the owner if it should differ.
- **Database (0012):** `bill_lines.tax_detail` (each tax by id, written for
  every new bill, backfilled for bills with one tax or none; bills with several
  taxes from before stay null and can't be returned); `refunds.delivery_minor`,
  `card_last4`, `reference`, `client_id` (unique per tenant: idempotency).
  Refunds stay append-only (0002).
- **API:** `GET /api/bills?q=` (paid bills), `GET /api/bills/[id]/returns` (what
  is left, earlier returns), `POST /api/bills/[id]/returns` (W6 token bound to
  `{billId, clientId, lines, methodId, reason}`; returns the refund slip). All
  need `bill.refund` (waiters: 403).
- **Refund row:** today's open business day (FR-VOID-04: it reports on the day
  it is given back), no shift while M3 is parked, requester and approver, an
  audit row `bill.refunded` with the approver.
- **Screen:** More → "Return a bill": search, choose items and how many
  (or Everything), money back by, reason, live amount from `computeRefund`,
  then W6, then the refund slip (print at 80 mm, signature line).

## Tests

- `packages/core/src/auth/permissions.test.ts`, `src/refund/refund.test.ts`
  (100% coverage, balanced reversing journal).
- `apps/web/src/lib/server/pos/returns.test.ts`: share amounts, cashier refused
  as approver, manager self-confirm, idempotent retry, over-return refused,
  card digits required, waiter 403. `pos.test.ts`, `pos2.test.ts`: manager voids
  now go through W6.
- `e2e/pos.spec.ts`: cashier returns one of two items with a manager PIN.
