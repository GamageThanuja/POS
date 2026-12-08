import { parseDecimal } from "../money/decimal";

/**
 * Menu import check (FR-ADM-06, W16): every row is marked New, Update,
 * Unchanged, Warning or Error with a reason before anything is saved; rows
 * match existing items by code; only valid rows are imported.
 * Template columns: Code, Name, Ticket name, Category, Price, Station, Course,
 * Tax group, Add-on groups, Description, Available in, Active.
 */

export const TEMPLATE_COLUMNS = [
  "Code",
  "Name",
  "Ticket name",
  "Category",
  "Price",
  "Station",
  "Course",
  "Tax group",
  "Add-on groups",
  "Description",
  "Available in",
  "Active",
] as const;
export type TemplateColumn = (typeof TEMPLATE_COLUMNS)[number];
export type ImportRow = Partial<Record<TemplateColumn, string>>;

export interface Lookup {
  /** name/code (case-insensitive) → canonical name */
  categories: readonly { name: string; defaultStation: string | null }[];
  stations: readonly string[];
  courses: readonly string[];
  taxGroups: readonly string[];
  addonGroups: readonly string[];
  existingItems: readonly {
    code: string;
    name: string;
    category: string;
    priceMinor: bigint;
    station: string | null;
    active: boolean;
  }[];
  defaultTaxGroup: string;
}

export interface ImportOptions {
  matchExisting: boolean;
  createCategories: boolean;
  deactivateMissing: boolean;
}

export type Availability = "dine_in" | "takeaway" | "delivery" | "qr";

export interface ImportItem {
  code: string;
  name: string;
  ticketName: string | null;
  category: string;
  newCategory: boolean;
  priceMinor: bigint;
  /** Null → the category's default station. */
  station: string | null;
  course: string | null;
  taxGroup: string;
  addonGroups: string[];
  description: string | null;
  availableIn: Availability[];
  active: boolean;
}

export type RowStatus = "new" | "update" | "unchanged" | "warning" | "error";

export interface CheckedRow {
  /** Spreadsheet row number (header is row 1). */
  row: number;
  status: RowStatus;
  action: "create" | "update" | "none";
  messages: string[];
  item: ImportItem | null;
  raw: ImportRow;
}

export interface ImportPlan {
  rows: CheckedRow[];
  toDeactivate: string[];
  summary: {
    new: number;
    updates: number;
    unchanged: number;
    warnings: number;
    errors: number;
    valid: number;
  };
}

const norm = (s: string) => s.trim().toLowerCase();
const cell = (r: ImportRow, c: TemplateColumn) => (r[c] ?? "").trim();

/** Levenshtein distance (small strings only). */
export function editDistance(a: string, b: string): number {
  const dp = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j]!;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length]!;
}

function closest(value: string, names: readonly string[]): string | null {
  let best: string | null = null;
  let bestD = 3;
  for (const n of names) {
    const d = editDistance(norm(value), norm(n));
    if (d < bestD) {
      best = n;
      bestD = d;
    }
  }
  return best;
}

/**
 * "1,250.00", "1250" → minor units; null when not a valid non-negative amount
 * with ≤ 2 decimals. Commas are accepted only as thousands separators, so a
 * European "12,50" is rejected instead of becoming Rs. 1,250.
 */
export function parsePriceMinor(text: string): bigint | null {
  const t = text.replace(/^rs\.?\s*/i, "").trim();
  if (!/^(\d+|\d{1,3}(,\d{3})+)(\.\d{1,2})?$/.test(t)) return null;
  const r = parseDecimal(t.replace(/,/g, ""));
  return (r.num * 100n) / r.den;
}

export function formatRs(minor: bigint): string {
  const whole = minor / 100n;
  const cents = minor % 100n;
  const w = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return cents === 0n ? w : `${w}.${cents.toString().padStart(2, "0")}`;
}

const AVAILABILITY: Record<string, Availability> = {
  "dine-in": "dine_in",
  "dine in": "dine_in",
  takeaway: "takeaway",
  delivery: "delivery",
  qr: "qr",
};

function find(list: readonly string[], value: string): string | undefined {
  return list.find((n) => norm(n) === norm(value));
}

