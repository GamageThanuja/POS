import { extname } from "node:path";
import {
  TEMPLATE_COLUMNS,
  formatRs,
  planMenuImport,
  type CheckedRow,
  type ImportItem,
  type ImportOptions,
  type ImportPlan,
  type ImportRow,
} from "@pos/core/menu";
import { and, eq, inArray, isNull } from "drizzle-orm";
import ExcelJS from "exceljs";
import type { Transaction } from "../client";
import * as s from "../schema";
import { audit, CliError, inTenant, type Actor, type CliContext } from "./context";

/** Menu Excel/CSV template and import (FR-ADM-06, W16). Nothing is saved on --dry-run. */

const MAX_ROWS = 5000;

function cellText(v: ExcelJS.CellValue): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") {
    if ("result" in v && v.result !== undefined) return cellText(v.result as ExcelJS.CellValue);
    if ("text" in v) return String(v.text);
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
    if (v instanceof Date) return v.toISOString();
    return "";
  }
  // Numbers come back as JS numbers; prices are reparsed exactly from their decimal text.
  return String(v);
}

export async function readRows(file: string): Promise<ImportRow[]> {
  const wb = new ExcelJS.Workbook();
  const ext = extname(file).toLowerCase();
  let ws: ExcelJS.Worksheet | undefined;
  if (ext === ".xlsx") {
    await wb.xlsx.readFile(file);
    ws = wb.worksheets[0];
  } else if (ext === ".csv") {
    // Keep every CSV value as text: prices must never pass through a JS float.
    ws = await wb.csv.readFile(file, { map: (value: unknown) => value });
  } else {
    throw new CliError("Use an .xlsx or .csv file");
  }
  if (!ws) throw new CliError("The file has no sheet");
  const header = (ws.getRow(1).values as ExcelJS.CellValue[]).map((v) => cellText(v).trim());
  const index = new Map<string, number>();
  header.forEach((h, i) => {
    const col = TEMPLATE_COLUMNS.find((c) => c.toLowerCase() === h.toLowerCase());
    if (col) index.set(col, i);
  });
  for (const required of ["Code", "Name", "Category", "Price"] as const) {
    if (!index.has(required))
      throw new CliError(`Missing column "${required}". Use pnpm cli menu:template`);
  }
  const rows: ImportRow[] = [];
  ws.eachRow({ includeEmpty: false }, (r, n) => {
    if (n === 1) return;
    const values = r.values as ExcelJS.CellValue[];
    const row: ImportRow = {};
    for (const [col, i] of index) row[col as keyof ImportRow] = cellText(values[i] ?? null).trim();
    if (Object.values(row).some((v) => v)) rows.push(row);
  });
  if (rows.length > MAX_ROWS) throw new CliError(`At most ${MAX_ROWS} rows per file`);
  return rows;
}

export async function writeTemplate(file: string): Promise<void> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Menu");
  ws.addRow([...TEMPLATE_COLUMNS]);
  ws.addRow([
    "KT01",
    "Chicken Kottu",
    "",
    "Rice & Kottu",
    "1200.00",
    "Food stall",
    "Main",
    "STD",
    "Size, Extras, Remove",
    "",
    "Dine-in, Takeaway, Delivery, QR",
    "Yes",
  ]);
  ws.getRow(1).font = { bold: true };
  ws.columns.forEach((c) => (c.width = 18));
  if (extname(file).toLowerCase() === ".csv") await wb.csv.writeFile(file);
  else await wb.xlsx.writeFile(file);
}

/** Spreadsheet formula injection guard: text starting with = + - @ is written as plain text. */
export function safeCell(value: string): string {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

export async function writeErrorReport(file: string, rows: readonly CheckedRow[]): Promise<void> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Errors");
  ws.addRow(["Row", ...TEMPLATE_COLUMNS, "Problem"]);
  for (const r of rows.filter((x) => x.status === "error")) {
    ws.addRow([
      r.row,
      ...TEMPLATE_COLUMNS.map((c) => safeCell(r.raw[c] ?? "")),
      safeCell(r.messages.join("; ")),
    ]);
  }
  if (extname(file).toLowerCase() === ".csv") await wb.csv.writeFile(file);
  else await wb.xlsx.writeFile(file);
}

