# Restaurant POS – User Requirements Specification

Dec 5, 2026 · @Thanuja Gamage

Version 1 is a web-based restaurant POS for dine-in, takeaway and delivery. It covers a live floor plan, kitchen and bar screens backed by printed KOT/BOT tickets, QR ordering at the table, online table booking, billing with split bills and loyalty, cash and shift control with X and Z reports, and a local print agent for instant printing. Self-service kiosks and card-terminal integration are out of scope.

## 1. Scope

Version 1 runs one restaurant outlet with several cashier terminals, waiter tablets and phones, and kitchen and bar screens, all on the same web application. The client's reference is the restaurant part of the Odoo POS demo video, without its self-service kiosk.

**In scope**

- Floor plan with live table status, transfer, merge and split
- Online table booking shown on the floor plan
- Dine-in, takeaway and delivery orders, including adding items to a running table
- Combo menus, add-ons, item notes and course control
- KOT/BOT tickets and kitchen and bar preparation screens
- QR ordering by customers at the table
- Bills, split bills, service charge, tax, multiple payment methods
- Price lists, discounts, coupons, gift cards and loyalty points
- Voids and refunds with manager approval
- Cash and shift control: float, drops, payouts, pay-ins, X report, shift close, Z report
- Local print agent for silent printing, cash drawer and print queue
- Menu and settings back office, reports, audit log
- Offline billing when the internet drops
- Posting sales and payments to the existing finance and inventory modules

**Out of scope for version 1**

- Self-service kiosks
- Card-terminal integration: card, bank and QR-wallet payments are recorded, not sent to a payment device or gateway
- Inventory, purchasing and accounting screens (they stay in the existing modules)
- Sinhala and Tamil text on printed tickets
- Third-party delivery platforms (orders from them are entered by hand)

**Terms used**

| Term | Meaning |
| --- | --- |
| KOT / BOT | Kitchen / bar order ticket, printed at that station |
| KDS | Kitchen display screen: the preparation screen in the kitchen or bar |
| Running table | A table with an open, unpaid order |
| Float | Fixed change put in the drawer when a shift opens |
| Cash drop | Cash moved from the drawer to the safe; still belongs to the shift |
| Payout | Cash taken from the drawer to pay an expense |
| Pay-in | Cash added to the drawer, such as extra change |
| X report | Mid-shift summary; changes nothing |
| Shift close | End of a cashier's shift: counted cash vs expected |
| Z report | End-of-day report; closes the business day |
| Void | Removing an item already sent to the kitchen or bar |

## 2. System overview

![System overview](wireframes/system-overview.png)

Orders from tablets and QR menus reach the printers through the server and the cashier PC's print agent. If the internet drops, the cashier PC keeps billing and printing on its own and syncs later (section 16).

## 3. Users and roles

Every action is done by a named user, and sensitive actions need a manager's PIN at the moment they happen. Roles are fixed in version 1; the owner can switch each permission on or off per role.

| Role | Main work | Can do without approval |
| --- | --- | --- |
| Owner / Admin | Settings, menu, users, reports | Everything |
| Manager / Supervisor | Runs the floor and the cash | Approve voids, refunds, discounts, reprints; cash drops and payouts; X and Z reports; reopen a bill |
| Cashier | Bills and payments at the counter | Open and close own shift, take payment, split bills, pay-ins, X report |
| Waiter / Captain | Takes orders on a tablet or phone | Open tables, approve QR orders, add items, send to kitchen and bar, transfer and merge own tables, print a bill once |
| Kitchen / Bar staff | Works the preparation screen | Bump orders from To cook to Ready, mark items sold out |

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-USR-01 | Users log in to a terminal with a 4–6 digit PIN; the back office uses email and password. | Must |
| FR-USR-02 | The terminal returns to the PIN screen after a set idle time (default 2 minutes) so waiters can share a device. | Must |
| FR-USR-03 | The owner creates users, assigns one role each and can deactivate a user without deleting their history. | Must |
| FR-USR-04 | A role's permissions are switches in settings (for example "waiter may give discounts up to 5%"). | Should |
| FR-USR-05 | When a user lacks a permission, the screen asks for a manager PIN and a reason, then completes the action under the user's name with the approver recorded. | Must |
| FR-USR-06 | Actions needing approval by default: void after sending, refund, discount above the role's limit, deleting a paid bill line, reprinting a bill after payment, reopening a closed bill, opening the drawer with no sale, cash drop, payout. | Must |
| FR-USR-07 | Staff clock in and clock out on the PIN screen; times feed the shift and staff reports. | Should |

## 4. Floor plan and tables

The floor plan is the POS home screen: it shows every table where it stands in the room, coloured by status, on cashier screens, tablets and phones. Tapping a table opens its order. See wireframe W3.

**Table colours**

| Status | Colour | Shown on the table |
| --- | --- | --- |
| Free | Green outline | Seats, e.g. 0/4 |
| Reserved soon | Blue outline | Booking time and name, e.g. "19:30 Perera (4)" |
| Occupied | Orange | Guests/seats, order total, minutes since seated |
| Bill printed | Purple | Bill total |
| Needs attention | Red flash | Item ready to serve, or waiter called from QR menu |

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-TBL-01 | The admin draws each floor or area (Main hall, Terrace, Bar, Pool side) on a grid, placing tables by drag and drop. | Must |
| FR-TBL-02 | Each table has a number or name, shape (square, round, oval, long), size and seat count. | Must |
| FR-TBL-03 | Areas appear as tabs across the top of the floor plan. | Must |
| FR-TBL-04 | On phones the floor plan switches to a list or grid of table tiles in the same order. | Must |
| FR-TBL-05 | Table status and totals update on every device within 2 seconds of a change. | Must |
| FR-TBL-06 | Opening a free table asks for the number of guests (can be skipped) and assigns the waiter. | Must |
| FR-TBL-07 | Transfer table: when a guest asks to change seats (for example from the Terrace to a Window table), move the whole order, guest count and any booking to a table in any area. If the new table is occupied, the orders merge. The kitchen and bar screens show the new table on open orders. | Must |
| FR-TBL-08 | Move items: move selected lines to another table or a new order (a guest moves). | Must |
| FR-TBL-09 | Merge tables: join two or more tables into one order for a large group; they show linked on the plan. The waiter starts it from More > Merge tables on the order screen (wireframe W5b), then taps the other tables on the floor plan; their open items move onto one order and the kitchen screens show the joined table. | Must |
| FR-TBL-10 | Release table: free an empty table opened by mistake. Only allowed while nothing has been sent. | Must |
| FR-TBL-11 | A filter shows only my tables for the logged-in waiter. | Should |
| FR-TBL-12 | Transfers, merges and moves are logged and reprint a "MOVED TO TABLE x" note at the kitchen for open items. | Should |

## 5. Table reservations

