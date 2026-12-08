# POS2 — Finish the POS (owner request 2026-12-08)

The owner asked to "finish what is not built yet" after POS1, in a green and
black theme. This plan covers everything POS1 listed as out of scope. It is
built in slices, each committed on its own with tests, in this order.

| Slice | What                                                                                                                                                 | URS                                           |
| ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| Theme | Black chrome, green brand accent (`--ink`, `--brand`, `--brand-soft`)                                                                                | —                                             |
| A     | Manual discounts (line and bill, % or amount, reasons, role limits, W6), price change, price lists on the order, open items, combos, More menu       | FR-PRM-01, -03, -10, FR-ORD-02, -05, -22, -23 |
| B     | Pre-bill, split bill (by items, equally), each part paid on its own                                                                                  | FR-BIL-01..-04                                |
| C     | Floor plan (areas, table status), transfer table, merge tables, move items                                                                           | FR-TBL-01..-12                                |
| D     | Kitchen display (KDS): tickets per station, bump, recall, sold out                                                                                   | FR-KIT-01..-09, -13..-15                      |
| E     | Refunds (whole or lines, per method) and reopen a paid bill                                                                                          | FR-BIL-15.., FR-USR-06                        |
| F     | Shifts and cash (M3, unstashed): open with float, drops, payouts, pay-ins, X report, shift close, Z report with the day's journal in one transaction | FR-CSH-01..-13, FR-INT-01..-03                |
| G     | Printing through the print agent: bill, KOT/BOT, X/shift/Z (browser print stays as fallback)                                                         | FR-PRN-*                                      |
| H     | Offline cashier terminal: Dexie store, outbox to `/api/sync`, terminal number blocks                                                                 | FR-OFF-01..-05                                |

## Decisions

- **Discount limits:** the W18 rule for `order.discount` is a percent. An
  amount is turned into a percent of what it applies to, rounded **up** to two
  places (`@pos/core/order discountPercent`), so rounding never slips a
  discount past a limit. The approval token binds that percent and the exact
  discount.
- **Removing a discount** needs no approval (it raises the price) and is audited.
- **Open items:** one manager approval covers all open items of one send, bound
  to their ids, names and prices; the limit compares the most expensive.
  Report group "Open items". Station "No ticket" prints nothing.
- **Combos:** the combo line carries the price (combo price + extras) and no
  ticket. Each component is its own line at price 0 under it
  (`parent_line_id`) and goes to its own station. Voiding the combo voids its
  parts; a part alone can't be voided, discounted or repriced.
- **Price list change** reprices menu lines still on list prices:
  new unit = old unit − old list price + new list price, so add-ons and combo
  extras stay. Lines priced by hand and open items keep their price.
- Accounting behaviour (refund postings, Z journal) follows the owner decisions
  already in `TODO.md`; anything not covered there is asked, not guessed.