async function loadLookup(tx: Transaction, ctx: CliContext) {
  const stations = await tx
    .select({ id: s.stations.id, name: s.stations.name })
    .from(s.stations)
    .where(eq(s.stations.outletId, ctx.outletId));
  const courses = await tx.select({ id: s.courses.id, name: s.courses.name }).from(s.courses);
  const taxGroups = await tx
    .select({ id: s.taxGroups.id, code: s.taxGroups.code })
    .from(s.taxGroups);
  const addonGroups = await tx
    .select({ id: s.addonGroups.id, name: s.addonGroups.name })
    .from(s.addonGroups)
    .where(eq(s.addonGroups.outletId, ctx.outletId));
  const categories = await tx
    .select({
      id: s.menuCategories.id,
      name: s.menuCategories.name,
      stationId: s.menuCategories.defaultStationId,
      courseId: s.menuCategories.defaultCourseId,
    })
    .from(s.menuCategories)
    .where(and(eq(s.menuCategories.outletId, ctx.outletId), isNull(s.menuCategories.archivedAt)));
  const items = await tx
    .select({
      id: s.menuItems.id,
      code: s.menuItems.code,
      name: s.menuItems.name,
      priceMinor: s.menuItems.priceMinor,
      categoryId: s.menuItems.categoryId,
      stationId: s.menuItems.stationId,
      active: s.menuItems.active,
    })
    .from(s.menuItems)
    .where(eq(s.menuItems.outletId, ctx.outletId));
  const stationName = new Map(stations.map((x) => [x.id, x.name]));
  const categoryName = new Map(categories.map((c) => [c.id, c.name]));
  const openItems = await tx
    .select({ value: s.settings.value })
    .from(s.settings)
    .where(and(eq(s.settings.outletId, ctx.outletId), eq(s.settings.key, "open_items")));
  const defaultTaxGroup =
    (openItems[0]?.value as { defaultTaxGroup?: string } | undefined)?.defaultTaxGroup ?? "STD";
  return {
    ids: { stations, courses, taxGroups, addonGroups, categories, items },
    lookup: {
      categories: categories.map((c) => ({
        name: c.name,
        defaultStation: c.stationId ? (stationName.get(c.stationId) ?? null) : null,
      })),
      stations: stations.map((x) => x.name),
      courses: courses.map((x) => x.name),
      taxGroups: taxGroups.map((x) => x.code),
      addonGroups: addonGroups.map((x) => x.name),
      existingItems: items.map((i) => ({
        code: i.code,
        name: i.name,
        category: categoryName.get(i.categoryId) ?? "",
        priceMinor: i.priceMinor,
        // Effective station: the item's own, else its category's default.
        station: (() => {
          const id =
            i.stationId ?? categories.find((c) => c.id === i.categoryId)?.stationId ?? null;
          return id ? (stationName.get(id) ?? null) : null;
        })(),
        active: i.active,
      })),
      defaultTaxGroup,
    },
  };
}

export async function checkImport(
  ctx: CliContext,
  rows: ImportRow[],
  options: ImportOptions,
): Promise<ImportPlan> {
  return inTenant(ctx, async (tx) =>
    planMenuImport(rows, (await loadLookup(tx, ctx)).lookup, options),
  );
}