Customers book a table on a public booking page; staff add phone bookings in the POS. Every booking appears on the floor plan so the table is held. See wireframe W4.

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-RES-01 | A mobile-friendly booking page lets the customer pick party size, area (Window, Terrace, Main…), date and a free time slot, then enter name, phone and an optional note. | Must |
| FR-RES-02 | Only slots with a free table that fits the party are offered. Slot length (default 90 minutes), opening hours and the latest booking time are set by the admin. | Must |
| FR-RES-03 | The customer gets a confirmation by SMS and email with a cancel link. | Must |
| FR-RES-04 | Staff create, edit, move and cancel bookings from a bookings list and a day timeline in the POS. | Must |
| FR-RES-05 | A table with a booking within the next 60 minutes shows the time and name on the floor plan (configurable window). | Must |
| FR-RES-06 | A new online booking shows a pop-up notification on POS screens. | Must |
| FR-RES-07 | On arrival, staff tap "Seat" to open the table with the booked guest count; a no-show is marked after 15 minutes (configurable). | Must |
| FR-RES-08 | A reminder SMS is sent 2 hours before the booking. | Should |
| FR-RES-09 | The admin can block dates or areas (private events) and limit online bookings per slot. | Should |
| FR-RES-10 | Booking history per customer (visits, no-shows) links to the loyalty profile. | Could |
| FR-RES-11 | Change table: staff can move a booking to another table or area before arrival (the customer phones to ask for a window seat) or when the guest arrives. Once seated, a change uses Transfer table (FR-TBL-07) and the booking moves with the order. The customer gets an updated confirmation if the area changes before arrival. | Must |
| FR-RES-12 | Table picker: after choosing guests, date and time, the customer sees a simplified, read-only floor plan of each bookable area with the same table shapes as the staff floor plan. Free tables that fit the party can be tapped; booked and too-small tables are greyed. No staff names, totals or other guests' details are shown. The chosen table is held for 5 minutes while the customer enters their details. | Should |
| FR-RES-13 | Setting per outlet: customers pick an exact table, pick an area only, or let the restaurant assign the table. Whichever is set, staff can still move the booking (FR-RES-11). | Must |

## 6. Order taking

Waiters and cashiers build orders on one order screen: menu on the right, the order on the left, actions underneath (wireframes W5 and W5b). Items stay on the order as "not sent" until the user presses Send, which prints the KOT/BOT and updates the kitchen and bar screens.

**Order types**

| Type | Started from | Needs |
| --- | --- | --- |
| Dine-in | A table on the floor plan | Guest count |
| Takeaway | Takeaway button | Customer name; phone optional; ready time |
| Delivery | Delivery button | Customer name, phone, address, delivery charge, rider |

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-ORD-01 | Menu shows categories and sub-categories (Food > Mains, Drinks > Wine) as tiles with photo, name and price, plus a search box. | Must |
| FR-ORD-02 | Tapping an item adds 1; tapping again adds 1 more. Tapping an order line opens a line editor with − and + buttons, note, add-ons, and a keypad (only when needed) for larger quantities, a line discount % and price (price change needs permission). | Must |
| FR-ORD-03 | Adding to a running table: new items are added under a "Round 2, 3…" divider and only new items are sent on the next Send. | Must |
| FR-ORD-04 | Add-ons (modifiers): an item can have required and optional choice groups, e.g. Size (Regular/Large, required), Extras (Cheese +Rs. 150, Egg +Rs. 100), Remove (No onion, No chilli). Prices of add-ons add to the line. | Must |
| FR-ORD-05 | Combo menus: a combo has fixed price and choice groups (Starter, Main, Dessert, Drink); each choice may carry an extra charge. Each component goes to its own station. | Must |
| FR-ORD-06 | Item note (free text, "less spicy") prints on the KOT/BOT; internal note stays on screen only; customer note prints on the bill. | Must |
| FR-ORD-07 | Courses: each line has a course (Starter, Main, Dessert, Drinks); the KOT groups items by course. | Must |
| FR-ORD-08 | Hold and fire: "Send" sends drinks and starters now and holds later courses; "Fire mains" sends the held course. Held items show on the KDS greyed as "waiting". | Should |
| FR-ORD-09 | Seat numbers (optional): a line can be tagged to seat 1, 2… for split by seat and correct serving. | Could |
| FR-ORD-10 | Sold-out items show greyed and cannot be added; the kitchen can mark sold out from the KDS. | Must |
| FR-ORD-11 | Items not yet sent can be removed freely; sent items can only be voided (section 11). | Must |
| FR-ORD-12 | A "Repeat round" button re-adds the drinks of the last round. | Could |
| FR-ORD-13 | Takeaway and delivery orders appear in an Orders list with status New → Preparing → Ready → Collected / Out for delivery → Done, and can be paid before or after preparation. | Must |
| FR-ORD-14 | Delivery orders add a delivery charge (fixed or by zone) and print the address and phone on the bill. | Must |
| FR-ORD-15 | Each order gets a number per day (e.g. 1024) printed on the KOT/BOT and bill. | Must |
| FR-ORD-16 | The order screen shows a running total with service charge and tax at all times. | Must |
| FR-ORD-17 | Touch sizes: item tiles at least 15 mm square with at least 8 px between them (4 to 5 per row on a 15-inch screen); every button at least 44 px high; category tabs at least 56 px high. | Must |
| FR-ORD-18 | A Favourites tab opens first and holds the outlet's 15 to 20 best sellers, set by the manager or filled from last month's sales. | Must |
| FR-ORD-19 | Everyday actions sit on the order screen: Send to kitchen, Pre-bill and Pay as the largest buttons at the bottom right, and Customer, Discount, Split bill and More above the totals. Less frequent actions are only under More, never in both places. The Pre-bill button can be hidden for quick-service outlets. Remove, Void and other destructive actions are small, coloured red and placed away from the main buttons. | Must |
| FR-ORD-20 | Every tap gives feedback: the tile flashes and the new line highlights, with an optional click sound, so staff do not tap twice. | Must |
| FR-ORD-21 | Search matches any part of an item's name or its short code as the user types ("kot" finds every Kottu) and shows results as the same large tiles. | Must |
| FR-ORD-22 | A More button opens the less frequent actions as large buttons: coupon or gift card, loyalty points, move items, merge tables, transfer table, guests and customer note, fire next course, and void order (red, manager PIN). The Discount button and Coupon open their own pop-ups with the number pad or keyboard (wireframe W5b). | Must |
| FR-ORD-23 | Open item: a "+ Open item" button on the order screen adds something not on the menu (fish of the day, corkage): name, price, quantity, course, station (kitchen, bar or no ticket), tax group and note (wireframe W5c). It prints on the KOT/BOT and the bill like any item. The roles allowed and the price limit without a manager PIN are set in the back office, and every open item appears in the Open items report. | Must |

## 7. Kitchen and bar

Every sent item goes to its station both ways: a preparation screen (KDS) that staff work from, and a printed KOT or BOT as backup and for stations without a screen. Each menu item belongs to one station (Kitchen, Bar, Pastry…); stations can be added. See wireframe W9 and the samples in section 20.

**Order flow at a station**

