# POS Print Agent

A small program that runs on each cashier PC and lets your **web POS print instantly**, with no print preview and no dialog, just like an old Windows POS.

- **Customer bills** with your **logo**, totals, change and an optional **QR code**
- **KOT / BOT**: kitchen and bar order tickets, sent automatically to the right printer
- **Cash drawer** opens automatically (for cash payments, or always)
- **USB, network (LAN/Wi-Fi) and Bluetooth** printers
- **Epson, Xprinter, Bixolon** and other 80mm / 58mm ESC/POS thermal printers
- **Print queue**: if a printer is off, unplugged or out of paper, tickets wait and print by themselves when it is back, even after a PC restart
- **Reprints** of any bill, KOT/BOT or report from history
- **Shift reports**: X report, shift close (handover) and Z report (end of day)
- Only **Node.js** is needed. No npm packages to install.

```
                         ┌──────────────── Cashier PC ────────────────┐
 Web POS (Chrome)  ──────►  Print Agent  (http://127.0.0.1:7777)       │
 bill / order as JSON    │      │  queue + history (data/jobs.json)    │
                         │      ├──► USB printer       (bill + drawer) │
                         │      ├──► Network printer   (kitchen KOT)   │
                         │      └──► Bluetooth printer (bar BOT)       │
                         └────────────────────────────────────────────┘
```

---

## Contents

