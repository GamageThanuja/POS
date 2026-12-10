# Phase 2 build prompt: back office, promotions and QR ordering (for Claude CLI)

> How to use: copy `docs/PROMPT_PHASE2.md` and `docs/PHASE2_DECISIONS.md` into the repository, check the decisions file, branch from the Phase 1 code, start Claude CLI in the repo root and say:
> **"Read docs/PROMPT_PHASE2.md and carry it out from start to finish."**
> In later sessions say: **"Continue docs/PROMPT_PHASE2.md from TODO.md."**

---

## 0. Your role and the goal

You are the lead engineer for **Phase 2 of the Beach Park restaurant POS** in this repository. Phase 1 (the POS, the kitchen display, billing, stalls, returns, auth) is built and in use. Phase 2 adds:

1. **The back office** for the owner and managers (URS §14 and §15, wireframes W13–W23, W25, W26).
2. **Coupons, gift cards and loyalty**, set up in the back office and used at the POS (URS §10, W5b, W11, W19, W20).
3. **QR ordering** at the table, with waiter approval and an optional table code (URS §8, W7, W8).

The aim is production quality: complete, tested and documented, with no stubs, fake data paths, `TODO` comments that hide missing behaviour, or screens that only look finished. Work on your own, milestone by milestone, until every milestone's Definition of Done passes and the final audit is clean.

---

## 1. Scope

### In Phase 2

Everything in §0, and the milestones in §4.

### Out of Phase 2: owner decision, 11 Dec 2026. Do not build, finish, change or remove any of these.

| Out of scope                                                              | What this means for you                                                                                                                                                                                                                                   |
| ------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Shifts, cash, X report, Z report and the journal** (Phase 1 M3, parked) | Leave the `git stash` entry "M3 shifts/cash services WIP", migrations 0008/0009 and their tables exactly as they are. Don't drop, migrate, use or extend them. No Cash & shifts screen (W24). Don't post journals. Reports read **paid bills** (§4 P2-7). |
| **Print agent v3** (server link, pairing, remote status)                  | Printing stays on **print agent v2.1** at `127.0.0.1:7777`, exactly as Phase 1 prints. The back office stores printer and station settings, but it can't show live printer status or pair agents.                                                         |
| **Staff reservations, and therefore the online booking page**             | No Bookings area, no booking page (W4), no FR-RES work.                                                                                                                                                                                                   |
| **Offline mode** (Phase 1 M9)                                             | Not built.                                                                                                                                                                                                                                                |
| **Sending SMS and email**                                                 | On hold. Don't add any SMS or email provider, SMTP setup, nodemailer, confirmations, e-bills, scheduled report emails or password-reset emails. Leave the existing notification outbox and adapter interface as they are.                                 |
| Also out                                                                  | Finance and inventory links (they depend on the journal), stock deduction, courses hold/fire, split by seat, tips, tax invoice, reopening paid bills, card terminals and payment gateways, native apps.                                                   |

**Out-of-scope items are hidden, not greyed out.** The back-office menu doesn't show Bookings, Cash & shifts or Finance & inventory links, and no setting refers to them. Keep the navigation easy to extend later.

**Phase 1 owner decisions in `TODO.md` still stand.** These include:

- Beach Park; stalls are stations, with one bill across stalls.
- 4-digit PINs; PIN-only start with auto-enrolled devices.
- Every void and return needs a manager PIN.
- An order can be paid only after the kitchen finishes it.
- VAT 18% exclusive; 10% service charge on dine-in; the tax base is subtotal − discounts + service charge.
- No total rounding.
- Takeaway orders need no customer name.
- The owner's theme palette, in light and dark modes.

Never undo one of them without asking.

---

## 2. Read before you write any code

1. `CLAUDE.md`: stack, architecture, database roles, RLS and the 16 domain rules. All of it still applies.
2. `docs/PHASE2_DECISIONS.md`: the owner's answers. They override the URS where they differ. Where an answer says `ASK`, build everything that doesn't depend on it, and ask me at the end of the milestone that needs it.
3. `TODO.md` (including **Owner decisions** and **Next steps**), `docs/CHANGELOG.md` and every `docs/plans/*.md`.
4. `docs/URS.md` in full, and the in-scope wireframes in `docs/wireframes/`:
   - **W13–W23, W25, W26** are the back office. Their files are named `W13-…` to `W26-…` and end in `-PHASE2`.
   - **W07, the full W08**, plus **W5b and W11** for the POS changes.
   - Ignore W24, W04 and the Bookings, Cash and Finance parts of the others.