1. The waiter presses Send (or a waiter approves a QR order): the station's ticket prints and the order appears on its screen under **New**, with an alert sound.
2. The chef or station lead taps **Accept**, optionally choosing an estimated time (10, 15, 20 or 30 minutes). The order moves to **Cooking**, and the waiter's device shows "Accepted" with the estimate.
3. The cook taps each item as it is done; when all items are done the card moves to **Ready**, and the waiter's device and floor plan show "Ready".
4. The waiter serves and taps Served; the card moves to **Completed**.

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-KIT-01 | Items route to stations by their menu setting; one Send produces one ticket and one card per station (KOT to kitchen, BOT to bar). | Must |
| FR-KIT-02 | KDS shows a card per order and station: table or order type, order number, waiter, guest count, minutes since sent, items with quantity, add-ons and notes, grouped by course. | Must |
| FR-KIT-03 | KDS tabs: New, Cooking, Ready, Completed and All, with counts. A side panel totals each item across all open orders ("Kottu x 7"). | Must |
| FR-KIT-04 | Card timer turns amber after 10 minutes and red after 20 (configurable per station). | Must |
| FR-KIT-05 | Add-on rounds show as a new card labelled ADD-ON for the same table. | Must |
| FR-KIT-06 | A void prints a CANCEL ticket at the station and strikes the item through on its card in red. | Must |
| FR-KIT-07 | Held courses show greyed as WAITING until fired. | Should |
| FR-KIT-08 | Kitchen staff can mark an item sold out from the KDS; it greys out on all order screens. | Must |
| FR-KIT-09 | Recall: a completed card can be brought back for 30 minutes. | Should |
| FR-KIT-10 | Each station chooses: screen and printer, screen only, or printer only. If the screen is offline the printer still prints. | Must |
| FR-KIT-11 | KDS runs in a browser on a tablet or wall screen and works by touch; a bump bar is not required. | Must |
| FR-KIT-12 | Preparation times are stored per item for the kitchen performance report. | Should |
| FR-KIT-13 | A new order must be accepted at its station before cooking starts. Acceptance records who accepted it, when, and the estimated time, and shows on the waiter's device, the floor plan and the customer's QR order status. | Must |
| FR-KIT-14 | An order not accepted within 3 minutes (configurable) flashes on the station screen and alerts the waiter and the manager. A station can be set to accept automatically (for example the bar). | Must |
| FR-KIT-15 | Before accepting, the chef can reject a line with a reason (for example out of stock). The waiter is alerted to offer the guest something else, and the line is voided with manager approval. | Should |

## 8. QR ordering at the table

Each table has a printed QR code that opens that table's menu on the customer's phone; no app or login is needed. Orders join the table's running order only after a waiter has checked that the guests are really at the table, so a QR code photographed or posted somewhere else cannot send food to the kitchen. See wireframes W7 (customer) and W8 (waiter).

**How a QR order is checked**

1. Guests are seated and the waiter opens the table on the POS. Only now does that table's printed QR code accept orders. If table codes are switched on, the POS shows a 4-digit code for this seating, which the waiter tells the guests or prints on a small welcome slip.
2. A guest scans the QR code, picks items and taps Order, entering the table code the first time if codes are on.
3. The order waits under **Pending QR orders** on the POS; the table flashes on the floor plan and its waiter is alerted.
4. The waiter checks the guests are at the table and taps **Approve**: the order goes to the kitchen and bar screens, where the chef accepts it as usual. **Reject** (with a reason) cancels it, and it never reaches the kitchen.
5. Later rounds from the same seating go straight to the kitchen. When the bill is paid and the table is closed, the QR code stops taking orders until the next seating.

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-QR-01 | The back office generates one QR code per table (URL with a signed table token) as a printable PDF table card. | Must |
| FR-QR-02 | The customer menu shows categories, photos, descriptions, prices, add-ons and sold-out items, in English. | Must |
| FR-QR-03 | The customer adds items with notes to a cart and taps Order; the order lands on the table as "QR order – to confirm". | Must |
| FR-QR-04 | The first QR order of each seating goes to Pending QR orders on the POS and reaches the kitchen only when a waiter approves it. Later rounds from the same seating go straight through (setting: require approval for every round). | Must |
| FR-QR-05 | Waiters get a notification and the table flashes red on the floor plan when a QR order arrives. | Must |
| FR-QR-06 | The customer can see what the table has ordered so far and the running total. | Must |
| FR-QR-07 | Buttons "Call waiter" and "Ask for the bill" notify staff and flash the table. | Should |
| FR-QR-08 | A table's QR code accepts orders only while staff have the table open, and stops when the bill is paid and the table is closed. Scanning a closed table shows the menu to browse with "Please ask our staff to seat you" and no Order button. | Must |
| FR-QR-09 | Customers do not pay in the QR menu in version 1 (no payment gateway); payment is taken by staff. | Must |
| FR-QR-10 | Limits against misuse: max quantity per item per order, and staff can disable QR ordering per table. | Should |
| FR-QR-11 | A takeaway QR code (counter, website) lets customers place pick-up orders with name and phone; they reach the kitchen only after staff confirm them and are paid at the counter. | Could |
| FR-QR-12 | Table code (optional setting, off by default): opening a table creates a 4-digit code that changes every seating. The POS shows it and can print it on a welcome slip; the customer enters it once before the first order. | Should |
| FR-QR-13 | Pending QR orders show table, items, time and the guest's phone note; the waiter can Approve, edit quantities, or Reject with a reason (not at table, duplicate, test). The customer's phone shows the result. | Must |
| FR-QR-14 | A pending QR order not approved within 5 minutes (configurable) alerts the manager. Approvals and rejections are kept in the audit log. | Must |

## 9. Billing and payments

A table can print a guest bill (pre-bill) at any time, be split several ways, and be paid with any mix of methods. Card, bank and QR-wallet payments are recorded with a reference; the POS does not connect to the card machine. See wireframes W10 and W11.

**Bill totals, in this order**

1. Subtotal of items and add-ons
2. Less discounts (line and bill)
3. Plus service charge (default 10%, on dine-in only; configurable per order type)
4. Plus taxes, each with its own rate and name, set by the admin as the law requires
5. Plus delivery charge (delivery orders)
6. Rounding to the nearest Rs. 1 (configurable)

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-BIL-01 | Pre-bill: prints the guest bill (marked "Not a receipt") so the customer can check it before paying, and marks the table "Bill printed". Items can still be added; reprinting after a change shows the new total. | Must |
| FR-BIL-02 | Split bill by items: tick lines (or part quantities) into separate bills, each paid on its own. | Must |
| FR-BIL-03 | Split bill equally: divide the total by N guests; the last share absorbs rounding. | Must |
| FR-BIL-04 | Split by seat when seat numbers were used. | Could |
| FR-BIL-05 | Payment methods (admin-defined list): Cash, Card, Bank transfer, LankaQR / wallet, Customer account (credit), Gift card, Loyalty points. Each method is marked cash or non-cash for the drawer. | Must |
| FR-BIL-06 | Several methods on one bill (e.g. Rs. 5,000 card + rest cash); remaining and change are shown live. | Must |
| FR-BIL-07 | Quick cash buttons for exact amount and common notes (Rs. 1,000 / 2,000 / 5,000). | Must |
| FR-BIL-08 | Non-cash payments ask for an optional reference (card last 4 digits, approval code, transfer ref). | Must |
| FR-BIL-09 | Customer account payments need a selected customer with credit allowed and a limit; the balance posts to finance as a receivable. | Should |
| FR-BIL-10 | Validating payment prints the final bill (copies set per outlet), opens the drawer for cash, closes the order and frees the table. | Must |
| FR-BIL-11 | Tips can be added as a separate line, recorded per waiter, and are not part of sales. | Should |
| FR-BIL-12 | A tax invoice with customer name, address and tax number can be printed or emailed on request. | Must |
| FR-BIL-13 | Bill numbers are sequential per outlet and never reused; voided bills keep their number. | Must |
| FR-BIL-14 | E-bill: send the bill by SMS or email instead of or as well as printing. | Should |