export function planMenuImport(
  rows: readonly ImportRow[],
  lookup: Lookup,
  options: ImportOptions,
): ImportPlan {
  const seen = new Map<string, number>();
  const existing = new Map(lookup.existingItems.map((i) => [norm(i.code), i]));
  const categoryNames = lookup.categories.map((c) => c.name);

  const checked = rows.map((raw, i): CheckedRow => {
    const row = i + 2;
    const errors: string[] = [];
    const warnings: string[] = [];
    const code = cell(raw, "Code");
    const name = cell(raw, "Name");

    if (!code) errors.push("Code is missing");
    else if (seen.has(norm(code))) errors.push(`Code ${code} used twice in this file`);
    else seen.set(norm(code), row);
    if (!name) errors.push("Name is missing");

    const priceText = cell(raw, "Price");
    const priceMinor = priceText ? parsePriceMinor(priceText) : null;
    if (!priceText) errors.push("Price is missing");
    else if (priceMinor === null) errors.push(`Price "${priceText}" is not a valid amount`);

    let category = "";
    let newCategory = false;
    let categoryDefaultStation: string | null = null;
    const categoryText = cell(raw, "Category");
    if (!categoryText) errors.push("Category is missing");
    else {
      const match = lookup.categories.find((c) => norm(c.name) === norm(categoryText));
      if (match) {
        category = match.name;
        categoryDefaultStation = match.defaultStation;
      } else {
        const guess = closest(categoryText, categoryNames);
        if (guess) errors.push(`Unknown category "${categoryText}" (did you mean ${guess}?)`);
        else if (!options.createCategories) errors.push(`Unknown category "${categoryText}"`);
        else {
          category = categoryText;
          newCategory = true;
          warnings.push(`New category "${categoryText}" will be created`);
        }
      }
    }

    const stationText = cell(raw, "Station");
    let station: string | null = null;
    if (stationText) {
      station = find(lookup.stations, stationText) ?? null;
      if (!station) errors.push(`Unknown station "${stationText}"`);
    } else if (categoryDefaultStation) {
      warnings.push(`No station: will use the category default (${categoryDefaultStation})`);
    } else if (category) {
      errors.push("No station, and the category has no default station");
    }

    const courseText = cell(raw, "Course");
    const course = courseText ? (find(lookup.courses, courseText) ?? null) : null;
    if (courseText && !course) errors.push(`Unknown course "${courseText}"`);

    const taxText = cell(raw, "Tax group");
    const taxGroup = taxText ? find(lookup.taxGroups, taxText) : lookup.defaultTaxGroup;
    if (!taxGroup) errors.push(`Unknown tax group "${taxText}"`);

    const addonGroups: string[] = [];
    for (const a of cell(raw, "Add-on groups")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean)) {
      const g = find(lookup.addonGroups, a);
      if (g) addonGroups.push(g);
      else errors.push(`Unknown add-on group "${a}"`);
    }

    const availableIn: Availability[] = [];
    const availText = cell(raw, "Available in");
    for (const a of (availText || "Dine-in, Takeaway, Delivery, QR")
      .split(",")
      .map((x) => x.trim())
      .filter(Boolean)) {
      const v = AVAILABILITY[norm(a)];
      if (v) availableIn.push(v);
      else errors.push(`Unknown "Available in" value "${a}"`);
    }

    const activeText = norm(cell(raw, "Active"));
    let active = true;
    if (["no", "false", "0", "n"].includes(activeText)) active = false;
    else if (activeText && !["yes", "true", "1", "y"].includes(activeText)) {
      errors.push(`Active must be Yes or No, not "${cell(raw, "Active")}"`);
    }

    const current = code ? existing.get(norm(code)) : undefined;
    if (current && !options.matchExisting)
      errors.push(`Code ${code} already exists (matching is off)`);

    if (errors.length > 0) {
      return { row, status: "error", action: "none", messages: errors, item: null, raw };
    }

    const item: ImportItem = {
      code: current?.code ?? code,
      name,
      ticketName: cell(raw, "Ticket name") || null,
      category,
      newCategory,
      priceMinor: priceMinor!,
      station,
      course,
      taxGroup: taxGroup!,
      addonGroups,
      description: cell(raw, "Description") || null,
      availableIn,
      active,
    };

    if (current) {
      const changes: string[] = [];
      if (current.priceMinor !== item.priceMinor) {
        changes.push(`Price ${formatRs(current.priceMinor)} → ${formatRs(item.priceMinor)}`);
      }
      if (current.name !== item.name) changes.push(`Name "${current.name}" → "${item.name}"`);
      if (current.category !== item.category)
        changes.push(`Category ${current.category} → ${item.category}`);
      if (station && current.station !== station)
        changes.push(`Station ${current.station ?? "default"} → ${station}`);
      if (current.active !== item.active) changes.push(item.active ? "Reactivated" : "Deactivated");
      const status: RowStatus = warnings.length
        ? "warning"
        : changes.length
          ? "update"
          : "unchanged";
      return { row, status, action: "update", messages: [...changes, ...warnings], item, raw };
    }
    return {
      row,
      status: warnings.length ? "warning" : "new",
      action: "create",
      messages: warnings,
      item,
      raw,
    };
  });

  const inFile = new Set(checked.filter((r) => r.item).map((r) => norm(r.item!.code)));
  const toDeactivate = options.deactivateMissing
    ? lookup.existingItems.filter((i) => i.active && !inFile.has(norm(i.code))).map((i) => i.code)
    : [];
  const count = (s: RowStatus) => checked.filter((r) => r.status === s).length;
  return {
    rows: checked,
    toDeactivate,
    summary: {
      new: checked.filter((r) => r.action === "create").length,
      updates: checked.filter((r) => r.action === "update" && r.status !== "unchanged").length,
      unchanged: count("unchanged"),
      warnings: count("warning"),
      errors: count("error"),
      valid: checked.filter((r) => r.action !== "none").length,
    },
  };
}
