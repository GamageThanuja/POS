'use strict';
// ESC/POS builders for 80mm (and 58mm) thermal printers.
// Uses only standard commands supported by Epson, Xprinter, Bixolon, Rongta,
// Sewoo and other ESC/POS printers.
// Character columns: 80mm = 48 (some models 42), 58mm = 32.

const ESC = 0x1b;
const GS = 0x1d;

// Thermal printers' built-in fonts print plain ASCII reliably. Anything else becomes '?'.
function clean(str) {
  return String(str ?? '').replace(/[^\x20-\x7E\n]/g, '?');
}

function money(n) {
  return Number(n || 0).toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

// Word-wrap to a column width; very long words are split. Leading spaces (indent) are kept on every line.
function wrap(text, width) {
  text = clean(text);
  const indent = text.match(/^ */)[0];
  if (indent) return wrap(text.slice(indent.length), width - indent.length).map(l => indent + l);
  if (width < 1) return [text];
  const lines = [];
  let cur = '';
  for (const w of text.split(' ')) {
    let word = w;
    while (word.length > width) {
      if (cur) { lines.push(cur); cur = ''; }
      lines.push(word.slice(0, width));
      word = word.slice(width);
    }
    if (!cur) cur = word;
    else if ((cur + ' ' + word).length <= width) cur += ' ' + word;
    else { lines.push(cur); cur = word; }
  }
  lines.push(cur);
  return lines;
}

function nowDateTime() {
  const d = new Date();
  const p = n => String(n).padStart(2, '0');
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function nowTime() {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

class Receipt {
  constructor(width = 48) {
    this.width = width;
    this.parts = [Buffer.from([ESC, 0x40])]; // initialise printer
  }
  raw(bytes) { this.parts.push(Buffer.from(bytes)); return this; }
  text(str) { this.parts.push(Buffer.from(clean(str), 'ascii')); return this; }
  line(str = '') { return this.text(str + '\n'); }
  align(where) { return this.raw([ESC, 0x61, { left: 0, center: 1, right: 2 }[where] ?? 0]); }
  bold(on = true) { return this.raw([ESC, 0x45, on ? 1 : 0]); }
  size(w = 1, h = 1) { return this.raw([GS, 0x21, ((w - 1) << 4) | (h - 1)]); }
  divider(ch = '-') { return this.line(ch.repeat(this.width)); }

  // Large text (double width + height), wrapped to half the columns.
  big(str) {
    this.size(2, 2);
    wrap(str, Math.floor(this.width / 2)).forEach(l => this.line(l));
    return this.size(1, 1);
  }

  // Text on the left, value on the right. Long text wraps onto extra lines.
  leftRight(left, right, width = this.width) {
    right = clean(right);
    const chunks = wrap(left, width - right.length - 1);
    chunks.forEach((c, i) => {
      if (i === chunks.length - 1) this.line(c.padEnd(width - right.length) + right);
      else this.line(c);
    });
    return this;
  }

  // Raster image (GS v 0). raster = { widthBytes, height, data } from image.js.
  // Sent in bands so printers with small buffers (many Xprinter models) cope.
  image(raster) {
    if (!raster) return this;
    const BAND = 128;
    for (let y = 0; y < raster.height; y += BAND) {
      const h = Math.min(BAND, raster.height - y);
      this.raw([GS, 0x76, 0x30, 0x00, raster.widthBytes & 0xff, raster.widthBytes >> 8, h & 0xff, h >> 8]);
      this.parts.push(raster.data.subarray(y * raster.widthBytes, (y + h) * raster.widthBytes));
    }
    return this;
  }

  // Native QR code (GS ( k). size 1-16 (module size in dots), error correction M.
  qr(text, size = 6) {
    const data = Buffer.from(clean(text), 'ascii');
    const len = data.length + 3;
    this.raw([GS, 0x28, 0x6b, 4, 0, 0x31, 0x41, 0x32, 0x00]);                 // model 2
    this.raw([GS, 0x28, 0x6b, 3, 0, 0x31, 0x43, Math.min(Math.max(size, 1), 16)]); // module size
    this.raw([GS, 0x28, 0x6b, 3, 0, 0x31, 0x45, 0x31]);                       // error correction M
    this.raw([GS, 0x28, 0x6b, len & 0xff, len >> 8, 0x31, 0x50, 0x30]);       // store data
    this.parts.push(data);
    this.raw([GS, 0x28, 0x6b, 3, 0, 0x31, 0x51, 0x30]);                       // print
    return this.line();
  }

  feed(n = 3) { return this.raw([ESC, 0x64, n]); }

  // cutMode: 'partial' (default), 'full', or 'none' (printers without a cutter)
  cut(mode = 'partial') {
    if (mode === 'none') return this;
    return this.raw([GS, 0x56, mode === 'full' ? 0x41 : 0x42, 0x00]); // feed to cutter, then cut
  }

  // Cash drawer kick through the printer's RJ11 port. pin 2 suits most drawers; some use pin 5.
  openDrawer(pin = 2) { return this.raw([ESC, 0x70, pin === 5 ? 0x01 : 0x00, 0x19, 0xfa]); }

  build() { return Buffer.concat(this.parts); }
}

// ---------------- Customer bill ----------------
// bill = { billNo, date, table, cashier, customer, items: [{ name, qty, price }],
//          subtotal?, serviceCharge, tax, discount, total?, paid, change?, paymentMethod,
//          qr?, qrText?, footer? }
// opts  = printer settings from config.json: { width, cutMode, drawerPin }
// extra = { reprint, openDrawer, logo }
function buildBill(bill, shop = {}, opts = {}, extra = {}) {
  const width = opts.width || 48;
  const r = new Receipt(width);
  const items = Array.isArray(bill.items) ? bill.items : [];
  const subtotal = bill.subtotal ?? items.reduce((s, i) => s + Number(i.qty ?? 1) * Number(i.price || 0), 0);
  const total = bill.total ?? subtotal
    + Number(bill.serviceCharge || 0)
    + Number(bill.tax || 0)
    - Number(bill.discount || 0);

  // Kick the drawer first so it opens while the bill is printing.
  if (extra.openDrawer) r.openDrawer(opts.drawerPin);

  r.align('center');
  if (extra.reprint) r.bold().line('*** REPRINT ***').bold(false);
  if (extra.logo) r.image(extra.logo);
  if (shop.name) r.bold().big(shop.name).bold(false);
  (shop.lines || []).forEach(l => r.line(l));
  r.align('left').divider();

  r.leftRight(bill.billNo ? 'Bill No: ' + bill.billNo : '', bill.date || nowDateTime());
  if (bill.table) r.line('Table: ' + bill.table);
  if (bill.cashier) r.line('Cashier: ' + bill.cashier);
  if (bill.customer) r.line('Customer: ' + bill.customer);
  r.divider();

  for (const it of items) {
    const qty = Number(it.qty ?? 1);
    const price = Number(it.price || 0);
    r.leftRight(it.name, money(qty * price));
    r.line(`  ${qty} x ${money(price)}`);
  }
  r.divider();

  r.leftRight('Subtotal', money(subtotal));
  if (bill.serviceCharge) r.leftRight('Service charge', money(bill.serviceCharge));
  if (bill.tax) r.leftRight('Tax', money(bill.tax));
  if (bill.discount) r.leftRight('Discount', '-' + money(bill.discount));
  r.bold().size(1, 2)
    .leftRight('TOTAL', (shop.currency ? shop.currency + ' ' : '') + money(total))
    .size(1, 1).bold(false);

  if (bill.paid != null) {
    r.leftRight('Paid' + (bill.paymentMethod ? ` (${bill.paymentMethod})` : ''), money(bill.paid));
    const change = bill.change ?? Number(bill.paid) - total;
    if (change > 0) r.leftRight('Change', money(change));
  } else if (bill.paymentMethod) {
    r.leftRight('Payment', bill.paymentMethod);
  }
  r.divider();

  // Optional QR code (feedback link, e-bill, Wi-Fi...). Per bill or default from config.
  const qr = bill.qr ?? shop.qr;
  if (qr) {
    r.align('center');
    const caption = bill.qrText ?? shop.qrText;
    if (caption) r.line(caption);
    r.qr(qr, shop.qrSize || 6);
  }

  r.align('center');
  (bill.footer || shop.footer || ['Thank you, come again!']).forEach(l => r.line(l));
  r.align('left').feed(4).cut(opts.cutMode);
  return r.build();
}

// ---------------- KOT / BOT (kitchen and bar order tickets) ----------------
// order = { orderNo, table, waiter, type ("Dine-in"/"Takeaway"), label ("ADD-ON"), note, time }
// items = [{ name, qty, note }]  (already filtered to this station)
// title = "KOT" / "BOT"
function buildKot(order, items, title, opts = {}, extra = {}) {
  const width = opts.width || 48;
  const r = new Receipt(width);

  r.align('center').bold().big(title || 'KOT').bold(false);
  if (extra.reprint) r.bold().line('*** REPRINT ***').bold(false);
  if (order.label) r.bold().size(1, 2).line(order.label).size(1, 1).bold(false);
  r.align('left').divider();

  if (order.table) r.bold().big('TABLE ' + order.table).bold(false);
  else if (order.type) r.bold().big(String(order.type).toUpperCase()).bold(false);
  r.leftRight(order.orderNo ? 'Order: ' + order.orderNo : '', order.time || nowTime());
  if (order.waiter) r.line('Waiter: ' + order.waiter);
  if (order.table && order.type) r.line('Type: ' + order.type);
  r.divider();

  // Items in bold, double height, so they are easy to read from a distance.
  for (const it of items) {
    const prefix = `${Number(it.qty ?? 1)} x `;
    const lines = wrap(it.name, width - prefix.length);
    r.bold().size(1, 2);
    lines.forEach((l, i) => r.line((i === 0 ? prefix : ' '.repeat(prefix.length)) + l));
    r.size(1, 1).bold(false);
    if (it.note) wrap('>> ' + it.note, width - prefix.length).forEach(l => r.line(' '.repeat(prefix.length) + l));
  }
  r.divider();

  const count = items.reduce((s, i) => s + Number(i.qty ?? 1), 0);
  r.line(`Items: ${count}`);
  if (order.note) {
    r.bold();
    wrap('NOTE: ' + order.note, width).forEach(l => r.line(l));
    r.bold(false);
  }
  r.feed(4).cut(opts.cutMode);
  return r.build();
}

// ---------------- Shift reports: X / SHIFT / Z ----------------
// X     = interim report, shift still open (print any time, changes nothing)
// SHIFT = shift close at handover (cash counted, shortage/excess)
// Z     = end of day, all shifts, counters reset (final)
// The POS calculates the figures; this only lays them out. Missing totals are derived.
//
// report = {
//   type: 'X' | 'SHIFT' | 'Z', reportNo, businessDate, terminal, cashier, openedAt, closedAt,
//   sales:    { bills, guests, gross, discounts, refunds, serviceCharge, tax, net?, total? },
//   payments: [{ method, count, amount }],
//   cash:     { opening, cashSales?, payIns, drops, payouts, refunds, expected?, counted?,
//               payoutList: [{ reason, amount }], denominations: [{ value, qty }] },
//   categories: [{ name, qty, amount }],
//   shifts:   [{ no, cashier, from, to, total, difference }],   (Z)
//   voids:    { count, amount },
// }
function buildReport(rep, shop = {}, opts = {}, extra = {}) {
  const width = opts.width || 48;
  const r = new Receipt(width);
  const type = String(rep.type || 'X').toUpperCase();
  const title = { X: 'X REPORT', Z: 'Z REPORT', SHIFT: 'SHIFT CLOSE' }[type] || type + ' REPORT';
  const sub = {
    X: 'Interim - shift still open',
    SHIFT: 'Shift closed - handover',
    Z: 'End of day - counters reset',
  }[type] || '';
  const neg = n => (Number(n) ? '-' + money(Math.abs(n)) : money(0));
  const section = name => r.divider().bold().line(name).bold(false);
  const has = v => v != null && v !== '';

  r.align('center');
  if (extra.reprint) r.bold().line('*** REPRINT ***').bold(false);
  if (shop.name) r.bold().line(shop.name).bold(false);
  r.bold().big(title).bold(false);
  if (sub) r.line(sub);
  r.align('left').divider('=');

  if (has(rep.reportNo)) r.leftRight('Report No', String(rep.reportNo));
  if (has(rep.businessDate)) r.leftRight('Business date', String(rep.businessDate));
  if (has(rep.terminal)) r.leftRight('Terminal', String(rep.terminal));
  if (has(rep.cashier)) r.leftRight('Cashier', String(rep.cashier));
  if (has(rep.openedAt)) r.leftRight('Opened', String(rep.openedAt));
  r.leftRight(type === 'X' ? 'Printed' : 'Closed', String(rep.closedAt || nowDateTime()));

  // Sales
  const s = rep.sales || {};
  const gross = Number(s.gross || 0);
  const net = s.net ?? gross - Number(s.discounts || 0) - Number(s.refunds || 0);
  const total = s.total ?? net + Number(s.serviceCharge || 0) + Number(s.tax || 0);
  section('SALES');
  if (has(s.bills)) r.leftRight('Bills', String(s.bills));
  if (has(s.guests)) r.leftRight('Guests', String(s.guests));
  r.leftRight('Gross sales', money(gross));
  if (s.discounts) r.leftRight('Discounts', neg(s.discounts));
  if (s.refunds) r.leftRight('Refunds', neg(s.refunds));
  r.leftRight('Net sales', money(net));
  if (s.serviceCharge) r.leftRight('Service charge', money(s.serviceCharge));
  if (s.tax) r.leftRight('Tax', money(s.tax));
  r.bold().leftRight('TOTAL SALES', money(total)).bold(false);
  if (Number(s.bills)) r.leftRight('Average bill', money(total / Number(s.bills)));

  // Payments
  const pays = Array.isArray(rep.payments) ? rep.payments : [];
  if (pays.length) {
    section('PAYMENTS');
    let sum = 0;
    for (const p of pays) {
      sum += Number(p.amount || 0);
      r.leftRight(`${p.method}${has(p.count) ? ` (${p.count})` : ''}`, money(p.amount));
    }
    r.bold().leftRight('Total collected', money(sum)).bold(false);
  }

  // Cash drawer
  const c = rep.cash;
  if (c) {
    const cashPay = pays.find(p => /cash/i.test(p.method || ''));
    const cashSales = c.cashSales ?? (cashPay ? Number(cashPay.amount || 0) : 0);
    const expected = c.expected ?? Number(c.opening || 0) + cashSales + Number(c.payIns || 0)
      - Number(c.drops || 0) - Number(c.payouts || 0) - Number(c.refunds || 0);
    section('CASH DRAWER');
    r.leftRight('Opening float', money(c.opening));
    r.leftRight('+ Cash sales', money(cashSales));
    if (c.payIns) r.leftRight('+ Pay-ins', money(c.payIns));
    if (c.drops) r.leftRight('- Cash drops (to safe)', neg(c.drops));
    if (c.payouts) r.leftRight('- Payouts', neg(c.payouts));
    for (const p of c.payoutList || []) r.leftRight('    ' + p.reason, money(p.amount));
    if (c.refunds) r.leftRight('- Cash refunds', neg(c.refunds));
    r.bold().leftRight('Expected in drawer', money(expected)).bold(false);

    if (has(c.counted)) {
      const diff = Number(c.counted) - expected;
      r.leftRight('Counted', money(c.counted));
      const label = Math.abs(diff) < 0.005 ? 'Balanced' : diff < 0 ? 'SHORT' : 'OVER';
      r.bold().size(1, 2)
        .leftRight('Difference', label === 'Balanced' ? '0.00 OK' : `${diff < 0 ? '-' : '+'}${money(Math.abs(diff))} ${label}`)
        .size(1, 1).bold(false);
    }

    if (Array.isArray(c.denominations) && c.denominations.length) {
      section('CASH COUNT');
      let sum = 0;
      for (const d of c.denominations) {
        const v = Number(d.value) * Number(d.qty || 0);
        sum += v;
        r.leftRight(`  ${String(d.value).padStart(5)} x ${d.qty}`, money(v));
      }
      r.leftRight('  Total counted', money(sum));
    }
  }

  // Category breakdown
  if (Array.isArray(rep.categories) && rep.categories.length) {
    section('SALES BY CATEGORY');
    for (const k of rep.categories) r.leftRight(`${k.name}${has(k.qty) ? ` (${k.qty})` : ''}`, money(k.amount));
  }

  // Shifts in the day (Z)
  if (Array.isArray(rep.shifts) && rep.shifts.length) {
    section('SHIFTS');
    rep.shifts.forEach((sh, i) => {
      r.leftRight(`#${sh.no ?? i + 1} ${sh.cashier || ''}`, money(sh.total));
      const d = Number(sh.difference || 0);
      const dt = Math.abs(d) < 0.005 ? 'Balanced' : `${d < 0 ? 'Short' : 'Over'} ${money(Math.abs(d))}`;
      r.leftRight(`   ${sh.from || ''}${sh.to ? ' - ' + sh.to : ''}`, dt);
    });
  }

  // Voids
  if (rep.voids && Number(rep.voids.count)) {
    section('VOIDS (not in sales)');
    r.leftRight(`Voided items (${rep.voids.count})`, money(rep.voids.amount));
  }

  r.divider('=');
  r.line();
  const blank = '_'.repeat(Math.min(22, width - 14));
  r.line('Cashier    : ' + blank);
  r.line();
  r.line('Supervisor : ' + blank);
  r.line();
  r.align('center').bold()
    .line(type === 'Z' ? '*** END OF DAY ***' : type === 'X' ? '*** NOT A CLOSE ***' : '*** END OF SHIFT ***')
    .bold(false).align('left');
  r.feed(4).cut(opts.cutMode);
  return r.build();
}

// ---------------- Test page ----------------
function buildTest(printerName, opts = {}, logo = null) {
  const width = opts.width || 48;
  const r = new Receipt(width).align('center');
  if (logo) r.image(logo);
  return r
    .bold().big('PRINT TEST').bold(false)
    .line('Printer: ' + printerName)
    .line(nowDateTime())
    .align('left').divider()
    .leftRight('Left text', 'Right text')
    .line('1234567890'.repeat(5).slice(0, width))
    .line(`(${width} columns - the line above should exactly fill one row)`)
    .divider()
    .feed(4).cut(opts.cutMode)
    .build();
}

function buildDrawer(opts = {}) {
  return new Receipt(opts.width || 48).openDrawer(opts.drawerPin).build();
}

module.exports = { Receipt, buildBill, buildKot, buildReport, buildTest, buildDrawer, wrap, clean };