1. [What's in the folder](#1-whats-in-the-folder)
2. [Set up a cashier PC (step by step)](#2-set-up-a-cashier-pc-step-by-step)
3. [config.json explained](#3-configjson-explained)
4. [Using it from your POS web app](#4-using-it-from-your-pos-web-app)
5. [KOT and BOT](#5-kot-and-bot)
6. [Cash drawer](#6-cash-drawer)
7. [Logo](#7-logo)
8. [QR code (optional)](#8-qr-code-optional)
9. [Queue, offline and paper-out behaviour](#9-queue-offline-and-paper-out-behaviour)
10. [Reprints](#10-reprints)
11. [Shift reports: X, shift close and Z](#11-shift-reports-x-shift-close-and-z)
12. [Printer brands and models](#12-printer-brands-and-models)
13. [API reference](#13-api-reference)
14. [Troubleshooting](#14-troubleshooting)
15. [Security](#15-security)

---

## 1. What's in the folder

| File | What it is |
|---|---|
| `server.js` | The agent: HTTP server, print queue, history, printer connections |
| `escpos.js` | Builds the bill, KOT/BOT and test page as ESC/POS printer commands |
| `image.js` | Turns your PNG logo into printer graphics |
| `config.json` | **Your settings**: printers, stations, shop details, logo |
| `logo.png` | Sample logo. Replace it with your own |
| `test.html` | Test and monitor page at http://127.0.0.1:7777 |
| `web-client.js` | Copy into your POS web app: `printBill()`, `sendOrder()`, `printReport()`, `reprint()` … |
| `sample-reports.json` | Sample X and Z report data (used by the test page) |
| `start-hidden.vbs` | Starts the agent in the background when Windows starts |
| `data/` | Created automatically: print queue and history |

---

## 2. Set up a cashier PC (step by step)

### Step 1: Connect the printers in Windows

Each printer is set up once, in one of three ways.

**A. USB printer** (usually the bill printer, with the cash drawer plugged into it)
1. Install the printer's driver from the maker's website and print a Windows test page.
2. *Settings → Bluetooth & devices → Printers & scanners →* your printer *→ Printer properties → Sharing* tab.
3. Tick **Share this printer** and give it a short share name with no spaces, e.g. `POS80`.
4. In `config.json` use `"type": "shared", "path": "\\\\localhost\\POS80"`.

**B. Network printer** (LAN cable or Wi-Fi, usually kitchen/bar)
1. Give the printer a **fixed IP address**, either in the printer's settings or as a DHCP reservation in the router. Hold the feed button while switching on to print its self-test page, which shows the current IP.
2. Check the PC can reach it. In PowerShell:
   `Test-NetConnection 192.168.1.50 -Port 9100` should show `TcpTestSucceeded : True`.
3. In `config.json` use `"type": "network", "host": "192.168.1.50", "port": 9100`.
   No Windows driver is needed for network printers.

**C. Bluetooth printer**
1. Switch the printer on, then *Settings → Bluetooth & devices → Add device → Bluetooth* and pair it (PIN is usually `0000` or `1234`).
2. Find its COM port: *Settings → Bluetooth & devices → Devices → More Bluetooth settings → COM Ports* tab. Use the **Outgoing** port, e.g. `COM5`.
3. In `config.json` use `"type": "bluetooth", "port": "COM5"`.
4. Keep the printer within range of the PC. Each Bluetooth ticket takes a second or two longer than USB or network.

### Step 2: Install Node.js

Download the **LTS** version from https://nodejs.org and install it with the default options.
Check in a new Command Prompt: `node -v` should show v18 or newer.

### Step 3: Copy the agent and edit config.json

1. Copy the `pos-print-agent` folder to `C:\pos-print-agent`.
2. Open `config.json` in Notepad and set:
   - your **printers** (from Step 1),
   - which printer prints **bills** (`billPrinter`),
   - which printer gets **KOT** and **BOT** (`stations`),
   - your **shop name, address, footer** and **logo**,
   - your web app's address in `allowedOrigins`.

   See [section 3](#3-configjson-explained) for every setting.

### Step 4: Start it and print a test

```
cd C:\pos-print-agent
node server.js
```

You should see something like:

```
Logo loaded: logo.png (384x192 dots)
POS Print Agent 2.1.0 listening on http://127.0.0.1:7777
Printers: receipt (shared), kitchen (network), bar (bluetooth)
Stations: kitchen -> kitchen [KOT], bar -> bar [BOT]
```

Open **http://127.0.0.1:7777** in Chrome and try, in order:
1. **Test page** on each printer. Check the `1234567890…` line exactly fills one row (see [section 12](#12-printer-brands-and-models) if not).
2. **Open drawer** on the bill printer.
3. **Sample order (KOT + BOT)**. A KOT should come out in the kitchen and a BOT at the bar.
4. **Sample bill**, which should have the logo and open the drawer (cash).
5. **Reprint** buttons.

The page also shows each printer's status and the recent print jobs, with **Retry** and **Cancel** buttons.

### Step 5: Start automatically with Windows

1. Press **Win + R**, type `shell:startup`, press Enter. A folder opens.
2. In `C:\pos-print-agent`, right-click `start-hidden.vbs` → *Show more options → Create shortcut*.
3. Move that shortcut into the Startup folder.
4. Restart the PC and open http://127.0.0.1:7777 to check. The agent runs hidden and writes its log to `agent.log`.

To stop it: Task Manager → *Details* → end `node.exe`.

### Step 6: Connect your POS web app

Copy `web-client.js` into your web app and call it from your buttons ([section 4](#4-using-it-from-your-pos-web-app)).

The first time your hosted POS (e.g. `https://pos.yourdomain.com`) talks to the agent, **Chrome may ask to allow access to devices on your local network. Click Allow.** This happens once per PC.

---

## 3. config.json explained

```jsonc
{
  "port": 7777,                         // agent address: http://127.0.0.1:7777
  "allowedOrigins": [                   // ONLY these websites may print. Exact scheme+host+port.
    "http://localhost:5173",            //   your dev server
    "https://pos.yourdomain.com"        //   your live POS
  ],

  "billPrinter": "receipt",             // printer used for customer bills

  "stations": {                         // where KOT/BOT tickets go
    "kitchen": { "printer": "kitchen", "title": "KOT" },
    "bar":     { "printer": "bar",     "title": "BOT" }
  },
  "defaultStation": "kitchen",          // for items sent without a station

  "queue": {
    "retryEverySeconds": 5,             // how often to retry an offline printer
    "giveUpAfterMinutes": 120,          // then the ticket is marked "failed" (can still be retried)
    "waitForPrintSeconds": 4,           // how long a request waits for the printer before answering "queued"
    "keepHistory": 500                  // printed tickets kept for reprints
  },

  "shop": {
    "name": "My Restaurant",            // printed large at the top of the bill
    "lines": ["No. 12, Galle Road, Colombo 03", "Tel: 011 234 5678"],
    "currency": "Rs.",
    "footer": ["Thank you, come again!"],
    "logo": { "file": "logo.png", "width": 384, "threshold": 160, "dither": false },
    "qr": null,                         // e.g. "https://g.page/r/your-review-link" to print on every bill
    "qrText": null,                     // caption above the QR, e.g. "Scan to rate us"
    "qrSize": 6                         // 3 (small) - 8 (large)
  },

  "printers": {
    "receipt": {
      "type": "shared",                 // USB via Windows share
      "path": "\\\\localhost\\POS80",   // = \\localhost\POS80 (backslashes doubled in JSON)
      "width": 48,                      // characters per line: 48 (80mm), 42 (some 80mm), 32 (58mm)
      "cutMode": "partial",             // partial | full | none
      "cashDrawer": "cash",             // cash | always | off
      "drawerPin": 2                    // 2 or 5
    },
    "kitchen": {
      "type": "network",
      "host": "192.168.1.50",
      "port": 9100,
      "width": 48,
      "cutMode": "partial"
      // "checkPaper": false            // turn off the paper-out check if a printer misbehaves
    },
    "bar": {
      "type": "bluetooth",
      "port": "COM5",
      "width": 48,
      "cutMode": "partial"
    }
  }
}
```

The real file must be plain JSON, so don't copy the `//` comments into it.

**Common layouts**

| Restaurant | billPrinter | kitchen station | bar station |
|---|---|---|---|
| One printer for everything | `receipt` | `receipt` | `receipt` |
| Bill at counter + kitchen | `receipt` | `kitchen` | `receipt` (BOT at the counter) |
| Bill + kitchen + bar | `receipt` | `kitchen` | `bar` |
| Two kitchens (e.g. hot + pastry) | add a station `"pastry": { "printer": "pastry", "title": "POT" }` | | |

Restart the agent after changing `config.json`.

---

## 4. Using it from your POS web app

```js
import { printBill, sendOrder, reprint, openDrawer, getStatus } from './web-client.js';
```

Every function returns `{ ok, status, message, jobs }`:

| `status` | Meaning | What to show the cashier |
|---|---|---|
| `printed` | Printed | nothing |
| `queued` | Printer offline / out of paper. The agent will print it when the printer is back | `message` as a warning, e.g. *"Printer at 192.168.1.50 is unreachable. The ticket is saved and will print automatically…"* |
| `waiting-for-agent` | The agent isn't running on this PC. The ticket is kept in the browser and sent when the agent starts | `message` |
| `failed` | Waited longer than `giveUpAfterMinutes` | ask to check the printer, then retry from the test page or reprint |
| `error` | Wrong data or settings (unknown printer/station, no items) | fix the code or config |

### Typical restaurant flow

```js
// 1. Waiter places the order -> KOT to kitchen, BOT to bar
const r1 = await sendOrder({
  orderNo: 1024, table: '5', waiter: 'Nimal',
  items: [
    { name: 'Chicken Fried Rice', qty: 2, station: 'kitchen', note: 'Less spicy' },
    { name: 'Devilled Prawns',    qty: 1, station: 'kitchen' },
    { name: 'Lime Juice',         qty: 3, station: 'bar', note: 'No ice' },
    { name: 'Lion Lager 625ml',   qty: 2, station: 'bar' },
  ],
  note: 'Birthday table - serve together',
}, { id: 'order-1024-round-1' });
if (!r1.ok) showWarning(r1.message);

// 2. Table orders more later -> send ONLY the new items, as a new round
await sendOrder({
  orderNo: 1024, table: '5', waiter: 'Nimal', label: 'ADD-ON',
  items: [{ name: 'Watalappan', qty: 2, station: 'kitchen' }],
}, { id: 'order-1024-round-2' });

// 3. Checkout -> customer bill (drawer opens for cash, per config)
const r2 = await printBill({
  billNo: 'A-1024', table: '5', cashier: 'Kamal',
  items: [
    { name: 'Chicken Fried Rice', qty: 2, price: 1250 },
    { name: 'Devilled Prawns',    qty: 1, price: 2400 },
  ],
  serviceCharge: 490, discount: 0, tax: 0,
  paid: 6000, paymentMethod: 'Cash',
}, { id: 'bill-A-1024' });
if (!r2.ok) showWarning(r2.message);
```

**Always pass an `id`** (your database id for the bill or order round). If the same id is sent twice, for example because the cashier double-clicked or the network retried, the agent prints it **only once**.

### Bill fields

| Field | Required | Notes |
|---|---|---|
| `items[]` | yes | `{ name, qty, price }` |
| `billNo`, `table`, `cashier`, `customer` | no | printed in the header |
| `date` | no | defaults to the PC's date/time |
| `serviceCharge`, `tax`, `discount` | no | amounts, printed when not 0 |
| `subtotal`, `total` | no | calculated if you don't send them |
| `paid`, `paymentMethod`, `change` | no | change is calculated from `paid - total` |
| `openDrawer` | no | `true`/`false` overrides the printer's `cashDrawer` setting |
| `qr`, `qrText` | no | QR for this bill only (overrides `shop.qr`) |
| `footer` | no | lines that replace `shop.footer` for this bill |

Options: `printBill(bill, { id, printer, copies })`. Use `copies: 2` to print a merchant copy (the drawer opens only once).

### Status badge in your POS

```js
setInterval(async () => {
  const s = await getStatus();               // null = agent not running
  if (!s) return setBadge('Print agent offline', 'red');
  const waiting = Object.entries(s.printers).filter(([, p]) => p.waiting > 0);
  setBadge(waiting.length
    ? waiting.map(([name, p]) => `${name}: ${p.waiting} waiting`).join(', ')
    : 'Printers OK', waiting.length ? 'orange' : 'green');
}, 10000);
```

---

## 5. KOT and BOT

- One call to `sendOrder()` sends **one ticket per station**. Items with `station: "kitchen"` print as a **KOT** on the kitchen printer, items with `station: "bar"` print as a **BOT** on the bar printer.
- Items without a station go to `defaultStation`.
- Tickets have **no prices**. Items are printed **bold and double height** so they're easy to read from a distance.
- Each item can have a `note` (e.g. *Less spicy*), shown under it as `>> Less spicy`.
- The order `note` is printed at the bottom of every ticket.
- `label` prints a banner under the title, e.g. `ADD-ON`, `RUSH`, `CANCEL`.
- `type` (e.g. `Takeaway`) is printed large when there is no table.
- Add more stations (pastry, grill, juice bar…) by adding them to `stations` and giving items that station name.

---

## 6. Cash drawer

The drawer plugs into the **bill printer's RJ11 (phone-style) port**. The agent sends the "open drawer" pulse through the printer.

| `cashDrawer` on the printer | Opens when |
|---|---|
| `"cash"` | the bill's `paymentMethod` contains "cash" (Cash, Cash + Card…) |
| `"always"` | every bill |
| `"off"` (default) | never automatically |

- The drawer opens at the **start** of the bill, so the cashier can give change while it prints.
- `bill.openDrawer: true/false` overrides the setting for one bill.
- **Reprints never open the drawer.**
- If the printer is **out of paper**, the drawer **still opens**, and the bill waits in the queue without opening it again.
- Manual open (e.g. a "No sale" button): `openDrawer()`, or the button on the test page.
- If the drawer doesn't open, set `"drawerPin": 5`.

---

## 7. Logo

1. Make a **PNG** of your logo, ideally **black on white or transparent**, wider than tall.
2. Save it in the agent folder (e.g. `logo.png`) and set `shop.logo.file`.
3. `shop.logo.width` is the printed width in dots: **384** is about two-thirds of an 80mm roll, **576** is full width on 80mm, and 58mm printers are capped at 384.
4. Restart the agent and print a test page.

Tips:
- Colours are converted to black and white. Light colours (yellow, light red) may disappear, so use a dark version of the logo.
- `threshold` (0–255, default 160): raise it to make thin or light parts darker, lower it if the logo looks blotchy.
- `dither: true` is for photo-like logos with shading.
- If the logo can't be read, the agent logs the reason and prints bills **without** it, so printing never stops because of the logo.
- Set `"logo": null` to print no logo.

---

## 8. QR code (optional)

- Off by default (`"qr": null`).
- To print a QR on every bill, set e.g. `"qr": "https://g.page/r/your-review-link"` and `"qrText": "Scan to rate your meal"`.
- To print a different QR per bill (e.g. an e-bill link), send `qr` (and `qrText`) in the bill.
- Uses the printer's built-in QR command, supported by most current 80mm models (e.g. Epson TM-T20, TM-T82III, TM-T88V and newer, current Xprinter and Bixolon models). Older models may print nothing for the QR. Everything else on the bill still prints. Print one sample bill to check.

---

## 9. Queue, offline and paper-out behaviour

Every bill and ticket becomes a **job** saved in `data/jobs.json`. Each printer has its own queue, so jobs print **in order** and a problem with the bar printer never holds up bills or KOTs.

| What happens | What the agent does |
|---|---|
| **Printer switched off / cable or Wi-Fi down** | Job waits, retried every 5 s, prints by itself when the printer is back. POS gets `status: "queued"` with the reason. |
| **Out of paper** (network printers report it) | Job waits until paper is loaded. Drawer still opens for cash bills. |
| **Several tickets while a printer is down** | All wait and print in the original order when it's back. |
| **PC restarts / agent closed** | Waiting jobs are saved to disk and print after the agent starts again. |
| **Agent not running when the POS prints** | `web-client.js` keeps the ticket in the browser and sends it when the agent starts (same id, so never printed twice). |
| **Internet goes down** | Printing doesn't use the internet. The agent and printers are on the local network, so printing keeps working as long as your POS page can still take the order. |
| **Waited longer than `giveUpAfterMinutes`** | Job marked `failed`. Retry it from the test page or reprint it. |
| **Same id sent twice** | Printed once. |

Out-of-paper detection works on **network** printers. For **USB** printers the Windows print spooler holds the job until the printer is ready. **Bluetooth** printers are reported as offline when they don't answer.

On the test page (http://127.0.0.1:7777) you can see waiting jobs and **Retry now** or **Cancel** them.

---

## 10. Reprints

```js
await reprint({ billNo: 'A-1024' });                  // last bill with that number
await reprint({ orderNo: 1024 });                     // all KOT/BOT tickets of that order
await reprint({ orderNo: 1024, station: 'kitchen' }); // only the KOT(s)
await reprint({ reportNo: 'Z-0042' });                // an X / shift / Z report
await reprint({ jobId: '...' });                      // a specific job
await reprint({ billNo: 'A-1024', printer: 'kitchen' }); // on another printer
```

- Reprints are marked **`*** REPRINT ***`** and **never open the cash drawer**.
- History keeps the last `keepHistory` (500) jobs.

---

## 11. Shift reports: X, shift close and Z

Your **POS works out the figures** from its database (sales, payments, floats, drops, payouts, counts). The agent only **prints** them in a standard layout.

| Report | When | What it means |
|---|---|---|
| **X report** (`type: "X"`) | Any time during a shift, as often as needed | "How are we doing so far?" Sales, payments and the cash that *should* be in the drawer right now. **Closes nothing, resets nothing.** |
| **Shift close** (`type: "SHIFT"`) | End of each cashier's shift / handover | Cashier counts the drawer; report shows *expected* vs *counted* and any **SHORT / OVER**. That shift is then locked. |
| **Z report** (`type: "Z"`) | Once, when the restaurant closes for the day | Final day total: all shifts, payments, categories, cash count, voids. **Counters reset** and the day can't be changed after it. Z numbers run in sequence (Z-0041, Z-0042…) so a missing Z is noticed. |

### How a day works

1. **Open shift:** cashier logs in and counts the opening **float** (e.g. Rs. 5,000 in change). The POS records it.
2. **During the shift:**
   - **Cash drop:** too much cash in the drawer (above a limit the owner sets, e.g. Rs. 50,000). A supervisor moves cash to the safe. The money is *moved*, not spent.
   - **Payout:** cash taken out to *pay* for something (vegetables from the market, gas, a delivery). Record the amount and reason, plus a receipt. It's an expense for the finance module.
   - **Pay-in:** extra change put into the drawer.
   - Use `openDrawer()` for drops, payouts and pay-ins, so the drawer only opens through the system.
   - Print an **X report** whenever a manager wants a check.
3. **Handover / end of shift:** cashier counts the drawer by note → **shift close** report → cash above the float goes to the safe. The next cashier counts the float and opens their own shift.
4. **Day end:** last shift closes → **Z report** → done.

**Expected in drawer** = opening float + cash sales + pay-ins − cash drops − payouts − cash refunds.

### Printing a report

```js
import { printReport } from './web-client.js';

await printReport({
  type: 'Z',                       // 'X' | 'SHIFT' | 'Z'
  reportNo: 'Z-0042',
  businessDate: '05/12/2026',
  terminal: 'Counter 1',
  cashier: 'Thanuja',              // X and SHIFT
  openedAt: '05/12/2026 08:00',
  closedAt: '05/12/2026 22:15',    // printed time for X; defaults to now
  sales: { bills: 96, guests: 171, gross: 351950, discounts: 7950, refunds: 0, serviceCharge: 34400, tax: 0 },
  payments: [
    { method: 'Cash', count: 58, amount: 201400 },
    { method: 'Card', count: 31, amount: 146800 },
    { method: 'LankaQR', count: 7, amount: 30200 },
  ],
  cash: {
    opening: 5000, payIns: 2000, drops: 150000, payouts: 3700, refunds: 0,
    payoutList: [{ reason: 'Vegetables (market)', amount: 1500 }, { reason: 'Gas cylinder', amount: 2200 }],
    counted: 54500,                // SHIFT and Z: what the cashier counted
    denominations: [{ value: 5000, qty: 8 }, { value: 1000, qty: 10 }, { value: 500, qty: 6 }],
  },
  categories: [{ name: 'Food', qty: 214, amount: 248600 }, { name: 'Bar', qty: 61, amount: 45150 }],
  shifts: [                        // Z: one line per shift
    { no: 1, cashier: 'Thanuja', from: '08:00', to: '14:00', total: 142300, difference: -200 },
    { no: 2, cashier: 'Nimal', from: '14:00', to: '22:15', total: 236100, difference: 0 },
  ],
  voids: { count: 3, amount: 2150 },
}, { id: 'z-0042' });
```

- Every section is optional. Leave out what you don't track.
- If you don't send them, **net sales, total sales, cash sales** (from the "Cash" payment), **expected in drawer** and the **difference** are calculated.
- Reports print on the `billPrinter` unless you pass `{ printer }`.
- Full samples are in `sample-reports.json`, and the test page has **Sample X report / Sample shift close / Sample Z report** buttons.
- In your POS, make sure a Z report can only be run once per day, after all shifts are closed.

---

## 12. Printer brands and models

The agent uses only standard **ESC/POS** commands, which these printers support:

- **Epson** TM-T20, TM-T82, TM-T88, TM-m30 …
- **Xprinter** XP-58, XP-80, XP-Q200, XP-N160 …
- **Bixolon** SRP-330, SRP-350, SRP-352 …
- Rongta, Sewoo, Gprinter, Hoin, Sunmi and most generic 80mm / 58mm thermal printers
- **Star** printers: switch them to **ESC/POS emulation** in Star's settings utility first

Per-printer settings cover the small differences:

| Setting | Values | When to change it |
|---|---|---|
| `width` | `48` (most 80mm), `42` (some 80mm models/modes), `32` (58mm) | On the test page, the `1234567890…` line should exactly fill one row. If it wraps, lower the width. If there's space left, raise it. |
| `cutMode` | `partial` (default), `full`, `none` | Printer has no cutter (`none`), or you prefer full cuts. |
| `drawerPin` | `2` (default), `5` | Drawer doesn't open with pin 2. |
| `checkPaper` | `true` (default), `false` | Network printer prints junk characters at the start of tickets. |

Item names, shop details and notes should be in **English letters**. Thermal printers' built-in fonts can't print Sinhala or Tamil, so those characters come out as `?`.

---

## 13. API reference

All POST requests need `Content-Type: application/json`.

| Method | Path | Body | Does |
|---|---|---|---|
| GET | `/` | | Test & monitor page |
| GET | `/health` | | `{ ok, version, printers: { name: { type, waiting, lastOkAt, lastError } }, stations, billPrinter }` |
| GET | `/jobs?limit=50&status=queued` | | Recent jobs, newest first |
| POST | `/print` | `{ id?, printer?, copies?, bill }` | Customer bill |
| POST | `/order` | `{ id?, order: { orderNo, table, waiter, type, label, note, items: [{ name, qty, note, station }] } }` | KOT/BOT per station |
| POST | `/report` | `{ id?, printer?, report: { type: "X" \| "SHIFT" \| "Z", ... } }` | Shift report |
| POST | `/reprint` | `{ billNo }` / `{ orderNo, station? }` / `{ reportNo }` / `{ jobId }`, optional `printer` | Reprint |
| GET | `/sample-reports.json` | | Sample X and Z report data |
| POST | `/drawer` | `{ printer? }` | Open the cash drawer |
| POST | `/test` | `{ printer? }` | Test page |
| POST | `/jobs/{id}/retry` | `{}` | Retry a waiting/failed/cancelled job now |
| POST | `/jobs/{id}/cancel` | `{}` | Cancel a waiting job |

Responses for printing calls:
- **200** `{ ok: true, status: "printed", jobs: [...] }`
- **202** `{ ok: false, status: "queued" | "failed", message, jobs: [...] }`
- **400 / 403 / 404 / 415** `{ error }`

---

## 14. Troubleshooting

| Problem | Fix |
|---|---|
| Test page says **Agent not reachable** | Agent isn't running. Start it with `node server.js` and read the error it shows. |
| `Port 7777 is already in use` | The agent is already running (maybe hidden). End `node.exe` in Task Manager, or change `port` here and in `web-client.js`. |
| POS gets **"Origin not allowed"** | Add your web app's exact address (e.g. `https://pos.yourdomain.com`, no trailing `/`) to `allowedOrigins` and restart. |
| POS can't reach the agent from a live https site | Accept Chrome's "local network access" prompt. If you blocked it, click the icon left of the address bar on your POS site → *Site settings* and allow **Local network access**. |
| **USB** printer prints nothing | Check the share name matches `path`. Print a Windows test page. Some drivers reject raw data: in *Printer properties → Advanced*, use the maker's POS driver or *Generic / Text Only*. |
| **Network** printer "unreachable" | Wrong IP, printer off, or the PC is on another network/VLAN. Test with `Test-NetConnection IP -Port 9100`. |
| **Bluetooth** "did not respond" | Printer off or out of range, or you used the *Incoming* COM port (use *Outgoing*). Remove the device in Windows and pair again. |
| Totals don't line up on the right | Wrong `width`. Print a test page ([section 12](#12-printer-brands-and-models)). |
| Paper isn't cut | Printer has no cutter (`"cutMode": "none"`), or try `"full"`. |
| Drawer doesn't open | Drawer cable must be in the **bill** printer's DK/RJ11 port. Check `cashDrawer` and the bill's `paymentMethod`, and try `"drawerPin": 5`. |
| Logo missing | Read the agent log line `Logo not printed (...)`. Must be a non-interlaced PNG. |
| Logo too light / blotchy | Raise / lower `threshold`, or use a darker logo. |
| QR not printed | Printer model is too old for built-in QR. |
| Strange characters at the start of network tickets | Set `"checkPaper": false` for that printer. |

The log is in `agent.log` when started with `start-hidden.vbs`, or in the console window when started with `node server.js`.

---

## 15. Security

- The agent listens on **127.0.0.1 only**, so other computers on the network can't send it print jobs.
- Only websites listed in `allowedOrigins` can use it from the browser. Any other website gets **403**.
- POST requests must be JSON, which makes the browser enforce the origin check.
- Request size is limited to 1 MB, and copies to 5 per bill.