## 10. Discounts, price lists, coupons, gift cards and loyalty

All price changes come from rules the owner sets up in the back office, so staff apply them with one tap and every rupee given away shows in the discount report.

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-PRM-01 | Price lists: alternative prices per item (e.g. Staff, VIP, Happy hour, Delivery). A price list is picked on the order or set automatically by customer, order type or time of day. | Must |
| FR-PRM-02 | Happy hour: a price list or % off on chosen categories during set days and hours, applied automatically. | Should |
| FR-PRM-03 | Manual discounts: % or fixed amount, on a line or the whole bill, with a reason from a list; above the role's limit needs a manager PIN. | Must |
| FR-PRM-04 | Coupons / promo codes: code, % or fixed value or free item, minimum bill, valid dates, total uses and uses per customer. Entered with "Enter code" on the order screen. | Must |
| FR-PRM-05 | Gift cards: sold as an item with a value, each with a unique code (printed with a QR); redeemed as a payment method; balance checked and partly spent. | Must |
| FR-PRM-06 | Customers: name, phone (unique key), email, birthday, notes; searched by phone on the order screen. | Must |
| FR-PRM-07 | Loyalty points: earn X points per Rs. 100 spent (excluding service charge and tax); redeem points as a payment or for set rewards (free dessert). | Must |
| FR-PRM-08 | The bill prints points earned on this bill and the balance. | Should |
| FR-PRM-09 | Rewards can expire after a set number of months; birthday reward optional. | Could |
| FR-PRM-10 | Only one coupon per bill unless the coupon says it stacks; price lists and coupons never push a line below zero. | Must |

## 11. Voids, refunds and approvals

Nothing that has reached the kitchen or been paid is deleted: it is voided or refunded with a reason, an approver and a printed record. See the approval pop-up in wireframe W6.

| Situation | Action | Approval | Stock and kitchen effect |
| --- | --- | --- | --- |
| Item added but not sent | Remove | None | None |
| Item sent, not yet made | Void, reason "not made" | Manager PIN | CANCEL ticket at station; not counted as used |
| Item sent and made (wrong, returned) | Void, reason "wastage" | Manager PIN | CANCEL ticket; counted as wastage for inventory |
| Whole order cancelled | Void order | Manager PIN | CANCEL ticket per station for unserved items |
| Bill already paid | Refund (full or chosen lines) | Manager PIN | Refund slip printed; money back by the chosen method |
| Paid bill needs a change | Reopen bill, then edit | Manager PIN | Old bill marked replaced; new bill number printed |

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-VOID-01 | Void reasons come from an admin list (Customer changed mind, Wrong item, Quality, Took too long, Staff error, Other + note). | Must |
| FR-VOID-02 | Each void records item, quantity, value, reason, who asked, who approved, time and whether it was made. | Must |
| FR-VOID-03 | Voided lines stay visible struck through on the order and are excluded from the bill. | Must |
| FR-VOID-04 | Cash refunds come out of the current shift's drawer and appear on the X, shift close and Z reports. | Must |
| FR-VOID-05 | Refunds reverse loyalty points earned and restore points or gift-card value spent. | Should |
| FR-VOID-06 | A daily void and refund report lists every entry; the owner can get an alert when voids exceed a set value per shift. | Should |

## 12. Cash and shift control

Every rupee in a drawer belongs to exactly one cashier's shift, so any shortage can be traced. A business day holds one or more shifts per terminal and ends with one Z report. See wireframes W2 and W12 and the sample reports in section 20.

**A day at one cash terminal**

1. **Open shift:** cashier logs in, counts the float handed over (e.g. Rs. 5,000) by note and coin, and confirms it. A difference from the expected float is flagged at once.
2. **During the shift:** sales post to the shift. A manager records cash drops to the safe, payouts with a reason and receipt, and pay-ins. An X report can be printed at any time.
3. **Handover:** the cashier counts the drawer by denomination and closes the shift. The shift close report shows expected vs counted and any SHORT or OVER. Cash above the float goes to the safe as a drop. The next cashier counts the float and opens a new shift.
4. **Day end:** after the last shift closes, the manager runs the Z report, which closes the business day.

**Expected cash in the drawer** = opening float + cash sales + pay-ins − cash drops − payouts − cash refunds.

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-CSH-01 | No sale can be paid on a terminal without an open shift; waiters can still take orders. | Must |
| FR-CSH-02 | Opening and closing counts are entered per denomination (Rs. 5,000 down to Rs. 1 coins) or as one total. | Must |
| FR-CSH-03 | The owner sets a drawer cash limit (e.g. Rs. 50,000); above it the POS warns the cashier to request a drop. | Must |
| FR-CSH-04 | Cash drop, payout and pay-in each record amount, reason (payouts: expense category from a list), who, approver and time, open the drawer, and print a slip. | Must |
| FR-CSH-05 | Payouts post to finance as expenses with their category; drops post as cash moved to the safe. | Must |
| FR-CSH-06 | Blind close (setting): the cashier enters the count before seeing the expected amount. | Should |
| FR-CSH-07 | A shortage or excess above a set amount (e.g. Rs. 500) needs a manager PIN and a note to close the shift. | Must |
| FR-CSH-08 | X report: printable any time; changes nothing. | Must |
| FR-CSH-09 | Shift close report prints automatically when a shift closes. | Must |
| FR-CSH-10 | Z report: allowed only when every shift and every order of the day is closed; numbered in sequence (Z-0001…); cannot be undone; the next sale starts a new business day. | Must |
| FR-CSH-11 | Report contents: sales (bills, guests, gross, discounts, refunds, net, service charge, tax, total, average bill), payments by method, cash drawer reconciliation, payouts listed, cash count, sales by category, shifts (Z), voids. | Must |
| FR-CSH-12 | A business day may run past midnight; the day only changes at the Z report. | Must |
| FR-CSH-13 | Non-cash methods are also counted at close (card slips total from the machine, transfers) and their differences shown. | Should |

## 13. Printing and hardware

