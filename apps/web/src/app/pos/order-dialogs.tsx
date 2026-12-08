"use client";

import type { ComboGroupInfo, MenuItem, OpenItemInput, PosMenu } from "@pos/contracts/pos";
import { validateCombo } from "@pos/core/order";
import { Button } from "@pos/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@pos/ui/components/dialog";
import { useState, type ReactNode } from "react";
import { parseRupees, rs, toEntry } from "@/lib/format";

/**
 * Order screen pop-ups for slice A of docs/plans/POS2.md: combo choices
 * (FR-ORD-05), open item (FR-ORD-23, W5c), discount (FR-PRM-03, W5b), price
 * change (FR-ORD-02) and the More menu (FR-ORD-22).
 */

const tile = (on: boolean) =>
  `min-h-14 rounded-lg border-2 px-3 py-2 text-left text-base font-semibold ${
    on ? "border-brand bg-brand-soft" : "bg-background"
  }`;

function Shell({
  title,
  help,
  children,
  wide,
  onClose,
}: {
  title: string;
  help: string;
  children: ReactNode;
  wide?: boolean;
  onClose: () => void;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className={wide ? "max-w-3xl" : "max-w-xl"} aria-describedby="dlg-help">
        <DialogTitle className="text-2xl font-bold">{title}</DialogTitle>
        <DialogDescription id="dlg-help" className="text-muted-foreground">
          {help}
        </DialogDescription>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function Footer({
  onClose,
  ok,
  disabled,
  onOk,
  variant,
}: {
  onClose: () => void;
  ok: string;
  disabled?: boolean;
  onOk: () => void;
  variant?: "default" | "destructive";
}) {
  return (
    <div className="mt-4 grid grid-cols-[1fr_2fr] gap-3">
      <Button variant="secondary" size="touch" onClick={onClose}>
        Cancel
      </Button>
      <Button size="touch" variant={variant ?? "default"} disabled={disabled} onClick={onOk}>
        {ok}
      </Button>
    </div>
  );
}

// ── Combo ──────────────────────────────────────────────────────────────────

export function ComboDialog({
  item,
  groups,
  basePriceMinor,
  onAdd,
  onClose,
}: {
  item: MenuItem;
  groups: ComboGroupInfo[];
  basePriceMinor: bigint;
  onAdd: (itemIds: string[], names: string[]) => void;
  onClose: () => void;
}) {
  const [chosen, setChosen] = useState<string[]>([]);
  const rules = groups.map((g) => ({
    ...g,
    choices: g.choices.map((c) => ({ itemId: c.itemId, extraMinor: BigInt(c.extraMinor) })),
  }));
  const check = validateCombo(rules, chosen);
  const extra = check.ok ? check.value.extraMinor : 0n;
  const names = new Map(groups.flatMap((g) => g.choices.map((c) => [c.itemId, c.name] as const)));

  const toggle = (g: ComboGroupInfo, itemId: string) =>
    setChosen((prev) => {
      if (prev.includes(itemId)) return prev.filter((x) => x !== itemId);
      const inGroup = g.choices.map((c) => c.itemId);
      if (g.maxChoices === 1) return [...prev.filter((x) => !inGroup.includes(x)), itemId];
      if (prev.filter((x) => inGroup.includes(x)).length >= g.maxChoices) return prev;
      return [...prev, itemId];
    });

  return (
    <Shell title={item.name} help="Choose one from each part of the combo." wide onClose={onClose}>
      <div className="mt-2 flex flex-col gap-5">
        {groups.map((g) => (
          <fieldset key={g.id}>
            <legend className="text-base font-bold">
              {g.name}{" "}
              <span className="text-muted-foreground text-sm font-normal">
                {g.minChoices > 0 ? "Required" : "Optional"}
                {g.maxChoices > 1 ? ` · up to ${g.maxChoices}` : ""}
              </span>
            </legend>
            <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
              {g.choices.map((c) => (
                <button
                  key={c.itemId}
                  type="button"
                  aria-pressed={chosen.includes(c.itemId)}
                  onClick={() => toggle(g, c.itemId)}
                  className={tile(chosen.includes(c.itemId))}
                >
                  {c.name}
                  {BigInt(c.extraMinor) > 0n && (
                    <span className="text-muted-foreground block text-sm font-normal">
                      + {rs(c.extraMinor)}
                    </span>
                  )}
                </button>
              ))}
            </div>
          </fieldset>
        ))}
      </div>
      <p role="status" className="text-destructive mt-2 min-h-6 font-medium">
        {!check.ok && check.error.code === "TOO_FEW" ? `Choose ${check.error.groupName}` : null}
      </p>
      <Footer
        onClose={onClose}
        ok={`Add · ${rs(basePriceMinor + extra)}`}
        disabled={!check.ok}
        onOk={() => {
          if (!check.ok) return;
          const ids = check.value.components.map((c) => c.itemId);
          onAdd(
            ids,
            ids.map((id) => names.get(id) ?? ""),
          );
        }}
      />
    </Shell>
  );
}

// ── Open item ──────────────────────────────────────────────────────────────

export function OpenItemDialog({
  menu,
  onAdd,
  onClose,
}: {
  menu: PosMenu;
  onAdd: (open: OpenItemInput, qty: number, note: string) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [price, setPrice] = useState("");
  const [qty, setQty] = useState(1);
  const [stationId, setStationId] = useState<string | null>(menu.stations[0]?.id ?? null);
  const [taxGroupId, setTaxGroupId] = useState(menu.taxGroups[0]?.id ?? "");
  const [note, setNote] = useState("");
  const priceMinor = parseRupees(price);
  const ready = name.trim().length > 0 && priceMinor !== null && taxGroupId !== "";

  return (
    <Shell
      title="Open item"
      help="Something not on the menu, such as fish of the day or corkage."
      onClose={onClose}
    >
      <div className="mt-2 grid gap-3">
        <label className="grid gap-1 font-semibold">
          Name
          <input
            className="h-12 rounded-md border-2 px-3 font-normal"
            maxLength={60}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="grid gap-1 font-semibold">
            Price (Rs.)
            <input
              className="h-12 rounded-md border-2 px-3 font-normal"
              inputMode="decimal"
              value={price}
              onChange={(e) => setPrice(e.target.value)}
            />
          </label>
          <div className="grid gap-1">
            <span className="font-semibold">Quantity</span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="touch"
                aria-label="One less"
                onClick={() => setQty((q) => Math.max(1, q - 1))}
              >
                −
              </Button>
              <span className="w-8 text-center text-xl font-bold">{qty}</span>
              <Button
                variant="outline"
                size="touch"
                aria-label="One more"
                onClick={() => setQty((q) => q + 1)}
              >
                +
              </Button>
            </div>
          </div>
        </div>
        <fieldset>
          <legend className="font-semibold">Send to</legend>
          <div className="mt-1 flex flex-wrap gap-2">
            {[
              ...menu.stations.map((st) => ({ id: st.id as string | null, name: st.name })),
              { id: null, name: "No ticket" },
            ].map((st) => (
              <button
                key={st.id ?? "none"}
                type="button"
                aria-pressed={stationId === st.id}
                className={tile(stationId === st.id)}
                onClick={() => setStationId(st.id)}
              >
                {st.name}
              </button>
            ))}
          </div>
        </fieldset>
        <label className="grid gap-1 font-semibold">
          Tax group
          <select
            className="h-12 rounded-md border-2 px-3 font-normal"
            value={taxGroupId}
            onChange={(e) => setTaxGroupId(e.target.value)}
          >
            {menu.taxGroups.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 font-semibold">
          Note for the kitchen
          <input
            className="h-12 rounded-md border-2 px-3 font-normal"
            maxLength={140}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </label>
      </div>
      <Footer
        onClose={onClose}
        ok={ready ? `Add · ${rs(priceMinor! * BigInt(qty))}` : "Add"}
        disabled={!ready}
        onOk={() =>
          ready &&
          onAdd(
            { name: name.trim(), priceMinor: priceMinor!.toString(), stationId, taxGroupId },
            qty,
            note.trim(),
          )
        }
      />
    </Shell>
  );
}

// ── Discount ───────────────────────────────────────────────────────────────

export function DiscountDialog({
  title,
  baseMinor,
  reasons,
  current,
  onApply,
  onRemove,
  onClose,
}: {
  title: string;
  baseMinor: bigint;
  reasons: string[];
  current: { kind: "percent" | "amount"; value: string; reason: string } | null;
  onApply: (d: { kind: "percent" | "amount"; value: string }, reason: string) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const [kind, setKind] = useState<"percent" | "amount">(current?.kind ?? "percent");
  const [value, setValue] = useState(
    current ? (current.kind === "amount" ? toEntry(BigInt(current.value)) : current.value) : "",
  );
  const [reason, setReason] = useState<string | null>(current?.reason ?? null);
  const [note, setNote] = useState("");
  const finalReason = reason === "Other" ? note.trim() : reason;

  const amount = kind === "amount" ? parseRupees(value) : null;
  const pct = kind === "percent" && /^\d{1,3}(\.\d{1,2})?$/.test(value) ? Number(value) : null;
  const valid =
    kind === "amount"
      ? amount !== null && amount > 0n && amount <= baseMinor
      : pct !== null && pct > 0 && pct <= 100;
  const off =
    kind === "amount"
      ? (amount ?? 0n)
      : pct !== null
        ? (baseMinor * BigInt(Math.round(pct * 100)) + 5000n) / 10000n
        : 0n;

  return (
    <Shell
      title={title}
      help={`Applies to Rs. ${rs(baseMinor)}. Above your limit a manager approves it.`}
      onClose={onClose}
    >
      <div className="mt-2 grid grid-cols-2 gap-2">
        {(["percent", "amount"] as const).map((k) => (
          <button
            key={k}
            type="button"
            aria-pressed={kind === k}
            className={tile(kind === k)}
            onClick={() => {
              setKind(k);
              setValue("");
            }}
          >
            {k === "percent" ? "Percent %" : "Amount Rs."}
          </button>
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {kind === "percent" &&
          ["5", "10", "15", "20", "50"].map((p) => (
            <Button key={p} variant="outline" size="touch" onClick={() => setValue(p)}>
              {p}%
            </Button>
          ))}
      </div>
      <label className="mt-2 grid gap-1 font-semibold">
        {kind === "percent" ? "Percent" : "Amount (Rs.)"}
        <input
          className="h-12 rounded-md border-2 px-3 text-xl font-normal"
          inputMode="decimal"
          aria-label="Discount value"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <p className="text-muted-foreground mt-1">{valid ? `− Rs. ${rs(off)}` : " "}</p>
      <fieldset className="mt-2">
        <legend className="font-semibold">Reason</legend>
        <div className="mt-1 grid grid-cols-2 gap-2">
          {reasons.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={reason === r}
              className={tile(reason === r)}
              onClick={() => setReason(r)}
            >
              {r}
            </button>
          ))}
        </div>
        {reason === "Other" && (
          <input
            className="mt-2 h-11 w-full rounded-md border-2 px-3"
            placeholder="Say why"
            aria-label="Other reason"
            maxLength={80}
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        )}
      </fieldset>
      {current && (
        <Button
          variant="ghost"
          size="touch"
          className="text-destructive mt-2 w-full"
          onClick={onRemove}
        >
          Remove the discount
        </Button>
      )}
      <Footer
        onClose={onClose}
        ok="Apply discount"
        disabled={!valid || !finalReason}
        onOk={() =>
          valid &&
          finalReason &&
          onApply(
            kind === "amount" ? { kind, value: amount!.toString() } : { kind, value: String(pct) },
            finalReason,
          )
        }
      />
    </Shell>
  );
}

// ── Price change ───────────────────────────────────────────────────────────

export function PriceDialog({
  name,
  currentMinor,
  reasons,
  onApply,
  onClose,
}: {
  name: string;
  currentMinor: bigint;
  reasons: string[];
  onApply: (unitPriceMinor: bigint, reason: string) => void;
  onClose: () => void;
}) {
  const [value, setValue] = useState(toEntry(currentMinor));
  const [reason, setReason] = useState<string | null>(null);
  const price = parseRupees(value);
  return (
    <Shell
      title={`Price · ${name}`}
      help="The new price for one. A manager may need to approve it."
      onClose={onClose}
    >
      <label className="mt-2 grid gap-1 font-semibold">
        Unit price (Rs.)
        <input
          className="h-12 rounded-md border-2 px-3 text-xl font-normal"
          inputMode="decimal"
          aria-label="Unit price"
          value={value}
          onChange={(e) => setValue(e.target.value)}
        />
      </label>
      <fieldset className="mt-2">
        <legend className="font-semibold">Reason</legend>
        <div className="mt-1 grid grid-cols-2 gap-2">
          {reasons.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={reason === r}
              className={tile(reason === r)}
              onClick={() => setReason(r)}
            >
              {r}
            </button>
          ))}
        </div>
      </fieldset>
      <Footer
        onClose={onClose}
        ok="Change price"
        disabled={price === null || !reason || price === currentMinor}
        onOk={() => price !== null && reason && onApply(price, reason)}
      />
    </Shell>
  );
}

// ── More ───────────────────────────────────────────────────────────────────

export interface MoreAction {
  label: string;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  onClick: () => void;
}

/** FR-ORD-22: the less frequent actions as large buttons. */
export function MoreDialog({ actions, onClose }: { actions: MoreAction[]; onClose: () => void }) {
  return (
    <Shell title="More" help="Less frequent actions for this order." wide onClose={onClose}>
      <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {actions.map((a) => (
          <button
            key={a.label}
            type="button"
            disabled={a.disabled}
            onClick={a.onClick}
            className={`min-h-20 rounded-lg border-2 p-3 text-left text-base font-bold disabled:opacity-40 ${
              a.danger ? "border-destructive text-destructive" : "hover:border-brand bg-background"
            }`}
          >
            {a.label}
            {a.hint && (
              <span className="text-muted-foreground block text-sm font-normal">{a.hint}</span>
            )}
          </button>
        ))}
      </div>
      <Button variant="secondary" size="touch" className="mt-4 w-full" onClick={onClose}>
        Close
      </Button>
    </Shell>
  );
}

// ── Price list ─────────────────────────────────────────────────────────────

export function PriceListDialog({
  lists,
  currentId,
  onPick,
  onClose,
}: {
  lists: { id: string; name: string }[];
  currentId: string | null;
  onPick: (id: string | null) => void;
  onClose: () => void;
}) {
  return (
    <Shell
      title="Price list"
      help="Menu lines are repriced. Prices changed by hand stay."
      onClose={onClose}
    >
      <div className="mt-2 grid gap-2">
        <button type="button" className={tile(currentId === null)} onClick={() => onPick(null)}>
          Automatic (by order type)
        </button>
        {lists.map((l) => (
          <button
            key={l.id}
            type="button"
            className={tile(currentId === l.id)}
            onClick={() => onPick(l.id)}
          >
            {l.name}
          </button>
        ))}
      </div>
      <Button variant="secondary" size="touch" className="mt-4 w-full" onClick={onClose}>
        Cancel
      </Button>
    </Shell>
  );
}
