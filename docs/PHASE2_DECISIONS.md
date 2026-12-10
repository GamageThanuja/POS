# Phase 2 decisions (owner fills this in before the run)

Claude CLI reads this file first. Each question has a **recommended** answer already filled in. Change any answer you disagree with. Write `ASK` where you want Claude to stop and ask you. Claude will not change an answer on its own.

## A. Fixed by the owner (11 Dec 2026): NOT in Phase 2

These stay exactly as they are in Phase 1. Claude must not build, finish, change or remove them:

| Item                                                                                                           | Status                                                                               |
| -------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Shifts, cash, X report, Z report and the journal (M3)                                                          | Parked. Leave the `git stash` entry, migrations 0008/0009 and their tables untouched |
| Print agent v3 (server link, pairing, remote printer status)                                                   | Not built. Printing stays on print agent v2.1 as in Phase 1                          |
| Staff reservations (M4), so also the **online booking page**                                                   | Not built                                                                            |
| Offline mode (M9)                                                                                              | Not built                                                                            |
| Sending SMS and email (provider setup, confirmations, e-bills, scheduled report emails, password-reset emails) | On hold. Nothing is sent                                                             |

## B. Back office

| #   | Question                                              | Answer                                                                                                                                               |
| --- | ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | How do owners and managers log in to the back office? | **Email + password (argon2id). The owner also uses a 6-digit authenticator code (TOTP).** POS staff never get back-office logins.                    |
| B2  | Where does it live?                                   | **Same web app, own address: `https://<server>/admin`**, with its own session cookie                                                                 |
| B3  | Forgotten password (no email for now)                 | **The owner resets a manager's password in the back office. The owner's own reset is a CLI command on the server** (`pnpm cli users reset-password`) |
| B4  | New POS devices                                       | **Keep auto-enrol (POS1 decision).** The back office lists devices, renames them and removes lost ones                                               |
| B5  | Can a user be limited to some stalls?                 | **Yes**: users can be limited to some stalls (POS and kitchen screen); default is all stalls                                                         |
| B6  | PDF output (reports, QR table cards, coupon vouchers) | **Add a Gotenberg container** for HTML→PDF. Excel with ExcelJS                                                                                       |
| B7  | Business day for reports (no Z report yet)            | **A bill belongs to the day it was paid, with the day ending at 04:00** (setting)                                                                    |

## C. Coupons, gift cards, loyalty

| #   | Question                                      | Answer                                                                                                                  |
| --- | --------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| C1  | Loyalty points                                | **1 point per Rs. 100** (before service charge and tax), **1 point = Rs. 1**, points expire **12 months** after earning |
| C2  | Coupons per bill                              | **One**, unless the coupon says it can combine                                                                          |
| C3  | Gift cards                                    | **Sold at the POS as an item with a value; unique code + QR; partly spendable; no expiry**                              |
| C4  | Birthday reward                               | **Off** by default (setting)                                                                                            |
| C5  | How customers get coupon codes (no SMS/email) | **Excel export of the codes and printable vouchers with QR**                                                            |

## D. QR ordering

| #   | Question                                                            | Answer                                                                                                                             |
| --- | ------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| D1  | Address of the customer pages                                       | **`https://<server>/g/...`** (same server, separate app `apps/guest`). Change to e.g. `menu.beachpark.lk` when you have the domain |
| D2  | First QR order of a seating                                         | **Waiter approves** it; later rounds go straight to the kitchen                                                                    |
| D3  | Table code (4 digits per seating)                                   | **Off** by default (setting)                                                                                                       |
| D4  | Where KOT/BOT for QR orders print                                   | **On the cashier POS that runs the print agent**, the same way Phase 1 prints, plus the kitchen screen                             |
| D5  | Takeaway QR (order and pay at the counter, URS FR-QR-11, a "Could") | **Only if all the "Must" items are done and tested**                                                                               |

## E. Anything else for Phase 2

Write any extra request here. Claude plans it as its own milestone.

-