Printing never shows a browser print dialog: each cashier PC runs the POS Print Agent (pos-print-agent v2.1, already built), which receives bills, tickets and reports from the web POS and prints them in under a second. Orders from waiter tablets, phones and QR menus cannot reach a cashier PC's agent directly, so the agent must also keep a secure connection to the POS server and receive jobs for its printers from there. This server connection is a required addition to the current agent (v2.1 only accepts jobs from the browser on its own PC).

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-PRN-01 | Bills, KOT/BOT, CANCEL tickets, payout and drop slips, X, shift close and Z reports print silently through the print agent. | Must |
| FR-PRN-02 | Supported printers: 80mm and 58mm ESC/POS thermal printers (Epson, Xprinter, Bixolon and similar) on USB, network (LAN/Wi-Fi) or Bluetooth. | Must |
| FR-PRN-03 | Printer per job is set in the back office: bill printer per terminal, a printer per station. | Must |
| FR-PRN-04 | The cash drawer plugs into the bill printer and opens on cash payments, drops, payouts, pay-ins and "No sale" (with approval); never on reprints. | Must |
| FR-PRN-05 | If a printer is off or out of paper, tickets queue and print in order when it is back; the POS shows "Kitchen printer: 3 waiting". | Must |
| FR-PRN-06 | A ticket sent twice (double tap, network retry) prints once. | Must |
| FR-PRN-07 | Reprint any bill, KOT/BOT or report from history, marked REPRINT; reprinting a paid bill needs approval. | Must |
| FR-PRN-08 | Bill layout: logo, outlet name, address, phone, tax number, bill and order number, table, waiter, cashier, date and time, items with add-ons, totals, payments, change, loyalty points, optional QR (feedback or e-bill link), footer. | Must |
| FR-PRN-09 | The POS header shows each printer's status from the agent (OK, waiting, offline). | Should |
| FR-PRN-10 | Only the POS web address can send print jobs to the agent. | Must |

**Recommended hardware per outlet**

| Item | Qty | Notes |
| --- | --- | --- |
| Cashier PC or all-in-one touch POS (Windows 10/11, 8 GB RAM) | 1 per counter | Runs the browser POS and the print agent |
| 80mm thermal printer with auto-cutter | 1 per counter + 1 per station | Network models preferred for kitchen and bar |
| Cash drawer (RJ11, 24V) | 1 per counter | Plugs into the bill printer |
| Android tablet 10" or phones | 1 per waiter section | For floor plan and orders |
| Kitchen / bar screen: 15–22" touch monitor or tablet | 1 per station | Wall- or stand-mounted, splash-proof |
| Wi-Fi router with good coverage + UPS | 1 | Printers and screens on fixed IP addresses |

## 14. Back office

The back office is a separate part of the system for the owner and managers. It opens at its own address in any browser, while cashier terminals, waiter tablets and kitchen screens run only the POS; a manager can open it from a POS terminal with their PIN. Inventory and accounting are not part of it: they stay in the existing modules (section 17). Changes reach every terminal, screen and QR menu within a minute. See wireframes W13 to W26.

**Back office areas**

| Area | What it covers | Wireframe |
| --- | --- | --- |
| Dashboard | Today's sales, bills, covers, open tables, voids; live status of shifts, printers, QR orders and bookings; items needing attention | W13 |
| Menu | Items, categories, add-ons, combos, stations, courses, photos, availability, Favourites, price lists; Excel import and export; bulk changes | W14, W15, W16 |
| Floor plan and QR | Areas and tables (shape, seats), bookable and QR switches, QR table cards | W17 |
| Bookings | Bookings list and timeline | W4 |
| Customers and loyalty | Customers, visits, spend, points, credit accounts, loyalty rules | W20 |
| Promotions and coupons | Coupons (one code or a batch), gift cards, loyalty, price lists, happy hours, discount reasons | W19 |
| Users and roles | Staff, PINs, roles and permission limits, clock-in times | W18 |
| Printers and devices | Printers and what they print, stations, print agent pairing, test prints, terminals, tablets, kitchen screens | W21 |
| Payments, tax and charges | Payment methods, quick cash buttons, taxes, service charge, delivery charges, rounding, bill copies | W22 |
| Cash and shifts | Shift history with differences, drops, payouts, Z reports and reprints, cash settings | W24 |
| Reports | Every report in section 15 | W23 |
| Audit log | Every sensitive action with who did it and who approved it | W25 |
| Outlet settings | Bill header, logo, footer and QR; open-item rules; ordering, kitchen and booking options; currency and time zone | W26 |
| Finance and inventory links | Account and item mapping to the existing modules; SMS and email provider | — |

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-ADM-01 | The back office is a separate area of the web application at its own address, open to the Owner and Manager roles (managers see only what their role allows). POS devices do not show it unless a manager enters a PIN. | Must |
| FR-ADM-02 | Menu items: name, ticket name, item code, category, price, photo, description (QR menu), station, course, tax group, add-on groups, available in (Dine-in / Takeaway / Delivery / QR), active and sold-out switches. | Must |
| FR-ADM-03 | Categories and sub-categories with display order and colour. | Must |
| FR-ADM-04 | Add-on groups: name, required or optional, minimum and maximum choices, options with prices. | Must |
| FR-ADM-05 | Combos: fixed price, choice groups, extra charge per choice. | Must |
| FR-ADM-06 | Excel import for menus of 200+ items: download a template; upload .xlsx or .csv; a preview marks every row New, Update, Warning or Error with the reason (missing price, unknown category, duplicate code) before anything is saved; rows match existing items by item code; only valid rows are imported; the error rows can be downloaded, fixed and uploaded again. | Must |
| FR-ADM-07 | Export the whole menu to Excel; bulk changes on selected items (price by % or amount, category, station, sold out, deactivate) with a preview. | Must |
| FR-ADM-08 | Item availability by time and day (for example a breakfast menu), and the Favourites list shown first on the POS. | Should |
| FR-ADM-09 | Floor plan editor (FR-TBL-01): areas, tables placed by drag and drop, shapes, seats, bookable and QR switches; print one or all QR table cards. | Must |
| FR-ADM-10 | Users: create staff with name, mobile, role and a 4–6 digit PIN (generated or chosen, unique in the outlet, changed by the staff member at first login, resettable by a manager); deactivate leavers without losing their history; role permissions as switches with limits (FR-USR-04). | Must |
| FR-ADM-11 | Printers and devices: add USB, network and Bluetooth printers on each print agent; choose what each prints (bills, reports, stations); test print; see each printer's status and waiting jobs; pair a new print agent with a one-time code; register and remove terminals, tablets and kitchen screens. | Must |
| FR-ADM-12 | Coupons: one shared code or a batch of unique single-use codes with a prefix; value (% / amount / free item), what it applies to, minimum bill, dates, days and hours, order types, uses per code and per customer, and whether it combines with other offers; export codes to Excel or print vouchers with QR; every use is tracked. | Must |
| FR-ADM-13 | Gift cards, loyalty rules, price lists and happy hours (section 10). | Must |
| FR-ADM-14 | Payment methods (each counted as cash, non-cash or credit), quick cash buttons, taxes, service charge, delivery charges and zones, rounding, tips, bill copies, and the Pre-bill button on or off. | Must |
| FR-ADM-15 | Outlet and bill: name, address, phone, tax number, logo, bill header and footer, bill QR; open-item rules (allowed roles, price limit without a manager PIN, default tax group). | Must |
| FR-ADM-16 | Ordering options: QR ordering, waiter approval of the first QR order, table code, approval of every round, kitchen acceptance, auto-accept per station. | Must |
| FR-ADM-17 | Booking options: online booking on or off, what customers choose (exact table, area or neither), opening hours, slot length, no-show time. | Must |
| FR-ADM-18 | Customers: list, search by name or phone, visits, spend, points, tier, credit limit; adjust points with manager approval; export. | Should |
| FR-ADM-19 | Cash settings: default float, drawer limit, difference needing approval, blind close, payout categories, notes and coins counted. | Must |
| FR-ADM-20 | Every settings change is written to the audit log with the old and new values. | Must |

