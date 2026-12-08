"use client";

import type {
  OrderView,
  PaymentMethodInfo,
  PosMenu,
  ReceiptView,
  SplitPartView,
} from "@pos/contracts/pos";
import { newId } from "@pos/core/id";
import { settle } from "@pos/core/payment";
import { Button } from "@pos/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@pos/ui/components/dialog";
import { Delete, X } from "lucide-react";
import { useRef, useState } from "react";
import { useSession } from "@/components/session-provider";
import { api, ApiClientError } from "@/lib/api-client";
import { parseRupees, rs, toEntry } from "@/lib/format";

interface Tender {
  key: string;
  method: PaymentMethodInfo;
  amountMinor: bigint;
  cardLast4?: string;
  reference?: string;
}

const field =
  "h-12 w-full rounded-md border-2 bg-background px-3 text-base outline-none focus-visible:border-brand";

/**
 * W11 · Payment (FR-BIL-05..-08). Several methods on one bill; cash shows the
 * change. Payments are recorded, not processed: a card keeps its last 4
 * digits only (CLAUDE.md rule 7). One request settles everything.
 */
export function PaymentDialog({
  order,
  part,
  menu,
  onPaid,
  onClose,
  onStale,
}: {
  order: OrderView;
  /** One part of a split bill (FR-BIL-02, -03); without it the whole order. */
  part?: SplitPartView;
  menu: PosMenu;
  onPaid: (receipt: ReceiptView) => void;
  onClose: () => void;
  onStale: (message: string) => void;
}) {
  const { session } = useSession();
  const due = BigInt(part ? part.totalMinor : order.totals.totalMinor);
  const methods = menu.paymentMethods;
  const [method, setMethod] = useState<PaymentMethodInfo | undefined>(methods[0]);
  const [entry, setEntry] = useState("");
  const [last4, setLast4] = useState("");
  const [reference, setReference] = useState("");
  const [tenders, setTenders] = useState<Tender[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // One bill per payment attempt: a retried tap returns the same bill (rule 8).
  const clientId = useRef(newId());

  const entered = parseRupees(entry || "0") ?? 0n;
  const pending: Tender | null =
    method && entered > 0n
      ? {
          key: "pending",
          method,
          amountMinor: entered,
          ...(method.referenceMode === "last4" ? { cardLast4: last4 } : {}),
          ...(method.referenceMode === "reference" ? { reference: reference.trim() } : {}),
        }
      : null;
  const merged = mergeCash(pending ? [...tenders, pending] : tenders);
  const result = settle(
    due,
    merged.map((t) => ({
      methodCode: t.method.code,
      kind: t.method.kind,
      amountMinor: t.amountMinor,
    })),
  );
  const paidSoFar = merged.reduce((a, t) => a + t.amountMinor, 0n);
  const remaining = result.ok ? result.value.remainingMinor : due - paidSoFar;
  const change = result.ok ? result.value.changeMinor : 0n;
  const pendingProblem = pending ? tenderProblem(pending) : null;
  const ready =
    result.ok && result.value.complete && merged.every((t) => tenderProblem(t) === null) && !busy;

  const press = (k: string) => {
    setError(null);
    if (k === "⌫") return setEntry((e) => e.slice(0, -1));
    if (k === "." && entry.includes(".")) return;
    const next = entry + k;
    if (parseRupees(next === "." ? "0." : next) !== null) setEntry(next === "." ? "0." : next);
  };
  const remainingForEntry = () => {
    const others = tenders.reduce((a, t) => a + t.amountMinor, 0n);
    return due - others > 0n ? due - others : 0n;
  };

  const addPending = () => {
    if (!pending || pendingProblem) return;
    setTenders((ts) => mergeCash([...ts, { ...pending, key: newId() }]));
    setEntry("");
    setLast4("");
    setReference("");
  };

  const complete = async () => {
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const receipt = await api<ReceiptView>(`/api/orders/${order.id}/pay`, {
        csrf: session.csrfToken,
        body: {
          version: order.version,
          clientId: clientId.current,
          ...(part ? { billId: part.billId } : {}),
          tenders: merged.map((t) => ({
            methodId: t.method.id,
            amountMinor: t.amountMinor.toString(),
            ...(t.cardLast4 ? { cardLast4: t.cardLast4 } : {}),
            ...(t.reference ? { reference: t.reference } : {}),
          })),
        },
      });
      onPaid(receipt);
    } catch (e) {
      if (e instanceof ApiClientError && e.status === 409) {
        onStale(e.message);
        return;
      }
      setError(e instanceof Error ? e.message : "Payment failed");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-w-5xl p-0" aria-describedby="pay-help">
        <div className="border-brand bg-ink text-ink-foreground flex items-center justify-between gap-3 rounded-t-xl border-b-4 px-6 py-4">
          <DialogTitle className="text-xl font-bold">
            Payment ·{" "}
            {order.table
              ? `Table ${order.table.name}`
              : (order.customerName ?? (order.type === "delivery" ? "Delivery" : "Takeaway"))}{" "}
            · Order {order.number}
            {part ? ` · Part ${part.part}` : ""}
          </DialogTitle>
          <DialogDescription id="pay-help" className="sr-only">
            Choose a method, enter the amount, then complete the payment.
          </DialogDescription>
          <Button variant="secondary" size="touch" onClick={onClose} disabled={busy}>
            Back to order
          </Button>
        </div>

        <div className="grid gap-6 p-6 md:grid-cols-[14rem_1fr]">
          <div className="flex flex-col gap-2" role="radiogroup" aria-label="Payment method">
            <p className="text-muted-foreground text-sm font-bold uppercase">Payment method</p>
            {methods.map((m) => (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={method?.id === m.id}
                onClick={() => {
                  setMethod(m);
                  setError(null);
                }}
                className={`h-14 rounded-lg border-2 px-4 text-left text-lg font-bold ${
                  method?.id === m.id ? "bg-primary text-primary-foreground" : "bg-background"
                }`}
              >
                {m.name}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-4">
            <div id="pay-summary" className="flex flex-wrap items-end justify-between gap-4">
              <div>
                <p className="text-muted-foreground">Total due</p>
                <p className="text-4xl font-bold">Rs. {rs(due)}</p>
              </div>
              <div className="text-right">
                <p className="text-muted-foreground">Remaining</p>
                <p className="text-3xl font-bold" data-testid="remaining">
                  {rs(remaining > 0n ? remaining : 0n)}
                </p>
              </div>
              <div className="text-right">
                <p className="text-muted-foreground">Change</p>
                <p className="text-brand text-3xl font-bold" data-testid="change">
                  {rs(change)}
                </p>
              </div>
            </div>

            {tenders.length > 0 && (
              <table className="w-full text-left">
                <thead className="text-muted-foreground text-sm">
                  <tr>
                    <th className="py-1">Method</th>
                    <th>Reference</th>
                    <th className="text-right">Amount</th>
                    <th className="w-12" />
                  </tr>
                </thead>
                <tbody>
                  {tenders.map((t) => (
                    <tr key={t.key} className="border-t">
                      <td className="py-2 font-semibold">{t.method.name}</td>
                      <td>{t.cardLast4 ? `···· ${t.cardLast4}` : (t.reference ?? "—")}</td>
                      <td className="text-right font-semibold">{rs(t.amountMinor)}</td>
                      <td className="text-right">
                        <button
                          type="button"
                          aria-label={`Remove ${t.method.name} payment`}
                          className="hover:bg-accent inline-flex size-11 items-center justify-center rounded-md"
                          onClick={() => setTenders((ts) => ts.filter((x) => x.key !== t.key))}
                        >
                          <X />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 font-semibold">
                {method?.name ?? "Amount"} amount
                <input
                  className={`${field} text-2xl font-bold`}
                  inputMode="decimal"
                  aria-label="Amount"
                  value={entry}
                  onChange={(e) => {
                    if (e.target.value === "" || parseRupees(e.target.value) !== null)
                      setEntry(e.target.value);
                  }}
                  placeholder="0.00"
                />
              </label>
              {method?.referenceMode === "last4" && (
                <label className="grid gap-1 font-semibold">
                  Card · last 4 digits
                  <input
                    className={field}
                    inputMode="numeric"
                    maxLength={4}
                    autoComplete="off"
                    value={last4}
                    onChange={(e) => setLast4(e.target.value.replace(/\D/g, "").slice(0, 4))}
                  />
                </label>
              )}
              {method?.referenceMode === "reference" && (
                <label className="grid gap-1 font-semibold">
                  Reference
                  <input
                    className={field}
                    maxLength={64}
                    autoComplete="off"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                  />
                </label>
              )}
            </div>

            <div className="grid grid-cols-4 gap-2">
              {["1", "2", "3"].map((k) => (
                <Key key={k} onClick={() => press(k)}>
                  {k}
                </Key>
              ))}
              <Key onClick={() => setEntry(toEntry(remainingForEntry()))}>Exact</Key>
              {["4", "5", "6"].map((k) => (
                <Key key={k} onClick={() => press(k)}>
                  {k}
                </Key>
              ))}
              <Key
                onClick={() =>
                  setEntry(toEntry(entered + BigInt(menu.quickCash.notesMinor[0] ?? "100000")))
                }
              >
                +{rs(menu.quickCash.notesMinor[0] ?? "100000").replace(/\.00$/, "")}
              </Key>
              {["7", "8", "9"].map((k) => (
                <Key key={k} onClick={() => press(k)}>
                  {k}
                </Key>
              ))}
              <Key
                onClick={() =>
                  setEntry(toEntry(entered + BigInt(menu.quickCash.notesMinor[1] ?? "200000")))
                }
              >
                +{rs(menu.quickCash.notesMinor[1] ?? "200000").replace(/\.00$/, "")}
              </Key>
              <Key onClick={() => press(".")}>.</Key>
              <Key onClick={() => press("0")}>0</Key>
              <Key onClick={() => press("⌫")} label="Delete">
                <Delete />
              </Key>
              <Key
                onClick={() =>
                  setEntry(toEntry(entered + BigInt(menu.quickCash.notesMinor[2] ?? "500000")))
                }
              >
                +{rs(menu.quickCash.notesMinor[2] ?? "500000").replace(/\.00$/, "")}
              </Key>
            </div>

            <p role="alert" className="text-destructive min-h-6 font-medium">
              {error ??
                pendingProblem ??
                (!result.ok
                  ? result.error.code === "NON_CASH_EXCEEDS_DUE"
                    ? "Card and other non-cash payments can't be more than the total."
                    : null
                  : null)}
            </p>

            <div className="grid grid-cols-2 gap-3">
              <Button
                variant="outline"
                size="touch"
                className="h-14 border-2 text-lg"
                disabled={
                  !pending || pendingProblem !== null || (result.ok && result.value.complete)
                }
                onClick={addPending}
              >
                Add another payment
              </Button>
              <Button
                size="touch"
                className="h-14 text-lg"
                disabled={!ready}
                onClick={() => void complete()}
              >
                {busy ? "Saving…" : "Complete payment"}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Key({
  children,
  onClick,
  label,
}: {
  children: React.ReactNode;
  onClick: () => void;
  label?: string;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="bg-background active:bg-brand-soft h-14 rounded-lg border-2 text-xl font-semibold"
    >
      {children}
    </button>
  );
}

/** Cash is one line: the total handed over (the server refuses two). */
function mergeCash(ts: Tender[]): Tender[] {
  const cash = ts.filter((t) => t.method.kind === "cash");
  if (cash.length < 2) return ts;
  const total = cash.reduce((a, t) => a + t.amountMinor, 0n);
  return [...ts.filter((t) => t.method.kind !== "cash"), { ...cash[0]!, amountMinor: total }];
}

function tenderProblem(t: Tender): string | null {
  if (t.method.referenceMode === "last4" && !/^\d{4}$/.test(t.cardLast4 ?? ""))
    return "Enter the card's last 4 digits.";
  if (t.method.referenceMode === "reference" && !t.reference) return "Enter the reference.";
  return null;
}
