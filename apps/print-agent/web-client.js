// POS Print Agent - browser client.
// Copy this file into your POS web app (React, Vue, Angular, plain JS).
//
//   import { printBill, sendOrder, reprint, openDrawer, getStatus } from './web-client.js';
//
// Every call returns { ok, status, message, jobs }:
//   status 'printed'           - printed
//   status 'queued'            - printer offline / out of paper; the agent will print it
//                                automatically when the printer is back
//   status 'waiting-for-agent' - the agent on this PC isn't running; the ticket is kept in
//                                this browser and sent automatically when the agent starts
//   status 'failed'            - gave up after the configured time; reprint or retry it
// Show `message` to the cashier when ok is false.

const AGENT_URL = 'http://127.0.0.1:7777';
const OUTBOX_KEY = 'posPrintOutbox';
const RETRY_MS = 5000;

function newId() {
  if (globalThis.crypto && crypto.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
}

async function call(path, body, timeoutMs = 15000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(AGENT_URL + path, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const data = await res.json().catch(() => ({}));
    return { httpStatus: res.status, data };
  } finally {
    clearTimeout(timer);
  }
}

// ---------- Outbox: keeps tickets when the agent is not running ----------

function loadOutbox() {
  try { return JSON.parse(localStorage.getItem(OUTBOX_KEY) || '[]'); } catch { return []; }
}
function saveOutbox(list) {
  try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(list)); } catch { /* storage unavailable */ }
}

let flushTimer = null;
async function flushOutbox() {
  flushTimer = null;
  let box = loadOutbox();
  while (box.length) {
    const item = box[0];
    try {
      await call(item.path, item.body); // same id => the agent never prints it twice
    } catch {
      flushTimer = setTimeout(flushOutbox, RETRY_MS); // agent still down
      return;
    }
    box = loadOutbox().filter(x => x.body.id !== item.body.id);
    saveOutbox(box);
  }
}
function scheduleFlush() {
  if (!flushTimer) flushTimer = setTimeout(flushOutbox, RETRY_MS);
}
if (typeof window !== 'undefined' && loadOutbox().length) scheduleFlush();

async function send(path, body, { keepIfAgentDown = true } = {}) {
  body = { ...body, id: body.id || newId() };
  try {
    const { httpStatus, data } = await call(path, body);
    if (httpStatus >= 400) {
      // Bad request (unknown printer, missing items...) - a programming/config error.
      return { ok: false, status: 'error', message: data.error || `Print error (${httpStatus})`, id: body.id };
    }
    return { ...data, id: body.id };
  } catch {
    if (!keepIfAgentDown) {
      return { ok: false, status: 'agent-offline', message: 'The print agent is not running on this PC.' };
    }
    const box = loadOutbox();
    if (!box.some(x => x.body.id === body.id)) box.push({ path, body, at: Date.now() });
    saveOutbox(box);
    scheduleFlush();
    return {
      ok: false,
      status: 'waiting-for-agent',
      message: 'The print agent is not running on this PC. The ticket is saved and will print as soon as it starts.',
      id: body.id,
    };
  }
}

// ---------- Public API ----------

// Customer bill. Pass a stable `id` (e.g. your bill's database id) so retries never print twice.
// bill = { billNo, table, cashier, items: [{ name, qty, price }], serviceCharge, tax, discount,
//          paid, paymentMethod, openDrawer?, qr?, qrText? }
export function printBill(bill, { id, printer, copies = 1 } = {}) {
  return send('/print', { id, printer, copies, bill });
}

// KOT / BOT. Each item's `station` ("kitchen", "bar") decides which printer gets it.
// order = { orderNo, table, waiter, type, label, note, items: [{ name, qty, note, station }] }
// Send only the NEW items when a table orders more (label: "ADD-ON").
export function sendOrder(order, { id } = {}) {
  return send('/order', { id, order });
}

// Shift reports: type 'X' (interim), 'SHIFT' (handover close) or 'Z' (end of day).
// Your POS calculates the figures; see sample-reports.json for the full shape.
export function printReport(report, { id, printer } = {}) {
  return send('/report', { id, printer, report });
}

// Reprint: { billNo } or { orderNo, station? } or { reportNo } or { jobId }. Never opens the drawer.
export function reprint(query) {
  return send('/reprint', query, { keepIfAgentDown: false });
}

export function openDrawer(printer) {
  return send('/drawer', { printer }, { keepIfAgentDown: false });
}

// { ok, printers: { receipt: { waiting, lastError, ... } } } or null if the agent is not running.
export async function getStatus() {
  try {
    const { data } = await call('/health', null, 3000);
    return data;
  } catch {
    return null;
  }
}

export function ticketsWaitingInBrowser() {
  return loadOutbox().length;
}

/* ---------------- Example ----------------

// 1. Waiter sends the order -> KOT to kitchen, BOT to bar
const r1 = await sendOrder({
  orderNo: 1024, table: '5', waiter: 'Nimal',
  items: [
    { name: 'Chicken Fried Rice', qty: 2, station: 'kitchen', note: 'less spicy' },
    { name: 'Devilled Prawns', qty: 1, station: 'kitchen' },
    { name: 'Lion Lager', qty: 2, station: 'bar' },
  ],
}, { id: 'order-1024-round-1' });
if (!r1.ok) showWarning(r1.message);

// 2. Checkout -> bill (drawer opens automatically for cash if configured)
const r2 = await printBill({
  billNo: 'A-1024', table: '5', cashier: 'Kamal',
  items: [{ name: 'Chicken Fried Rice', qty: 2, price: 1250 }],
  serviceCharge: 250, paid: 3000, paymentMethod: 'Cash',
}, { id: 'bill-A-1024' });
if (!r2.ok) showWarning(r2.message);

// 3. Status badge in the POS header, every 10 seconds
setInterval(async () => {
  const s = await getStatus();
  if (!s) return setBadge('Print agent offline');
  const down = Object.entries(s.printers).filter(([, p]) => p.waiting > 0);
  setBadge(down.length ? down.map(([n, p]) => `${n}: ${p.waiting} waiting`).join(', ') : 'Printers OK');
}, 10000);
*/