## 15. Reports and audit log

Reports run in the back office for any date range, can be filtered by outlet, terminal, staff and order type, and export to Excel and PDF. The printed X, shift close and Z reports are in section 12.

| Report | What it answers |
| --- | --- |
| Sales summary | Gross, discounts, net, service charge, tax, total, bills, guests, average bill, by day |
| Sales by item and category | Quantity and value per item; best and worst sellers |
| Sales by hour | Busy hours, by weekday |
| Sales by order type | Dine-in vs takeaway vs delivery |
| Sales by waiter / cashier | Sales, bills, average bill, tips, voids per staff member |
| Payments | Totals by payment method and terminal |
| Discounts and promotions | Each discount, coupon, price list, loyalty redemption, with who gave it |
| Voids and refunds | Every void and refund with reason, value and approver |
| Cash and shifts | Each shift's float, drops, payouts, expected, counted, difference |
| Payouts | Expenses paid from the drawer, by category |
| Kitchen performance | Average and longest preparation time per item and station |
| Table turnover | Average seated time and covers per table |
| Bookings | Bookings, no-shows, covers by source |
| Customers and loyalty | Visits, spend, points earned and spent |
| Open items | Every open item with its name, price, who added it and who approved it |

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-RPT-01 | A dashboard on the back-office home page shows today's sales, open tables, covers and top items, refreshed every minute. | Should |
| FR-RPT-02 | The audit log records every sensitive event: login, void, refund, discount, price change, reprint, drawer open, drop, payout, shift open/close, Z report, settings change, with user, approver, device and time. | Must |
| FR-RPT-03 | The audit log cannot be edited or deleted by any role, including the owner. | Must |
| FR-RPT-04 | The owner can receive the Z report summary by email each night. | Should |

## 16. Offline mode

If the internet or the POS server drops, the restaurant keeps taking orders, printing tickets and taking payment on the cashier terminals; everything syncs when the connection returns.

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-OFF-01 | The POS is a progressive web app: the menu, prices, tables, open orders and settings are cached on each cashier terminal. | Must |
| FR-OFF-02 | Offline, the cashier terminal can open tables, add items, send to kitchen and bar (printing through its local agent), print bills and take payments. | Must |
| FR-OFF-03 | Offline orders and bills get numbers from a block reserved for that terminal, so numbers never clash after sync. | Must |
| FR-OFF-04 | A clear banner shows "Offline – N transactions waiting to sync"; sync is automatic and repeats until done. | Must |
| FR-OFF-05 | Not available offline: QR ordering, online bookings, loyalty and gift-card balance checks (gift cards can be accepted up to a set amount and checked on sync), reports, back office. | Must |
| FR-OFF-06 | Kitchen screens on the local network keep working if the outlet runs a local sync hub; otherwise stations fall back to printed tickets. | Should |
| FR-OFF-07 | Shift close and the Z report need the server; a shift opened online can take offline sales. | Must |
| FR-OFF-08 | Waiter tablets show offline status and can hand orders to the cashier terminal by local network when the hub is present. | Could |

## 17. Integration with the finance and inventory modules

The POS shares the PostgreSQL database and user accounts with the existing finance and inventory modules. It does not keep its own books or stock: it posts balanced double-entry journals and stock movements to them. Account and item mappings are set in the back office.

**Journal posted for each business day (at the Z report), per outlet**

| Event | Debit | Credit |
| --- | --- | --- |
| Cash sales | Cash in drawer | Sales income (by category), Service charge payable, Tax payable |
| Card / bank / QR-wallet sales | Card and bank clearing, by method | Same income and liability accounts |
| Customer account sales | Accounts receivable (customer) | Same income and liability accounts |
| Discounts and loyalty redeemed | Discounts allowed | Sales income |
| Gift card sold | Cash or clearing | Gift card liability |
| Gift card redeemed | Gift card liability | Sales income |
| Cash drop | Cash in safe | Cash in drawer |
| Payout | Expense, by payout category | Cash in drawer |
| Pay-in | Cash in drawer | Cash in safe |
| Cash shortage / excess | Cash over/short | Cash in drawer (or the reverse) |
| Refund | Sales income (and tax payable) | Cash or clearing |

| ID | Requirement | Priority |
| --- | --- | --- |
| FR-INT-01 | Every journal balances (total debit = total credit) or the Z report is blocked with the reason shown. | Must |
| FR-INT-02 | Posting mode is a setting: one summary journal per day (default) or one per bill. | Should |
| FR-INT-03 | Each journal links back to its Z report and bills for drill-down; reposting is impossible once the finance period is locked. | Must |
| FR-INT-04 | Each menu item may have a recipe (ingredients and quantities); sales deduct ingredients from the outlet's store in the inventory module. | Should |
| FR-INT-05 | Voids marked as wastage deduct ingredients as wastage; voids marked not made deduct nothing. | Should |
| FR-INT-06 | Items for resale (bottled drinks) deduct one unit each. | Must |
| FR-INT-07 | Customers and credit limits are shared with finance's receivables. | Should |

## 18. Non-functional requirements

| ID | Area | Requirement | Priority |
| --- | --- | --- | --- |
| NFR-01 | Speed | Adding an item shows on screen in under 0.3 s; opening a table under 1 s; Send reaches the KDS and printer in under 2 s on the outlet network. | Must |
| NFR-02 | Capacity | One outlet: 10 terminals and tablets, 4 stations, 60 tables, 1,000 bills a day without slowdown. | Must |
| NFR-03 | Devices | Chrome or Edge (current versions) on Windows 10/11 PCs, Android 11+ tablets and phones, iPhone Safari for the QR menu and booking page. Touch-first: buttons at least 44 px. | Must |
| NFR-04 | Screens | POS works from 360 px phones to 1920 px screens; KDS readable from 2 m. | Must |
| NFR-05 | Availability | 99.5% monthly for the server; offline mode covers outages at the outlet (section 16). | Must |
| NFR-06 | Security | HTTPS everywhere; passwords hashed; PINs locked after 5 wrong tries; sessions bound to registered devices; role checks on the server, not only in the screen. | Must |
| NFR-07 | Data | Daily automatic database backup kept 30 days, with a monthly restore test; customer data handled under Sri Lanka's Personal Data Protection Act. | Must |
| NFR-08 | Accuracy | Money stored as integers in cents; totals and tax calculated on the server and identical on bill, reports and journals. | Must |
| NFR-09 | Time | All times in Asia/Colombo; business day set by the Z report, not the calendar. | Must |
| NFR-10 | Language and currency | English screens and tickets; LKR with 2 decimals, Rs. prefix. | Must |
| NFR-11 | Usability | A new waiter can take and send an order after 15 minutes of training. | Should |
| NFR-12 | Maintainability | Settings changes need no developer; menu changes go live without restarting anything. | Must |