5. The code:
   - `packages/db/src/schema/*` and the hand-written SQL migrations. Many rules are enforced in the database.
   - `apps/web/src/lib/server/**`: `route()`, `requireSession()`, `authorize()`, `route-manifest.ts`, `writeAudit()`, `lockOrder()`.
   - `apps/web/src/app/pos/**` and `apps/web/src/app/kds/**`.
   - `apps/realtime`, `apps/worker`, `apps/print-agent`, `packages/core`.
   - The seed in `packages/db/src/seeds`, including the `features` flags (`coupons`, `giftCards`, `loyalty`, `qrOrdering`), the payment methods marked with `featureFlag`, and the fixed seed IDs that tests use.
6. **Find out exactly how Phase 1 prints today.** Check which device sends KOT/BOT and bills to the local agent, and where printer and station routing comes from (the `printers`, `station_printers` and `print_jobs` tables or the agent's `config.json`). Phase 2 must reuse that path, not replace it.

Then write `docs/plans/P2-0.md` with your understanding of the current system, the gaps you found and the Phase 2 plan.

---

## 3. Update `CLAUDE.md` first (part of P2-0)

Rewrite the scope section for Phase 2, using §1 above, including the out-of-scope table. Add the new parts of the stack. Keep everything else, especially the domain rules. Commit it before any other code.

**New in the stack. Don't add other frameworks without asking.**

- **The back office in `apps/web`.** It is a route group at `/admin` with:
  - its own layout;
  - its own session cookie (`bo_session`): email and password hashed with argon2id, and TOTP for the owner using `otplib`;
  - its own CSRF protection.

  Back-office permissions use the same role matrix plus back-office scopes. A POS cookie never grants back-office access.

- **`apps/guest`**, a separate Next.js 15 app for the public QR menu.
  - Caddy serves it under `/g`.
  - It uses its own database role, **`pos_guest`**, with only the grants it needs and tenant RLS. It has no access to staff tables, sessions, the audit log or the ledger.
  - It has no staff cookies and no staff APIs, only its own small set of public route handlers, with strict validation and rate limits.
  - Live updates for guests go through a separate read-only Socket.IO namespace that carries IDs and statuses only.
- **A Gotenberg container** for HTML→PDF: reports, QR table cards and coupon or gift-card vouchers.
- **ExcelJS** for Excel import and export.
- **File uploads** (item photos, the logo) go to the `/data/uploads` volume:
  - images only, at most 5 MB;
  - re-encoded to WebP with `sharp`, with metadata stripped;
  - served through an authenticated or signed route.

---

## 4. Milestones

Add a "Phase 2" section to `TODO.md` listing these milestones, then work through them in order.

**For every milestone:**

1. Write `docs/plans/<id>.md` first: schema changes, endpoints, screens, tests and decisions.
2. Implement and test.
3. Run `pnpm lint && pnpm typecheck && pnpm test && pnpm format:check` and the relevant E2E tests.
4. Update `docs/CHANGELOG.md` and the "Next steps" note in `TODO.md`.
5. Commit, using Conventional Commits with requirement IDs.

**Definition of Done for every milestone:**

- Its URS requirements are implemented and covered by tests.
- Every new API route is in `route-manifest.ts` and passes the authorization-matrix test.
- There are no lint, type or console errors.
- The screens match their wireframes, with the out-of-scope parts removed.
- Phase 1 E2E tests still pass.
- The docs are updated.
- `docker compose up -d --build --wait` works from a clean clone with a fresh seed.

### P2-0 Reconcile and plan

- The `CLAUDE.md` update (§3), `docs/plans/P2-0.md` and the Phase 2 section of `TODO.md`.
- The `pos_guest` role and its grants, with a migration and RLS tests.
- The `apps/guest` scaffold, its Dockerfile and its Caddy route.
- The Gotenberg service in `docker-compose.yml`.
- A Phase 2 seed extension: customers, sample coupons, a gift card, loyalty rules and back-office users (the owner with TOTP, one manager), all behind the existing `features` flags.

### P2-1 Back office foundation (W13 shell; decisions B1–B3)

- **The `/admin` layout and navigation**, as in W13–W26 but without the hidden sections: Dashboard, Menu, Floor plan & QR, Customers & loyalty, Promotions & coupons, Users & roles, Printers & devices, Payments, tax & charges, Reports, Audit log, Outlet settings.
- **Login:**
  - email and password, with lockout after repeated failures, session expiry and "log out everywhere";
  - the owner's TOTP enrolment and recovery codes.
- **Password resets:** the owner resets a manager's password in the back office. Add `pnpm cli users reset-password` for the owner's own reset. Send no emails.
- **Scopes:** owner and manager. Managers see only what W18 allows them.
- **A settings service** with:
  - effective-dated values;
  - audit rows recording each value before and after the change (FR-ADM-20);
  - a change history for each setting;
  - realtime events, so that POS and KDS screens apply changes immediately.
- **The outlet selector.** There is one outlet now; keep the shape needed for more.
- **Theme and layout:** use the owner's theme in light and dark modes. The back office should be comfortable on a laptop and usable on a tablet.

### P2-2 Menu (W14, W15, W16)

- **Item list:** search, category and stall filters, and status. Bulk changes with a preview: price by % or amount, category, station or stall, sold out, deactivate.
- **Item editor:**
  - every field in FR-ADM-02;
  - a photo upload, add-on groups, combos and price lists;
  - availability by time and day;
  - Favourites and the item's stall.
- **Categories, add-on groups, combos and price lists**, each with its own screen.
- **Excel import (W16).** Reuse the Phase 1 CLI importer's parser and rules.
  - Template download, and upload of `.xlsx` or `.csv`.
  - A preview that marks every row New, Update, Warning or Error with the reason. Rows are matched by item code.
  - Only valid rows are imported. The error rows can be downloaded.
  - Options to create new categories and to deactivate items missing from the file.
  - It runs in one transaction and writes an audit summary.
- **Excel export** of the whole menu.
- Menu changes reach every POS, KDS and QR menu within a minute through realtime events.

### P2-3 Floor plan editor and QR cards (W17)

- **Areas:** shown as tabs; areas can be added, renamed and reordered.
- **Tables:**
  - placed by drag and drop on a grid, by mouse or touch, and resizable;
  - shapes: square, round, long, oval;
  - a seat count;
  - walls, the bar and labels can be placed too;
  - a "QR ordering" switch per table.
- **Saving** bumps a layout version, so open POS floor plans reload. Moving or deleting a table that has an open order is refused.
- **QR tokens:** each table has a fixed, signed QR token. The owner can rotate it if a card is lost, which invalidates the old one.
- **QR table cards:** print one card or all of them as an A6 PDF with the outlet logo, the table name and "Scan to order".

### P2-4 Users, devices, printers, payments and settings (W18, W21, W22, W26)

- **Users & roles (W18):**
  - a staff list;
  - new staff get an auto-generated 4-digit PIN that is shown once;
  - PIN reset and deactivation;
  - restriction to some stalls (decision B5);
  - the role permission matrix with limits. Only the owner can edit it, and every change is audited.
- **Printers & devices (W21), within print agent v2.1:**
  - **Printers:** name, connection details for USB, network or Bluetooth, paper width, and what each prints (bills, reports, which stations).
  - **Station modes (FR-KIT-10):** each station is linked to a kitchen screen, a printer, or both.
  - **Phase 1 must use these settings.** Wire the Phase 1 printing path to read them if it doesn't already, and keep the agent's `config.json` working as a fallback.
  - **Test print:** sent through the local agent of the browser that is open, when that agent can be reached. Otherwise show a clear message.
  - **Devices:** last seen, rename, and remove. Removing a device logs it out at once.
  - No pairing codes, live printer status or remote queue view: those need print agent v3.
- **Payments, tax & charges (W22):**
  - payment methods (cash, non-cash, and credit only if Phase 1 already takes it), quick cash buttons and the smart-suggestions setting;
  - effective-dated taxes: a past rate is never edited; a new rate is added instead;
  - service charge rules per order type, delivery charges and zones;
  - bill copies and the Pre-bill button switch.
  - No tips setting: tips are out of scope.
- **Outlet settings (W26):**
  - bill header, logo, footer and bill QR;
  - open-item rules;
  - QR ordering options: enable, waiter approval, table code, approve every round;
  - kitchen acceptance and auto-accept per station;
  - the business-day cut-off (decision B7);
  - the feature switches for coupons, gift cards, loyalty and QR ordering;
  - currency and time zone, read-only.

  Every change updates the POS immediately and is audited.

### P2-5 Customers and promotions (W19, W20, W5b, W11)

- **Customers at the POS (FR-ORD-13 to -16, FR-PRM-06):** search for or create a customer by phone, on the order and on the payment screen, so points and coupons have a customer.
- **Coupons:**
  - **Codes:** either one shared code, or a batch of unique single-use codes with a prefix. Unique codes are cryptographically random and use characters that can't be confused with each other.
  - **Value:** a %, an amount, or a free item.
  - **Applies to:** the whole bill, categories, items or stalls.
  - **Conditions:** minimum bill, dates, days, hours, order types, uses per code and per customer, and whether the coupon combines with other offers.
  - **Admin:** export the codes to Excel, print voucher PDFs with a QR (decision C5), track every use, deactivate.
  - **Validation** runs on the server inside the payment transaction, so a code can't be used twice even when two tills try at once.
- **Gift cards (decision C3):**
  - sold at the POS as an item with a value, with a unique code and QR, and a printed voucher;
  - balance check; partial spending as a payment method;
  - refunds restore the balance;
  - an outstanding-balance report, since there is no journal.
- **Loyalty (decisions C1, C4):**
  - points are earned on paid bills, counted after discounts and before service charge and tax;
  - points can be spent as a payment method;
  - points expire through a worker job;
  - manual adjustments need manager approval and are audited;
  - the bill shows a points line (FR-PRM-08);
  - returns take the points back (FR-VOID-05);
  - tiers apply if the owner sets them.
- **Happy hours** (FR-PRM-02): time-based price lists, or a % off categories. Plus **discount reasons**.
- **The POS side:**
  - turn on the Coupon, Gift card and Loyalty tabs in W5b and the More menu;
  - add the gift card and loyalty-points payment methods to W11;
  - redemption follows FR-PRM-10: one coupon unless it combines, and a total never below zero.

  Everything stays behind the `features` flags, which the owner turns on in Outlet settings.

- **Customers & loyalty (W20):**
  - a list with search by name or phone;
  - a profile with visits, spend, points and history;
  - Excel export;
  - delete on request, which anonymises the customer and keeps the bills (Sri Lanka PDPA).

### P2-6 QR ordering (URS §8; W7, W8; decisions D1–D5)

- **The menu page:** `apps/guest` at `/g/t/<tableToken>` shows the outlet's QR menu on phones: categories, photos, descriptions, add-ons, sold-out items and prices.
- **Ordering works only while staff have the table open.**
  - A closed table is browse-only: it shows "Please ask our staff to seat you" and has no Order button.
  - When the bill is paid, the seating ends and the same QR stops taking orders.
- **Waiter approval:**
  - The first order of a seating goes to **Pending QR orders** on the POS (W8), with an alert and a red flashing table.
  - The waiter can Approve, which sends the order to the kitchen, where the chef accepts it as usual. The waiter can also Edit the order, or Reject it with a reason.
  - Later rounds go straight through, unless "approve every round" is on.
  - A manager is alerted on POS screens when an order waits 5 minutes (a worker timer).
  - Approvals and rejections are audited.
- **Printing (decision D4):**
  - Approved and later QR rounds must print KOT/BOT through the **existing Phase 1 printing path** on the cashier POS running print agent v2.1, and appear on the kitchen screen.
  - If Phase 1 prints only from the device that sends the order, add a **print relay** to the POS terminal marked as the print host. It listens for realtime print events and forwards them to its local agent. Jobs are idempotent and are never lost or printed twice: a job is held until the host is online and acknowledges it.
  - Test this with the fake ESC/POS printer.
- **The table code (decision D3, optional):**
  - a new 4-digit code for each seating, shown on the POS when the table opens and optionally printed on a welcome slip;
  - the guest enters it once;
  - it locks after 5 wrong tries.
- **What the guest sees:**
  - order status: Sent → Waiter approval → Kitchen accepted → Ready;
  - the table's running total;
  - **Call waiter** and **Ask for the bill** buttons, which raise alerts on the POS.
- **Limits:**
  - a maximum quantity per item;
  - a maximum number of orders per seating per 10 minutes;
  - rate limits per IP and per token;
  - a 100 kB request size limit;
  - prices are recalculated on the server; never trust prices from the guest.

  Guests never see other tables, staff names, or totals other than their own table's.

- **Takeaway QR (decision D5):** only if every "Must" item is done and tested.

### P2-7 Dashboard, reports and audit log (W13, W23, W25)

- **Business day:** there is no Z report, so a bill belongs to the business day it was paid in, using the cut-off from decision B7. Put this in one shared function that every report uses.
- **Dashboard (W13):**
  - today's sales, bills, average bill, and sales by hour;
  - top items and sales per stall;
  - live status: open tables, pending QR orders, the kitchen queue, sold-out items;
  - "needs attention" alerts.

  It refreshes every minute and on realtime events. No shift or printer-status tiles.

- **Reports (W23)**, the URS §15 reports that don't need shifts:
  - sales by day, hour, item, category, **stall**, order type, staff and payment method;
  - discounts, coupons, gift cards and loyalty;
  - voids and returns with reasons;
  - Open items;
  - tax and service charge.

  They share one set of filters (dates, outlet, order type, staff, stall) and a comparison period, and export to Excel and PDF. No scheduled emails.

  **All figures come from paid bills and must agree with the bills to the cent.** Write a reconciliation test that checks this across reports.

- **Audit log (W25):** a read-only viewer with filters and links to the bill, order, user or setting. It must never be editable; the app role already can't update or delete rows.

### P2-8 Hardening, full audit and deliverables

See §5 and §6.

---

## 5. Testing and quality audit (fix, re-run, repeat until everything passes)

Use the same tools as Phase 1:

- Vitest and Playwright (multi-context);
- the **Chrome DevTools MCP server** (`claude mcp add chrome-devtools -- npx -y chrome-devtools-mcp@latest` if it isn't added yet);
- Lighthouse and autocannon/k6;
- `pnpm audit`, gitleaks and the OWASP ZAP baseline.

Then add the following.

**Functional**

- **Unit tests** at 100% coverage for all new `packages/core` logic:
  - coupon eligibility and stacking;
  - loyalty earning, spending and expiry;
  - gift card balances;
  - happy-hour pricing;
  - business-day assignment and per-stall totals.
- **Integration tests** for every new route:
  - the happy path, validation errors, permission denied and idempotent replay;
  - concurrency: two tills redeeming the same single-use coupon, two waiters approving the same QR order, a gift card spent on two tills at once.
- **Playwright E2E** for every Phase 2 item in URS §22: the QR ordering, coupon and loyalty checks. Skip the booking and shift checks, which are out of scope. Run several browser contexts at once: **a guest phone, the waiter tablet, the kitchen screen and the cashier**. One "day in the life" run should cover:
  1. The waiter opens table 5.
  2. The guest scans the QR, orders, and the order waits for approval.
  3. The waiter approves, the KOT prints on the fake printer, and the kitchen accepts and finishes the order.
  4. A second round goes straight through.
  5. The guest asks for the bill.
  6. The customer is attached, a coupon and loyalty points are used, and the bill is paid.
  7. The QR becomes browse-only.
  8. A gift card is sold and later partly spent.
  9. The dashboard and reports agree with the bills to the cent.
  10. Every action appears in the audit log.
- **Back-office E2E:**
  - import a 210-row Excel menu with 5 bad rows; check the errors, and that the valid rows land and appear on the POS and the QR menu;
  - edit the floor plan and see the POS update live;
  - rotate a table's QR and check that the old card stops working;
  - generate 200 coupons and redeem one;
  - add a tax with a future effective date;
  - add a user restricted to one stall and check what they can see;
  - change printer routing and check that the next KOT follows it.
- **Phase 1 regression:** every Phase 1 E2E test still passes.

**UI and UX (Chrome DevTools MCP)**

- Compare every in-scope back-office screen with its wireframe on a 1440×900 laptop and a 1280×800 tablet.
- Compare the guest pages (W7) on 390×844 and 360×740 phones, in light and dark mode.
- No console errors or warnings, and no failed requests other than intentional ones.
- axe-core: no serious or critical issues on the back office or the guest pages.

**Performance**

- **Guest pages**, with Lighthouse mobile on a throttled mid-range phone: Performance ≥ 90, Accessibility ≥ 95, LCP < 2.5 s. The guest JS bundle stays under 200 kB gzipped.
- **Back office:** pages load in under 1 s on the LAN.
- **Reports:** over 12 months of seeded data (generate a realistic year of bills), they return in under 3 s. Check the queries with `EXPLAIN ANALYZE` and add indexes where needed.
- **Load:** 200 guests browsing and 30 placing orders in 5 minutes while 10 terminals sell. POS p95 stays under 300 ms (NFR-01).

**Security (the guest pages are new public attack surface)**

- **Authorization:** extend the matrix to every back-office route × role × scope. Back-office pages must be unreachable with a POS cookie, and POS routes must be unreachable from a guest request.
- **The `pos_guest` role:** prove with tests that it can't read staff, sessions, audit rows, other tables' orders, or other tenants' data.
- **QR abuse**, each with a test:
  - a token used after the table closes;
  - forged, edited or rotated tokens;
  - brute-forcing the table code;
  - ordering at another table;
  - price tampering;
  - oversized and malformed request bodies;
  - replayed requests.
- **Back office:**
  - password policy, lockout and TOTP;
  - session fixation and CSRF;
  - clickjacking (`frame-ancestors 'none'`);
  - a strict CSP with no `unsafe-inline` scripts;
  - upload validation: type sniffing, size limits, re-encoding;
  - no formula injection in Excel exports: prefix any cell that starts with `= + - @`.
- **Coupons and gift cards:** codes are unguessable, can't be enumerated, and can't be spent twice under concurrency.
- **Scans:** an OWASP ZAP **full scan** of `apps/guest` and a baseline scan of `/admin`; `pnpm audit` with no high or critical issues; gitleaks over the whole git history.
- **Logs:** no PIN, password, TOTP secret, token or card data may appear in them.

**Error handling.** Test what happens when:

- Gotenberg is down: a clear error, then a retry;
- an Excel file is huge, corrupt or the wrong type;
- the print host is offline during a QR order: the kitchen screen still works and the jobs wait;
- realtime is down: the screens fall back to polling;
- the guest loses connection mid-order: the resend is idempotent;
- every container restarts during the day-in-the-life run.

**The fix loop**

1. Record every failure in `docs/QA_REPORT_PHASE2.md`.
2. Fix the root cause, not the test, and add a regression test.
3. Re-run **the whole suite** until it is green.

Never skip a test or loosen an assertion to make it pass. If something can't be tested here (real printers, real phones), write in the report what I need to check on site.

---

## 6. Deliverables

1. **The branch:** `phase-2`, pushed, with all milestones. Open a pull request with `gh pr create` if `gh` is logged in, and link the QA report in it.
2. **The docs:** update `README.md`, `CLAUDE.md` and `docs/INSTALL.md`. They must cover:
   - the back office first login, the owner's TOTP setup and the CLI password reset;
   - the guest page address, and DNS/Caddy setup for a real domain;
   - Gotenberg;
   - printing QR table cards;
   - setting up the print host for QR orders;
   - the Phase 2 go-live checklist.
3. **`docs/QA_REPORT_PHASE2.md`**, with:
   - test counts and coverage;
   - Lighthouse and performance numbers, and load test results;
   - security scan summaries;
   - screenshots of every Phase 2 screen next to its wireframe;
   - the issues found and fixed, and known limitations.
4. **Tracking files:** `docs/CHANGELOG.md` updated for each milestone, and the Phase 2 section of `TODO.md` fully ticked.
5. **`docs/PHASE3_NOTES.md`**, listing what is left:
   - shifts, cash and the X/Z reports with the journal;
   - print agent v3;
   - staff reservations and online booking;
   - offline mode;
   - SMS and email;
   - finance and inventory links;
   - the remaining POS items.

   For each, note how Phase 2 is ready for it. For example, reports must switch to Z-based business days once Z exists.

## 7. Working rules for this run

- Follow `CLAUDE.md` and keep it up to date.
- Commit in small steps, using Conventional Commits with requirement IDs. Never commit failing code or secrets.
- Keep `TODO.md` up to date so that a new session can continue exactly where you stopped. End each session with a dated "Next steps" line.
- Use subagents for independent work, for example the guest app while the back office is being built, and for a fresh-eyes review of each milestone before you close it.
- **Stop and ask me before you:**
  - change the stack;
  - change the money, tax or accounting rules;
  - change the Phase 2 scope;
  - change any owner decision;
  - touch anything in the out-of-scope table in §1;
  - do anything the decisions file marks `ASK`.

  For everything else, decide sensibly, record the decision in the milestone plan and carry on.
