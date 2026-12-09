# STALLS — Several stalls in one outlet (owner request 2026-12-10)

The owner wants a food stall, an ice cream stall and a juice bar in the POS.

## Owner decisions (2026-12-10)

- **One cashier, one bill:** any POS sells from every stall on one bill, like a food court. Bill numbers, payments, the cash drawer and the day stay per outlet.
- **Accounting unchanged:** one Z report and one journal for the outlet. Reports break sales down per stall.
- **Staff work any stall:** cashiers sell from all of them, and kitchen staff pick their stall's screen.
- **Demo stalls:** Food stall, Ice cream stall, Juice bar (the Bar stays).

## Design

A stall is a **station** (`stations`). Stations already route each item to its own kitchen ticket and KDS screen (FR-KIT-01). There is no new table and no migration.

- Seed: `KITCHEN` is renamed "Food stall". New stations `ICE` (Ice cream stall) and `JUICE` (Juice bar). The Drinks category moves to the Juice bar. New categories: Smoothies (Juice bar, 3 items) and Ice cream (6 items), plus a Toppings add-on group. 75 items in all.
- POS: `MenuCategory.stationId`. A stall dropdown in the header (owner 2026-12-10) picks one stall. The POS shows only that stall's categories, and search stays inside it. The choice is kept per device (`localStorage` `pos.stall`).
- KDS: the stall tabs are the station tabs. Each stall's sold-out list shows only its own items.
- Per-stall sales: every order line already stores its `station_id`. The Z report (M3, parked) groups sales by it.

## Out of scope

- Per-stall bill numbers, cash drawers or Z reports, and separate books per stall. The owner chose one bill and one set of books.
- Restricting users to one stall.
- The per-stall sales report itself, which comes with the Z report (M3).