## 19. Wireframes

The wireframes follow one shift in order: staff log in and open the cash, guests are seated and order through a waiter or the QR menu, the kitchen cooks, the bill is split and paid, and the shift closes; W13 to W26 are the back office. They fix layout and content, not final colours or styling. The sample figures add up, and W12 closes the same shift as the X report sample in section 20. Staff screens are drawn at tablet size (1280 × 800), customer screens at phone size.

**W1 · Login and clock in.** PIN keypad, clock in and out, terminal, connection and printer status.

![W1 Login and clock in](wireframes/W01-login.png)

**W2 · Open shift and cash movements.** Float count by denomination; a payout with category, note and manager PIN.

![W2 Open shift and cash movements](wireframes/W02-open-shift-cash-movements.png)

**W3 · Floor plan.** Area tabs, tables by shape and status (free, reserved soon, occupied, bill printed, needs attention), merged tables, takeaway, delivery, orders and bookings shortcuts.

![W3 Floor plan](wireframes/W03-floor-plan.png)

**W4 · Table booking.** The customer picks guests, date and time, then taps a table on a simplified floor plan of the chosen area (free, booked and too-small tables shown by the same shapes as the staff floor plan). Staff see the bookings on a timeline with a new-booking alert.

![W4 Table booking with a floor-plan table picker](wireframes/W04-table-booking.png)

**W5 · Order screen.** Built for fast touch use: large item tiles four to a row, a Favourites tab and category tabs down the side, a line editor (− / +, note, add-ons) on the selected line instead of a fixed keypad, big Send to kitchen, Pre-bill and Pay buttons bottom-right, Customer, Discount, Split bill and More above the totals, with Remove and Void kept small and away from them.

![W5 Order screen built for fast touch use](wireframes/W05-order-screen.png)

**W5b · More menu, discount and coupon.** The More menu holds only the less frequent actions; the Discount button on W5 opens the discount pad (line or whole bill, % or Rs.) shows the number pad only when it is needed and asks for a manager PIN above the user's limit; the coupon box takes a typed or scanned code and shows what it takes off before it is applied.

![W5b More menu, discount and coupon](wireframes/W05b-more-discount-coupon.png)

**W5c · Open item.** Added from the "+ Open item" button on W5: name, quantity, course, station, tax group, kitchen note and price on a large number pad, with the role's price limit shown.

![W5c Open item](wireframes/W05c-open-item.png)

**W6 · Add-ons and manager approval.** Required and optional choice groups with prices; a void needing a reason and a manager PIN.

![W6 Add-ons and manager approval pop-ups](wireframes/W06-addons-manager-approval.png)

**W7 · QR ordering on the customer's phone.** The guest's four steps: table not open (browse only), ordering once staff open the table, the optional table code, and the order waiting for the waiter before it goes to the kitchen.