/** Applies the valid rows of a plan in one transaction (re-checked inside it). */
export async function applyImport(
  ctx: CliContext,
  actor: Actor,
  rows: ImportRow[],
  options: ImportOptions,
): Promise<ImportPlan> {
  return inTenant(ctx, async (tx) => {
    const { ids, lookup } = await loadLookup(tx, ctx);
    const plan = planMenuImport(rows, lookup, options);
    const byName = <T extends { name: string; id: string }>(list: T[], name: string) =>
      list.find((x) => x.name.toLowerCase() === name.toLowerCase())!.id;
    const taxGroupId = (code: string) => ids.taxGroups.find((t) => t.code === code)!.id;
    const categories = [...ids.categories];

    for (const r of plan.rows) {
      if (!r.item) continue;
      const it: ImportItem = r.item;
      let category = categories.find((c) => c.name.toLowerCase() === it.category.toLowerCase());
      if (!category) {
        // New category: its default station is this row's station; course Main; report group Food.
        const [created] = await tx
          .insert(s.menuCategories)
          .values({
            tenantId: ctx.tenantId,
            outletId: ctx.outletId,
            name: it.category,
            sort: 100 + categories.length,
            defaultStationId: it.station ? byName(ids.stations, it.station) : null,
            defaultCourseId: ids.courses.find((c) => c.name === "Main")?.id ?? null,
            reportGroup: "Food",
          })
          .returning({
            id: s.menuCategories.id,
            name: s.menuCategories.name,
            stationId: s.menuCategories.defaultStationId,
            courseId: s.menuCategories.defaultCourseId,
          });
        category = created!;
        categories.push(category);
        await audit(
          tx,
          ctx,
          actor,
          "menu.category.create",
          { type: "menu_category", id: category.id },
          null,
          { name: it.category },
        );
      }
      const values = {
        categoryId: category.id,
        name: it.name,
        ticketName: it.ticketName,
        description: it.description,
        priceMinor: it.priceMinor,
        stationId: it.station ? byName(ids.stations, it.station) : null,
        courseId: it.course ? byName(ids.courses, it.course) : category.courseId,
        taxGroupId: taxGroupId(it.taxGroup),
        availableDineIn: it.availableIn.includes("dine_in"),
        availableTakeaway: it.availableIn.includes("takeaway"),
        availableDelivery: it.availableIn.includes("delivery"),
        availableQr: it.availableIn.includes("qr"),
        active: it.active,
      };
      const before = ids.items.find((x) => x.code.toLowerCase() === it.code.toLowerCase());
      const [saved] = await tx
        .insert(s.menuItems)
        .values({ tenantId: ctx.tenantId, outletId: ctx.outletId, code: it.code, ...values })
        .onConflictDoUpdate({ target: [s.menuItems.outletId, s.menuItems.code], set: values })
        .returning({ id: s.menuItems.id });
      await tx
        .insert(s.itemAvailability)
        .values({ tenantId: ctx.tenantId, outletId: ctx.outletId, itemId: saved!.id })
        .onConflictDoNothing();
      await tx.delete(s.menuItemAddonGroups).where(eq(s.menuItemAddonGroups.itemId, saved!.id));
      for (const [i, g] of it.addonGroups.entries()) {
        await tx.insert(s.menuItemAddonGroups).values({
          tenantId: ctx.tenantId,
          itemId: saved!.id,
          groupId: byName(ids.addonGroups, g),
          sort: i,
        });
      }
      if (r.status !== "unchanged") {
        await audit(
          tx,
          ctx,
          actor,
          before ? "menu.item.update" : "menu.item.create",
          { type: "menu_item", id: saved!.id },
          before
            ? {
                code: before.code,
                name: before.name,
                priceMinor: before.priceMinor,
                active: before.active,
              }
            : null,
          { code: it.code, ...values },
        );
      }
    }
    if (plan.toDeactivate.length > 0) {
      await tx
        .update(s.menuItems)
        .set({ active: false })
        .where(
          and(eq(s.menuItems.outletId, ctx.outletId), inArray(s.menuItems.code, plan.toDeactivate)),
        );
      await audit(tx, ctx, actor, "menu.item.deactivate_missing", { type: "menu_item" }, null, {
        codes: plan.toDeactivate,
      });
    }
    await audit(tx, ctx, actor, "menu.import", { type: "menu" }, null, { summary: plan.summary });
    return plan;
  });
}

const BADGE: Record<CheckedRow["status"], string> = {
  new: "New",
  update: "Update",
  unchanged: "Unchanged",
  warning: "Warning",
  error: "Error",
};

/** W16-style check table for the terminal. */
export function formatPlan(plan: ImportPlan, filter: "all" | "problems" = "all"): string {
  const lines = [
    `${plan.summary.new} new · ${plan.summary.updates} updates · ${plan.summary.unchanged} unchanged · ${plan.summary.warnings} warnings · ${plan.summary.errors} errors`,
    "",
    [
      "Result".padEnd(10),
      "Row".padEnd(5),
      "Code".padEnd(8),
      "Name".padEnd(28),
      "Price".padStart(10),
      "  Note",
    ].join(""),
  ];
  for (const r of plan.rows) {
    if (filter === "problems" && !["error", "warning"].includes(r.status)) continue;
    const price = r.item ? formatRs(r.item.priceMinor) : (r.raw.Price ?? "") || "—";
    lines.push(
      [
        BADGE[r.status].padEnd(10),
        String(r.row).padEnd(5),
        (r.raw.Code ?? "").slice(0, 7).padEnd(8),
        (r.raw.Name ?? "").slice(0, 27).padEnd(28),
        price.padStart(10),
        r.messages.length ? `  ${r.messages.join("; ")}` : "",
      ].join(""),
    );
  }
  if (plan.toDeactivate.length)
    lines.push("", `Will deactivate (missing from the file): ${plan.toDeactivate.join(", ")}`);
  return lines.join("\n");
}
