"use client";

import type {
  OrderType,
  PaidBillSummary,
  PaymentMethodInfo,
  RefundSlipView,
  ReturnableBillView,
} from "@pos/contracts/pos";
import { newId } from "@pos/core/id";
import { milliToQuantity, quantityToMilli } from "@pos/core/order";
import { computeRefund, type RefundableBill } from "@pos/core/refund";
import { Button } from "@pos/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@pos/ui/components/dialog";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Minus, Plus, Printer, Search } from "lucide-react";
import { useMemo, useState } from "react";
import { ApprovalCancelled, type useApproval } from "@/components/approval";
import { api, ApiClientError } from "@/lib/api-client";
import { dateTime, dayTime, rs } from "@/lib/format";
import { TYPE_LABEL } from "./model";

/**
 * Returns of paid bills (docs/plans/RET1.md; URS §11 "Refund (full or chosen
 * lines)"): find the bill, choose what comes back, how the money goes back
 * and why. A manager PIN approves every return, even a manager's own (owner
 * decision 2026-12-09). The amount shown is computed by @pos/core/refund, the
 * same code the server uses; the server recomputes it from the database.
 */
export function ReturnsDialog({
  csrf,
  methods,
  reasons,
  withApproval,
  onDone,
  onClose,
}: {
  csrf: string;
  methods: PaymentMethodInfo[];
  reasons: string[];
  withApproval: ReturnType<typeof useApproval>["withApproval"];
  onDone: (slip: RefundSlipView) => void;
  onClose: () => void;
}) {
  const [billId, setBillId] = useState<string | null>(null);
  const [slip, setSlip] = useState<RefundSlipView | null>(null);

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        className="flex h-[min(48rem,calc(100dvh-2rem))] max-w-4xl flex-col overflow-hidden"
        aria-describedby="returns-help"
      >
        {slip ? (
          <SlipStep slip={slip} onClose={onClose} />
        ) : billId ? (
          <BillStep
            billId={billId}
            csrf={csrf}
            methods={methods}
            reasons={reasons}
            withApproval={withApproval}
            onBack={() => setBillId(null)}
            onDone={(s) => {
              setSlip(s);
              onDone(s);
            }}
            onReprint={setSlip}
          />
        ) : (
          <ListStep onPick={setBillId} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  );
}

type Filter = "all" | OrderType;

function ListStep({ onPick, onClose }: { onPick: (id: string) => void; onClose: () => void }) {
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const q = search.trim();
  const bills = useQuery({
    queryKey: ["paid-bills", q, filter],
    queryFn: () =>
      api<{ bills: PaidBillSummary[] }>(
        `/api/bills?q=${encodeURIComponent(q)}${filter === "all" ? "" : `&type=${filter}`}`,
      ).then((r) => r.bills),
  });
  return (
    <>
      <DialogTitle className="text-2xl font-bold">Return a paid bill</DialogTitle>
      <DialogDescription id="returns-help" className="text-muted-foreground">
        Find the bill by its number, order number, name or table.
      </DialogDescription>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="Order type" className="flex flex-wrap gap-2">
          {(["all", "dine_in", "takeaway", "delivery"] as Filter[]).map((f) => (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={filter === f}
              onClick={() => setFilter(f)}
              className={`min-h-11 rounded-full border-2 px-4 text-sm font-bold ${
                filter === f ? "border-ink bg-ink text-ink-foreground" : "bg-card"
              }`}
            >
              {f === "all" ? "All" : TYPE_LABEL[f]}
            </button>
          ))}
        </div>
        <label className="bg-card ml-auto flex h-11 min-w-48 flex-1 items-center gap-2 rounded-lg border-2 px-3 sm:max-w-72">
          <Search className="text-muted-foreground size-4" aria-hidden="true" />
          <input
            className="h-full flex-1 bg-transparent outline-none"
            placeholder="Bill, order, name or table"
            aria-label="Find a bill"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            autoFocus
          />
        </label>
      </div>
      <ul
        className="mt-3 grid min-h-0 flex-1 auto-rows-min grid-cols-1 gap-2 overflow-y-auto pr-1 sm:grid-cols-2 lg:grid-cols-3"
        aria-label="Paid bills"
      >
        {bills.isPending && (
          <li className="text-muted-foreground col-span-full py-6 text-center">Loading…</li>
        )}
        {bills.isError && (
          <li role="alert" className="text-destructive col-span-full py-6 text-center">
            {bills.error.message}
          </li>
        )}
        {bills.data?.length === 0 && (
          <li className="text-muted-foreground col-span-full py-6 text-center">
            No paid bills match.
          </li>
        )}
        {bills.data?.map((b) => {
          const refunded = BigInt(b.refundedMinor);
          const all = refunded >= BigInt(b.totalMinor);
          // Takeaway without a name is already labelled by its order number.
          const where = b.label.includes(`Order ${b.orderNumber}`)
            ? b.label
            : `${b.label} · Order ${b.orderNumber}`;
          return (
            <li key={b.billId}>
              <button
                type="button"
                onClick={() => onPick(b.billId)}
                aria-label={`${b.number} · ${where} · Rs. ${rs(b.totalMinor)}`}
                className={`bg-card hover:border-brand flex w-full flex-col gap-1 rounded-lg border-2 px-3 py-2 text-left ${all ? "opacity-60" : ""}`}
              >
                <span className="flex items-baseline justify-between gap-2">
                  <span className="truncate text-base font-bold">{b.number}</span>
                  <span className="shrink-0 font-bold tabular-nums">Rs. {rs(b.totalMinor)}</span>
                </span>
                <span className="text-muted-foreground truncate text-sm">{where}</span>
                <span className="flex items-center justify-between gap-2 text-sm">
                  <span className="text-muted-foreground">{dayTime(b.paidAt)}</span>
                  {refunded > 0n && (
                    <span className="bg-muted rounded-full px-2 text-xs font-semibold">
                      {all ? "Returned" : `Returned ${rs(refunded)}`}
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
      <Button variant="secondary" size="touch" className="mt-3 w-full" onClick={onClose}>
        Close
      </Button>
    </>
  );
}

function toRefundable(v: ReturnableBillView): RefundableBill {
  return {
    lines: v.lines.map((l) => ({
      id: l.id,
      parentId: l.parentId,
      qtyMilli: quantityToMilli(l.quantity),
      refundedQtyMilli: quantityToMilli(l.refundedQuantity),
      netMinor: BigInt(l.netMinor),
      serviceChargeMinor: BigInt(l.serviceChargeMinor),
      taxMinor: Object.fromEntries(Object.entries(l.taxMinor).map(([id, x]) => [id, BigInt(x)])),
      reportGroup: l.reportGroup,
    })),
    inclusiveTaxIds: v.inclusiveTaxIds,
    deliveryChargeMinor: BigInt(v.deliveryChargeMinor),
    roundingMinor: BigInt(v.roundingMinor),
  };
}

function BillStep({
  billId,
  csrf,
  methods,
  reasons,
  withApproval,
  onBack,
  onDone,
  onReprint,
}: {
  billId: string;
  csrf: string;
  methods: PaymentMethodInfo[];
  reasons: string[];
  withApproval: ReturnType<typeof useApproval>["withApproval"];
  onBack: () => void;
  onDone: (slip: RefundSlipView) => void;
  onReprint: (slip: RefundSlipView) => void;
}) {
  const qc = useQueryClient();
  const view = useQuery({
    queryKey: ["returnable", billId],
    queryFn: () => api<ReturnableBillView>(`/api/bills/${billId}/returns`),
  });
  const [qty, setQty] = useState<Record<string, bigint>>({});
  const [methodId, setMethodId] = useState<string | null>(null);
  const [last4, setLast4] = useState("");
  const [reference, setReference] = useState("");
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const v = view.data;
  const top = useMemo(() => v?.lines.filter((l) => l.parentId === null) ?? [], [v]);
  const left = (l: ReturnableBillView["lines"][number]) =>
    quantityToMilli(l.quantity) - quantityToMilli(l.refundedQuantity);
  // The refund defaults to how the bill was paid (the largest payment).
  const paidMethod = methods.find((m) => m.id === v?.paidWith[0]?.methodId) ?? methods[0];
  const method = methods.find((m) => m.id === methodId) ?? paidMethod;
  const request = Object.entries(qty)
    .filter(([, n]) => n > 0n)
    .map(([lineId, qtyMilli]) => ({ lineId, qtyMilli }));
  const preview = v && request.length > 0 ? computeRefund(toRefundable(v), request) : null;
  const amount = preview?.ok ? preview.value.amountMinor : 0n;
  const isOther = reason === "Other";
  const finalReason = isOther ? note.trim() : reason;
  const referenceOk =
    method?.referenceMode === "last4"
      ? /^\d{4}$/.test(last4)
      : method?.referenceMode === "reference"
        ? reference.trim().length > 0
        : true;
  const ready =
    !!v && !v.blocked && amount > 0n && !!finalReason && !!method && referenceOk && !busy;

  const step = (id: string, by: bigint, max: bigint) =>
    setQty((s) => {
      const next = (s[id] ?? 0n) + by;
      return { ...s, [id]: next < 0n ? 0n : next > max ? max : next };
    });

  const submit = async () => {
    if (!ready || !v || !method || !finalReason) return;
    setBusy(true);
    setError(null);
    const body = {
      clientId: newId(),
      lines: request.map((r) => ({ billLineId: r.lineId, quantity: milliToQuantity(r.qtyMilli) })),
      methodId: method.id,
      reason: finalReason,
      ...(method.referenceMode === "last4" ? { cardLast4: last4 } : {}),
      ...(method.referenceMode === "reference" ? { reference: reference.trim() } : {}),
    };
    try {
      const slip = await withApproval(
        {
          title: `Return Rs. ${rs(amount)} · Bill ${v.number}`,
          detail: `${v.label} · by ${method.name}`,
          reasons: [finalReason],
          approveLabel: "Approve return",
          subjectType: "bill",
          subjectId: v.billId,
          payload: {
            billId: v.billId,
            clientId: body.clientId,
            lines: body.lines,
            methodId: body.methodId,
            reason: body.reason,
          },
        },
        (token) =>
          api<RefundSlipView>(`/api/bills/${v.billId}/returns`, {
            csrf,
            body,
            headers: token ? { "x-approval-token": token } : {},
          }),
      );
      await qc.invalidateQueries({ queryKey: ["paid-bills"] });
      await qc.invalidateQueries({ queryKey: ["returnable", billId] });
      onDone(slip);
    } catch (e) {
      if (e instanceof ApprovalCancelled) return;
      if (e instanceof ApiClientError && e.status === 409) {
        await view.refetch();
        setQty({});
      }
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="icon" aria-label="Back to the bills" onClick={onBack}>
          <ArrowLeft />
        </Button>
        <DialogTitle className="text-2xl font-bold">
          {v ? `Return · Bill ${v.number}` : "Return"}
        </DialogTitle>
      </div>
      <DialogDescription id="returns-help" className="text-muted-foreground">
        {v
          ? `${v.label} · Order ${v.orderNumber} · paid ${dateTime(v.paidAt)} · Rs. ${rs(v.totalMinor)}`
          : "Loading the bill…"}
      </DialogDescription>
      {view.isError && (
        <p role="alert" className="text-destructive mt-3">
          {view.error.message}
        </p>
      )}
      {v?.blocked && (
        <p role="alert" className="text-destructive mt-3 font-medium">
          {v.blocked}
        </p>
      )}

      {v && (
        <div className="mt-3 grid min-h-0 flex-1 gap-4 overflow-y-auto md:grid-cols-[3fr_2fr]">
          <div>
            <div className="flex items-center justify-between">
              <h3 className="font-bold">What comes back</h3>
              <Button
                variant="outline"
                size="sm"
                className="border-2"
                onClick={() => setQty(Object.fromEntries(top.map((l) => [l.id, left(l)])))}
              >
                Everything
              </Button>
            </div>
            <ul className="mt-2 space-y-2">
              {top.map((l) => {
                const max = left(l);
                const n = qty[l.id] ?? 0n;
                return (
                  <li
                    key={l.id}
                    className={`flex items-center gap-3 rounded-lg border-2 p-3 ${n > 0n ? "border-brand bg-brand-soft" : "bg-card"}`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">{l.name}</p>
                      <p className="text-muted-foreground text-sm">
                        {l.quantity} sold
                        {l.refundedQuantity !== "0" && ` · ${l.refundedQuantity} returned`}
                        {l.addons.length > 0 && ` · + ${l.addons.join(", ")}`}
                      </p>
                    </div>
                    {max === 0n ? (
                      <span className="text-muted-foreground text-sm font-semibold">Returned</span>
                    ) : (
                      <div className="flex items-center gap-2">
                        <Button
                          variant="outline"
                          size="icon"
                          className="border-2"
                          aria-label={`One less ${l.name}`}
                          disabled={n === 0n}
                          onClick={() => step(l.id, -1000n, max)}
                        >
                          <Minus />
                        </Button>
                        <span className="w-10 text-center text-lg font-bold tabular-nums">
                          {milliToQuantity(n)}
                        </span>
                        <Button
                          variant="outline"
                          size="icon"
                          className="border-2"
                          aria-label={`One more ${l.name}`}
                          disabled={n >= max}
                          onClick={() => step(l.id, 1000n, max)}
                        >
                          <Plus />
                        </Button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
            {v.returns.length > 0 && (
              <>
                <h3 className="mt-4 font-bold">Earlier returns</h3>
                <ul className="mt-2 space-y-1">
                  {v.returns.map((r) => (
                    <li
                      key={r.refundId}
                      className="flex items-center justify-between gap-2 text-sm"
                    >
                      <span>
                        {dateTime(r.at)} · {r.method} · {r.reason}
                      </span>
                      <button
                        type="button"
                        className="hover:border-brand rounded-md border-2 px-2 py-1 font-semibold"
                        onClick={() => onReprint(r)}
                      >
                        Rs. {rs(r.amountMinor)} · Slip
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>

          <div>
            <h3 className="font-bold">Money back by</h3>
            <div
              className="mt-2 grid grid-cols-2 gap-2"
              role="radiogroup"
              aria-label="Refund method"
            >
              {methods.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  role="radio"
                  aria-checked={method?.id === m.id}
                  onClick={() => setMethodId(m.id)}
                  className={`h-12 rounded-lg border-2 font-semibold ${
                    method?.id === m.id ? "border-ink bg-ink text-ink-foreground" : "bg-card"
                  }`}
                >
                  {m.name}
                </button>
              ))}
            </div>
            {method?.referenceMode === "last4" && (
              <input
                className="mt-2 h-11 w-full rounded-md border-2 px-3"
                inputMode="numeric"
                maxLength={4}
                placeholder="Card: last 4 digits"
                aria-label="Card last 4 digits"
                value={last4}
                onChange={(e) => setLast4(e.target.value.replace(/\D/g, ""))}
              />
            )}
            {method?.referenceMode === "reference" && (
              <input
                className="mt-2 h-11 w-full rounded-md border-2 px-3"
                maxLength={64}
                placeholder="Reference"
                aria-label="Reference"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            )}

            <fieldset className="mt-4">
              <legend className="font-bold">Reason</legend>
              <div className="mt-1 flex flex-col">
                {reasons.map((r) => (
                  <label key={r} className="flex min-h-10 cursor-pointer items-center gap-3">
                    <input
                      type="radio"
                      name="return-reason"
                      className="size-5"
                      checked={reason === r}
                      onChange={() => setReason(r)}
                    />
                    {r}
                  </label>
                ))}
              </div>
              {isOther && (
                <input
                  className="mt-1 h-11 w-full rounded-md border-2 px-3"
                  placeholder="Say why"
                  aria-label="Other reason"
                  maxLength={80}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              )}
            </fieldset>

            {preview?.ok && (
              <div className="bg-muted mt-4 space-y-1 rounded-lg border-2 p-3 text-sm">
                <Row label="Items" value={preview.value.netMinor} />
                {preview.value.serviceChargeMinor > 0n && (
                  <Row label="Service charge" value={preview.value.serviceChargeMinor} />
                )}
                {preview.value.exclusiveTaxMinor > 0n && (
                  <Row label="Tax" value={preview.value.exclusiveTaxMinor} />
                )}
                {preview.value.deliveryMinor > 0n && (
                  <Row label="Delivery" value={preview.value.deliveryMinor} />
                )}
                {preview.value.roundingMinor !== 0n && (
                  <Row label="Rounding" value={preview.value.roundingMinor} />
                )}
              </div>
            )}
          </div>
        </div>
      )}

      <p role="alert" className="text-destructive mt-2 min-h-6 font-medium">
        {error}
      </p>
      <div className="grid grid-cols-[1fr_2fr] gap-3">
        <Button variant="secondary" size="touch" onClick={onBack}>
          Back
        </Button>
        <Button variant="destructive" size="touch" disabled={!ready} onClick={() => void submit()}>
          {busy ? "Returning…" : amount > 0n ? `Return Rs. ${rs(amount)}` : "Choose items"}
        </Button>
      </div>
    </>
  );
}

/** The refund slip (URS §11: "Refund slip printed"), printable at 80 mm. */
function SlipStep({ slip, onClose }: { slip: RefundSlipView; onClose: () => void }) {
  return (
    <>
      <DialogTitle className="text-2xl font-bold">Returned · Bill {slip.billNumber}</DialogTitle>
      <DialogDescription id="returns-help" className="mt-1 text-lg">
        Give back <strong className="text-brand text-2xl">Rs. {rs(slip.amountMinor)}</strong> by{" "}
        {slip.method}.
      </DialogDescription>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="print-area mx-auto mt-4 max-w-sm rounded-lg border bg-white p-4 font-mono text-sm text-black">
          <div className="text-center">
            <p className="text-base font-bold uppercase">{slip.outlet.name}</p>
            {slip.outlet.address && <p>{slip.outlet.address}</p>}
            {slip.outlet.phone && <p>Tel: {slip.outlet.phone}</p>}
          </div>
          <hr className="my-2 border-dashed border-black" />
          <p className="text-center font-bold">*** REFUND ***</p>
          <p>Bill: {slip.billNumber}</p>
          <p>
            Order: {slip.orderNumber} · {slip.label}
          </p>
          <p>Date: {dateTime(slip.at)}</p>
          <p>Reason: {slip.reason}</p>
          <hr className="my-2 border-dashed border-black" />
          {slip.lines.map((l, i) => (
            <div key={i} className="flex justify-between gap-2">
              <span>
                {l.quantity} × {l.name}
              </span>
              <span>{rs(l.amountMinor)}</span>
            </div>
          ))}
          <hr className="my-2 border-dashed border-black" />
          {BigInt(slip.serviceChargeMinor) > 0n && (
            <Row label="incl. service charge" value={slip.serviceChargeMinor} />
          )}
          {slip.taxes.map((t) => (
            <Row key={t.name} label={`incl. ${t.name}`} value={t.amountMinor} />
          ))}
          {BigInt(slip.deliveryMinor) > 0n && <Row label="Delivery" value={slip.deliveryMinor} />}
          {BigInt(slip.roundingMinor) !== 0n && <Row label="Rounding" value={slip.roundingMinor} />}
          <div className="mt-1 flex justify-between text-base font-bold">
            <span>REFUND</span>
            <span>Rs. {rs(slip.amountMinor)}</span>
          </div>
          <p>
            {slip.method}
            {slip.cardLast4 ? ` ···· ${slip.cardLast4}` : ""}
            {slip.reference ? ` · ${slip.reference}` : ""}
          </p>
          <hr className="my-2 border-dashed border-black" />
          <p>By: {slip.requestedBy}</p>
          {slip.approvedBy && <p>Approved: {slip.approvedBy}</p>}
          <p className="mt-6">Customer signature: ____________</p>
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3">
        <Button variant="outline" size="touch" className="border-2" onClick={() => window.print()}>
          <Printer aria-hidden="true" /> Print
        </Button>
        <Button size="touch" onClick={onClose}>
          Done
        </Button>
      </div>
    </>
  );
}

function Row({ label, value }: { label: string; value: bigint | string }) {
  return (
    <div className="flex justify-between gap-2">
      <span>{label}</span>
      <span className="tabular-nums">{rs(value)}</span>
    </div>
  );
}