![W7 QR ordering on the customer's phone](wireframes/W07-qr-ordering-PHASE2.png)

**W8 · Opening a table and approving QR orders.** The waiter opens table 7, which switches its QR code on and shows this seating's code; pending QR orders wait for Approve or Reject.

![W8 Opening a table and approving QR orders](wireframes/W08-open-table-and-QR-approval-QR-part-PHASE2.png)

**W9 · Kitchen preparation screen.** A new order waiting to be accepted, accepted cards with timers and estimates, an overdue card, a cancelled item, an add-on round, a takeaway, item totals and the sold-out list.

![W9 Kitchen preparation screen](wireframes/W09-kitchen-screen.png)

**W10 · Split bill.** Lines and part quantities moved into Bill A and Bill B, each with its own totals.

![W10 Split bill](wireframes/W10-split-bill.png)

**W11 · Payment.** Card (with reference) plus cash with change, quick-cash keys, customer and loyalty, tax invoice and e-bill.

![W11 Payment](wireframes/W11-payment.png)

**W12 · Close shift.** Expected vs counted per payment method, the shortage, closing note and float hand-over.

![W12 Close shift](wireframes/W12-close-shift.png)

**W13 · Back office: dashboard.** Today's sales, bills, covers, open tables and voids; sales by hour and top items; live status of shifts, printers, QR orders and bookings; items needing attention.

![W13](wireframes/W13-backoffice-dashboard-PHASE2.png)

**W14 · Back office: menu items.** Search, category filters, status and bulk changes, with buttons for categories, add-on groups, Excel export and import.

![W14](wireframes/W14-backoffice-menu-items-PHASE2.png)

**W15 · Back office: edit a menu item.** Price, station, course, availability, add-on groups, photo, Favourites, price lists and links to inventory and finance.

![W15](wireframes/W15-backoffice-edit-menu-item-PHASE2.png)

**W16 · Back office: import the menu from Excel.** Template, upload, a row-by-row check (new, update, warning, error with the reason), then import of only the valid rows.

![W16](wireframes/W16-backoffice-menu-excel-import-PHASE2.png)

**W17 · Back office: floor plan and QR cards.** Areas, tables placed by drag and drop, seats and shapes, bookable and QR switches, QR card printing.

![W17](wireframes/W17-backoffice-floor-plan-qr-PHASE2.png)

**W18 · Back office: users, PINs and roles.** Staff list, adding a member with an auto-generated PIN, and role permissions with limits.

![W18](wireframes/W18-backoffice-users-roles-PHASE2.png)

**W19 · Back office: coupons and promotions.** Coupon list with uses, and creating a batch of 200 unique codes with rules, Excel export and printable vouchers.

![W19](wireframes/W19-backoffice-coupons-PHASE2.png)

**W20 · Back office: customers and loyalty.** Customer list, one customer's points and visits, and the loyalty rules.

![W20](wireframes/W20-backoffice-customers-loyalty-PHASE2.png)

**W21 · Back office: printers and devices.** Printers with status and test print, stations, the print agent pairing code, and registered devices.

![W21](wireframes/W21-backoffice-printers-devices-PHASE2.png)

**W22 · Back office: payments, tax and charges.** Payment methods, quick cash buttons, taxes, service charge, delivery charges, rounding and bill options.

![W22](wireframes/W22-backoffice-payments-tax-PHASE2.png)

**W23 · Back office: reports.** Report list, shared filters, and sales by category with Excel, PDF and scheduled email.

![W23](wireframes/W23-backoffice-reports-PHASE2.png)

**W24 · Back office: cash and shifts.** Shift history with differences, one shift's breakdown, and the cash settings.

![W24](wireframes/W24-backoffice-cash-shifts-PHASE2.png)

**W25 · Back office: audit log.** Filterable log of sensitive actions with the approver.

![W25](wireframes/W25-backoffice-audit-log-PHASE2.png)

**W26 · Back office: outlet settings.** Bill header, logo and footer; open-item rules; ordering, kitchen and booking options; currency and time zone.

![W26](wireframes/W26-backoffice-outlet-settings-PHASE2.png)

## 20. Printed documents

These samples were printed through the print agent (v2.1) and rendered from its exact printer output on 80mm paper. Layout is fixed by the agent; the outlet's logo, name, address and footer come from settings.

**Customer bill, KOT and BOT.** The bill opens the cash drawer for cash payments and carries the logo and an optional QR code. KOT and BOT tickets carry no prices; items are large and bold, with notes under them.

![Sample customer bill, KOT and BOT](wireframes/../printouts/P1-bill-kot-bot.png)

**X report, shift close and Z report.** The same layout for all three: sales, payments, cash drawer reconciliation and voids. The shift close adds counted cash and the difference; the Z report adds the cash count by note, sales by category and each shift of the day.

![Sample X report, shift close and Z report](wireframes/../printouts/P2-x-shift-z.png)

## 21. Installation and setup

Set-up runs in six stages, in this order; one outlet takes about two days plus a day of staff training. Server steps assume Ubuntu, PostgreSQL and a Node.js application and must be adjusted if the final stack differs.

**A. Server**

1. Provision Ubuntu 24.04 LTS: a cloud VM (2 vCPU, 4 GB RAM, 40 GB SSD) or an on-site mini PC with a UPS.
2. Install PostgreSQL 16; create the database and an app user; schedule a nightly backup copied off the server.
3. Deploy the POS application, set its environment file (database URL, secret keys, SMS and email provider keys) and run it as a service that restarts on failure.
4. Put Nginx in front with HTTPS (Let's Encrypt) on the POS domain, e.g. pos.restaurant.lk, with the booking page and QR menu on their own addresses.
5. Create the owner account and log in to the back office.

**B. Back-office set-up (in this order)**

1. Outlet details, logo, bill header and footer.
2. Taxes, service charge, rounding, payment methods.
3. Users, roles, PINs, discount limits, void reasons, payout categories.
4. Stations (Kitchen, Bar…) and terminals.
5. Menu: categories, items, add-ons, combos, stations, courses (Excel import for large menus).
6. Floor plan: areas, tables, seats.
7. Booking settings, cash settings (float, drawer limit, denominations), promotions and loyalty.
8. Account and item mapping for the finance and inventory modules.

**C. Cashier PCs**

1. Windows 10/11, Chrome, outlet Wi-Fi or LAN; turn off sleep.
2. Open the POS address and install it as an app; log in as manager and register the device as a terminal.
3. Install the print agent: Node.js LTS, copy the agent folder to C:\\pos-print-agent, edit config.json (printers, stations, shop details, allowed POS address), start it, and add start-hidden.vbs to the Windows Startup folder (full steps in the agent's README).
4. Pair the agent with the server from the back office so tablet and QR orders reach its printers.
5. Print a test page on every printer and open the drawer from the agent's test page (http://127.0.0.1:7777).

**D. Printers and cash drawer**

1. USB printer: install the driver, share it as POS80.
2. Network printer: give it a fixed IP and confirm port 9100 answers.
3. Bluetooth printer: pair it and note the outgoing COM port.
4. Plug the cash drawer into the bill printer's drawer port.

**E. Waiter tablets, phones and kitchen screens**

1. Join the outlet Wi-Fi, open the POS address, add it to the home screen, register the device.
2. Kitchen and bar screens: open the KDS address, choose the station, set the browser to full screen, turn off screen sleep, mount at eye level away from heat and water.

**F. QR cards and go-live**

1. Print the QR table cards from the back office, place one per table, scan each to check it opens the right table.
2. Run the acceptance tests (section 22) with real staff.
3. Train waiters, cashiers, kitchen and managers (about 1 hour each group).
4. First live day: open shifts with counted floats, watch the first service, and run the first Z report with the manager.

## 22. Acceptance tests

The client signs off version 1 when every test below passes at the outlet with real devices and printers.

- [ ] Waiter opens table 5 for 4 guests on a tablet; the floor plan shows it orange on every device within 2 seconds.
- [ ] Order with a combo, an item with add-ons and a note: Send prints a KOT in the kitchen and a BOT at the bar with the right items, and both screens show the cards.
- [ ] Second round on the same table prints as ADD-ON with only the new items.
- [ ] The chef accepts the new order with a 15-minute estimate and the waiter's device shows Accepted; the kitchen then bumps it to Ready and the waiter's device and floor plan show it ready. An order left unaccepted for 3 minutes alerts the station and the waiter.
- [ ] Customer scans the table QR and orders a drink; it waits under Pending QR orders until the waiter approves it, then the BOT prints. After the table is closed, the same QR code cannot place an order.
- [ ] Online booking for 19:30 shows on the floor plan from 18:30 with name and party size; Seat opens the table.
- [ ] Transfer table 5 to 7, merge 7 and 8, move one item to a new bill: all totals stay correct. Guests booked online for the Terrace move to a Window table: the booking, order and kitchen cards follow the new table.
- [ ] Void a sent item: manager PIN needed, CANCEL ticket prints, item struck through, void report shows it.
- [ ] Split a bill by items and equally; pay one part by card (reference recorded) and one by cash with change.
- [ ] Apply a coupon, a VIP price list and loyalty points; the bill and discount report agree.
- [ ] Cash payment opens the drawer; a reprint does not.
- [ ] Switch off the kitchen printer, send 3 orders, switch it on: all 3 print in order, none twice.
- [ ] Unplug the internet: the cashier terminal takes an order, prints KOT and bill and takes cash; after reconnecting it syncs with no duplicate numbers.
- [ ] Open shift with a counted float; record a drop and a payout; print an X report; close with a Rs. 600 shortage: manager PIN and note required, and the report shows SHORT 600.00.
- [ ] Next cashier opens a shift with the float; run the Z report: totals match the sum of the shifts and the finance journal balances.
- [ ] A waiter PIN cannot open the drawer, give a discount above the limit or run a Z report.
- [ ] Takeaway and delivery orders flow from New to Done; delivery charge and address print on the bill.

## 23. Open questions

- Hosting: cloud server or an on-site server at the restaurant?
- Number of outlets now and within a year (version 1 assumes one)?
- Exact tax types and rates to apply, and whether the client is VAT-registered (needed for the tax invoice format)?
- Service charge: 10% on dine-in only, or also on takeaway and delivery?
- QR orders: confirm by waiter first, or straight to the kitchen?
- Should QR menu customers be able to call the waiter and ask for the bill?
- SMS provider for booking confirmations and e-bills?
- Which delivery partners (if any) should get their own price list?
- Loyalty rules: points per Rs. 100 and the value of a point?
- Recipes for stock deduction: from day one, or after go-live?
- Number and placement of printers, kitchen screens and tablets per area?
- Should a business day close automatically at a set time if no Z report is run?

Reference: the client's requirements video, "Odoo POS: Restaurant management made easy" (restaurant section from 0:54 to 4:20; the kiosk section before it is out of scope).
