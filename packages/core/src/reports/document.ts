const absMinor = (v: bigint) => (v < 0n ? -v : v);
import type { SalesReport, ZExtras } from "./sales-report";

/**
 * The X, shift close and Z reports as printed lines (layout P2,
 * docs/printouts/P2-x-shift-z.png; FR-CSH-08, -09, -11). The same lines are
 * shown on screen and, from M7, sent to the print agent. Lines beyond P2
 * (taxes, delivery, rounding, refunds, tips, floats from the safe, opening
 * differences) appear only when non-zero, so an ordinary day prints exactly P2.
 */

export type ReportKind = "X" | "SHIFT" | "Z";

export interface ReportHeader {
  shopName: string;
  /** X-0187, S-0311, Z-0042. */
  number: string;
  /** ISO date of the business day (YYYY-MM-DD). */
  businessDate: string;
  terminal: string;
  /** X and shift close only. */
  cashier?: string;
  openedAt: Date;
  /** Closed at (shift, Z) or printed at (X). */
  closedAt: Date;
}

export interface ReportDoc {
  kind: ReportKind;
  header: ReportHeader;
  report: SalesReport;
  /**
   * Shift: this shift's opening difference (counted float − float left by the
   * previous shift). Z: the day's total, already inside the day's difference.
   */
  openingDifferenceMinor: bigint;
  /** Z only: cash count, sales by category and shifts. */
  z: ZExtras | null;
}

export interface PrintLine {
  text: string;
  bold?: true;
  /** Double width and height (the title). */
  big?: true;
  /** Double height (the difference). */
  tall?: true;
  center?: true;
}

export interface RenderOptions {
  /** Characters per line: 48 on 80 mm paper. */
  width?: number;
  timeZone?: string;
}

const TITLE: Record<ReportKind, [string, string, string]> = {
  X: ["X REPORT", "Interim - shift still open", "*** NOT A CLOSE ***"],
  SHIFT: ["SHIFT CLOSE", "Shift closed - handover", "*** END OF SHIFT ***"],
  Z: ["Z REPORT", "End of day - counters reset", "*** END OF DAY ***"],
};

/** 123456789n → "1,234,567.89" (two decimals, as LKR). */
export function formatMinor(minor: bigint): string {
  const abs = absMinor(minor);
  const whole = (abs / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const cents = (abs % 100n).toString().padStart(2, "0");
  return `${minor < 0n ? "-" : ""}${whole}.${cents}`;
}

/** Quantity in thousandths → "214", "1.5", "0.25". */
export function formatQty(qtyMilli: bigint): string {
  const whole = qtyMilli / 1000n;
  const frac = (qtyMilli % 1000n).toString().padStart(3, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

/** X-0187: at least four digits. */
export function reportNumber(prefix: "X" | "S" | "Z", n: number): string {
  return `${prefix}-${String(n).padStart(4, "0")}`;
}

const signed = (minor: bigint) => (minor > 0n ? `+${formatMinor(minor)}` : formatMinor(minor));

function differenceText(minor: bigint): string {
  if (minor === 0n) return "0.00 OK";
  return `${signed(minor)} ${minor < 0n ? "SHORT" : "OVER"}`;
}

function wrap(textIn: string, width: number): string[] {
  const indent = /^ */.exec(textIn)![0];
  const words = textIn
    .trim()
    .split(/ +/)
    .filter((w) => w !== "")
    // A word longer than the line is cut (labels are short; this keeps every line on the paper).
    .flatMap((w) => w.match(new RegExp(`.{1,${width - indent.length}}`, "g"))!);
  const out: string[] = [];
  let line = indent;
  for (const word of words) {
    const candidate = line.trim() === "" ? indent + word : `${line} ${word}`;
    if (candidate.length <= width || line.trim() === "") line = candidate;
    else {
      out.push(line);
      line = indent + word;
    }
  }
  out.push(line);
  return out;
}

function dateParts(d: Date, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone,
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(d)
      .map((p) => [p.type, p.value]),
  ) as Record<string, string>;
  return {
    date: `${parts.day}/${parts.month}/${parts.year}`,
    time: `${parts.hour}:${parts.minute}`,
  };
}

export function renderReport(doc: ReportDoc, opts: RenderOptions = {}): PrintLine[] {
  const width = opts.width ?? 48;
  const tz = opts.timeZone ?? "Asia/Colombo";
  const out: PrintLine[] = [];
  const line = (text: string, style: Omit<PrintLine, "text"> = {}) => out.push({ text, ...style });
  const lr = (left: string, right: string, style: Omit<PrintLine, "text"> = {}) => {
    const chunks = wrap(left, width - right.length - 1);
    chunks.forEach((c, i) =>
      i === chunks.length - 1 ? line(c.padEnd(width - right.length) + right, style) : line(c),
    );
  };
  const section = (name: string) => {
    line("-".repeat(width));
    line(name);
  };
  const stamp = (d: Date) => {
    const p = dateParts(d, tz);
    return `${p.date} ${p.time}`;
  };

  const { header: h, report: r, kind } = doc;
  const [title, subtitle, closing] = TITLE[kind];
  line(h.shopName, { bold: true, center: true });
  line(title, { big: true, bold: true, center: true });
  line(subtitle, { center: true });
  line("=".repeat(width));
  lr("Report No", h.number);
  const [y, m, d] = h.businessDate.split("-");
  lr("Business date", `${d}/${m}/${y}`);
  lr("Terminal", h.terminal);
  if (kind !== "Z" && h.cashier) lr("Cashier", h.cashier);
  lr("Opened", stamp(h.openedAt));
  lr(kind === "X" ? "Printed" : "Closed", stamp(h.closedAt));

  // SALES
  const s = r.sales;
  section("SALES");
  lr("Bills", String(s.bills));
  lr("Guests", String(s.guests));
  lr("Gross sales", formatMinor(s.grossMinor));
  if (s.discountsMinor) lr("Discounts", formatMinor(-s.discountsMinor));
  lr("Net sales", formatMinor(s.netMinor));
  if (s.serviceChargeMinor) lr("Service charge", formatMinor(s.serviceChargeMinor));
  for (const t of s.taxes.filter((t) => !t.inclusive)) lr(t.name, formatMinor(t.amountMinor));
  if (s.deliveryMinor) lr("Delivery charges", formatMinor(s.deliveryMinor));
  if (s.roundingMinor) lr("Rounding", formatMinor(s.roundingMinor));
  lr("TOTAL SALES", formatMinor(s.totalSalesMinor), { bold: true });
  for (const t of s.taxes.filter((t) => t.inclusive))
    lr(`  incl. ${t.name}`, formatMinor(t.amountMinor));
  if (s.bills) lr("Average bill", formatMinor(s.averageBillMinor));
  if (s.refunds.count) lr(`Refunds (${s.refunds.count})`, formatMinor(-s.refunds.amountMinor));

  // PAYMENTS
  section("PAYMENTS");
  for (const p of r.payments.methods) lr(`${p.name} (${p.count})`, formatMinor(p.amountMinor));
  lr("Total collected", formatMinor(r.payments.totalCollectedMinor), { bold: true });
  if (r.payments.tips.count)
    lr(`Tips (${r.payments.tips.count})`, formatMinor(r.payments.tips.amountMinor));

  // CASH DRAWER
  const c = r.drawer;
  section("CASH DRAWER");
  lr("Opening float", formatMinor(c.openingFloatMinor));
  if (c.floatsFromSafeMinor) lr("+ Floats from safe", formatMinor(c.floatsFromSafeMinor));
  lr("+ Cash sales", formatMinor(c.cashSalesMinor));
  if (c.cashTipsMinor) lr("+ Cash tips", formatMinor(c.cashTipsMinor));
  if (c.payInsMinor) lr("+ Pay-ins", formatMinor(c.payInsMinor));
  if (c.dropsMinor) lr("- Cash drops (to safe)", formatMinor(-c.dropsMinor));
  if (c.payoutsMinor) {
    lr("- Payouts", formatMinor(-c.payoutsMinor));
    for (const p of c.payouts) lr(`    ${p.category}`, formatMinor(p.amountMinor));
  }
  if (c.cashRefundsMinor) lr("- Cash refunds", formatMinor(-c.cashRefundsMinor));
  lr("Expected in drawer", formatMinor(c.expectedMinor), { bold: true });
  if (c.close) {
    lr("Counted", formatMinor(c.close.countedMinor));
    lr("Difference", differenceText(c.close.differenceMinor), { bold: true, tall: true });
  }
  if (doc.openingDifferenceMinor) {
    if (kind === "Z") lr("  incl. opening differences", signed(doc.openingDifferenceMinor));
    else lr("Opening difference", differenceText(doc.openingDifferenceMinor));
  }

  if (doc.z) {
    const z = doc.z;
    if (z.cashCount.length || z.looseCashMinor) {
      section("CASH COUNT");
      for (const k of z.cashCount)
        lr(
          `  ${formatMinor(k.denominationMinor).replace(/\.00$/, "").replace(/,/g, "").padStart(5)} x ${k.count}`,
          formatMinor(k.amountMinor),
        );
      if (z.looseCashMinor) lr("  Coins", formatMinor(z.looseCashMinor));
      lr(
        "  Total counted",
        formatMinor(z.cashCount.reduce((a, k) => a + k.amountMinor, 0n) + z.looseCashMinor),
      );
    }
    if (z.categories.length) {
      section("SALES BY CATEGORY");
      for (const k of z.categories)
        lr(`${k.name} (${formatQty(k.qtyMilli)})`, formatMinor(k.grossMinor));
    }
    if (z.shifts.length) {
      section("SHIFTS");
      z.shifts.forEach((sh, i) => {
        lr(`#${i + 1} ${sh.cashierName}`, formatMinor(sh.totalSalesMinor));
        const span = `   ${dateParts(sh.openedAt, tz).time} - ${dateParts(sh.closedAt, tz).time}`;
        lr(
          span,
          sh.status === "Balanced"
            ? "Balanced"
            : `${sh.status} ${formatMinor(absMinor(sh.differenceMinor))}`,
        );
      });
    }
  }

  if (r.voids.qtyMilli) {
    section("VOIDS (not in sales)");
    lr(`Voided items (${formatQty(r.voids.qtyMilli)})`, formatMinor(r.voids.valueMinor));
  }

  line("=".repeat(width));
  line("");
  const blank = "_".repeat(Math.min(22, width - 14));
  line(`Cashier    : ${blank}`);
  line("");
  line(`Supervisor : ${blank}`);
  line("");
  line(closing, { bold: true, center: true });
  return out;
}
