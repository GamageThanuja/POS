"use client";

import type { PosQrList, PosQrOrder } from "@pos/contracts/qr";
import { Button } from "@pos/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@pos/ui/components/dialog";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Check, QrCode, Receipt, ShoppingBag, X } from "lucide-react";
import { useState } from "react";
import { sessionEnding } from "@/components/session-provider";
import { api } from "@/lib/api-client";
import { hhmm, rs } from "@/lib/format";
import { useRepeatingAlert } from "./toasts";

/**
 * QR orders and table calls (docs/plans/P2-QR.md §5; FR-QR-04, -07; D2). The
 * header button counts what waits; the dialog approves or turns down guests'
 * orders and clears Call waiter / Ask for the bill. Loading the list also sends
 * queued QR rounds, so the kitchen screen keeps it loaded (useQrRelay).
 */
export const QR_KEY = ["qr"] as const;

const EMPTY: PosQrList = { enabled: false, orders: [], calls: [] };

export function useQrList(enabled = true) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: QR_KEY,
    // A poll that fires while the device locks must not reach the server.
    queryFn: () =>
      sessionEnding()
        ? Promise.resolve(qc.getQueryData<PosQrList>(QR_KEY) ?? EMPTY)
        : api<PosQrList>("/api/pos/qr"),
    enabled,
    refetchInterval: 10_000,
  });
}

/** Kitchen screens: keep the QR list loaded so queued rounds reach the kitchen. */
export function useQrRelay() {
  useQrList();
}

const REASONS = [
  "Nobody at this table",
  "Item not available",
  "Kitchen is closing",
  "Please order with your waiter",
];

/** Approve, turn down and accept calls; every screen refreshes what it touches. */
function useQrAction(csrf: string, onError: (message: string | null) => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown }) =>
      api(path, { body: body ?? {}, csrf }),
    onSuccess: () => {
      onError(null);
      void qc.invalidateQueries({ queryKey: QR_KEY });
      void qc.invalidateQueries({ queryKey: ["orders"] });
      void qc.invalidateQueries({ queryKey: ["order"] });
      void qc.invalidateQueries({ queryKey: ["tables"] });
    },
    onError: (e) => onError(e.message),
  });
}

const callText = (kind: "waiter" | "bill") =>
  kind === "bill" ? "asks for the bill" : "calls a waiter";

/** Alerts come back every 20 s for 10 s until someone accepts them (owner 2026-12-11). */
const ALERT_EVERY_MS = 20_000;
const ALERT_SHOW_MS = 10_000;

/**
 * Guests' calls and new QR orders as alerts over the POS (owner 2026-12-11):
 * shown at once, then every 20 seconds until accepted. A call is accepted here;
 * an order opens the QR dialog to check the table and approve it.
 */
export function QrAlerts({
  csrf,
  canApprove,
  onReview,
}: {
  csrf: string;
  canApprove: boolean;
  onReview: () => void;
}) {
  const list = useQrList();
  const [error, setError] = useState<string | null>(null);
  const act = useQrAction(csrf, setError);
  const calls = list.data?.calls ?? [];
  const orders = canApprove ? (list.data?.orders ?? []) : [];
  const key = [...calls.map((c) => c.id), ...orders.map((o) => o.id)].join(",");
  const shown = useRepeatingAlert(key, ALERT_EVERY_MS, ALERT_SHOW_MS);
  if (!shown || key === "") return null;
  const tables = [...new Set(orders.map((o) => o.tableName))];
  return (
    <>
      {calls.slice(0, 3).map((c) => (
        <div
          key={c.id}
          role="alert"
          data-testid="call-alert"
          className={`toast-in flex min-h-20 w-full items-center gap-3 rounded-xl px-4 py-3 text-white shadow-lg ring-4 ${
            c.kind === "bill" ? "bg-violet-600 ring-violet-300" : "bg-amber-600 ring-amber-300"
          }`}
        >
          {c.kind === "bill" ? (
            <Receipt className="size-7 shrink-0 animate-bounce" aria-hidden="true" />
          ) : (
            <BellRing className="size-7 shrink-0 animate-bounce" aria-hidden="true" />
          )}
          <span className="min-w-0 flex-1">
            <span className="block text-lg leading-snug font-bold">
              Table {c.tableName} {callText(c.kind)}
            </span>
            <span className="block truncate text-sm opacity-90">
              {error ?? `Since ${hhmm(c.createdAt)}`}
            </span>
          </span>
          <Button
            variant="secondary"
            disabled={act.isPending}
            onClick={() => act.mutate({ path: `/api/pos/qr/calls/${c.id}/done` })}
          >
            <Check aria-hidden="true" /> Accept
          </Button>
        </div>
      ))}
      {orders.length > 0 && (
        <button
          type="button"
          role="alert"
          data-testid="qr-order-alert"
          onClick={onReview}
          className="toast-in bg-primary text-primary-foreground ring-brand-soft flex min-h-20 w-full items-center gap-3 rounded-xl px-4 py-3 text-left shadow-lg ring-4"
        >
          <ShoppingBag className="size-7 shrink-0 animate-bounce" aria-hidden="true" />
          <span className="min-w-0 flex-1">
            <span className="block text-lg leading-snug font-bold">
              {orders.length === 1
                ? `New QR order · Table ${orders[0]!.tableName}`
                : `${orders.length} QR orders waiting`}
            </span>
            <span className="block truncate text-sm opacity-90">
              {orders.length === 1
                ? "Check the table, then accept it"
                : `Tables ${tables.join(", ")} · tap to check them`}
            </span>
          </span>
        </button>
      )}
    </>
  );
}

export function QrInbox({
  csrf,
  canApprove,
  open,
  onOpenChange: setOpen,
}: {
  csrf: string;
  canApprove: boolean;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const list = useQrList();
  const [rejecting, setRejecting] = useState<PosQrOrder | null>(null);
  const [error, setError] = useState<string | null>(null);
  const act = useQrAction(csrf, (m) => {
    setError(m);
    if (m === null) setRejecting(null);
  });

  const data = list.data;
  if (!data || (!data.enabled && data.orders.length === 0 && data.calls.length === 0)) return null;
  const waiting = data.orders.length + data.calls.length;

  return (
    <>
      <Button
        size="touch"
        variant={waiting > 0 ? "default" : "secondary"}
        onClick={() => setOpen(true)}
        className={waiting > 0 ? "ring-2 ring-amber-300" : ""}
        data-testid="qr-inbox"
      >
        <QrCode aria-hidden="true" /> QR ({waiting})
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="flex max-h-[90vh] max-w-2xl flex-col" aria-describedby="qr-help">
          <DialogTitle className="text-2xl font-bold">QR orders</DialogTitle>
          <DialogDescription id="qr-help" className="text-muted-foreground">
            Guests&apos; orders from the table QR and their calls. Check someone is at the table,
            then accept the order: it goes to the kitchen and opens the table if it was free.
          </DialogDescription>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
            {data.calls.map((c) => (
              <div key={c.id} className="flex items-center gap-3 rounded-lg border p-3">
                {c.kind === "bill" ? (
                  <Receipt className="text-primary size-5" aria-hidden="true" />
                ) : (
                  <BellRing className="text-primary size-5" aria-hidden="true" />
                )}
                <span className="flex-1 font-medium">
                  Table {c.tableName} {callText(c.kind)}
                  <span className="text-muted-foreground ml-2 text-sm">{hhmm(c.createdAt)}</span>
                </span>
                <Button
                  variant="secondary"
                  disabled={act.isPending}
                  onClick={() => act.mutate({ path: `/api/pos/qr/calls/${c.id}/done` })}
                >
                  <Check aria-hidden="true" /> Accept
                </Button>
              </div>
            ))}
            {data.orders.map((o) => (
              <article
                key={o.id}
                aria-label={`QR order for table ${o.tableName}`}
                className="rounded-lg border p-3"
              >
                <header className="mb-2 flex items-baseline justify-between">
                  <h3 className="text-lg font-semibold">
                    Table {o.tableName}
                    {!o.orderId && (
                      <span className="bg-accent text-accent-foreground ml-2 rounded px-1.5 py-0.5 text-xs font-medium">
                        table not open yet
                      </span>
                    )}
                  </h3>
                  <span className="text-muted-foreground text-sm">
                    {hhmm(o.createdAt)} · about {rs(o.previewMinor)}
                  </span>
                </header>
                <ul className="mb-2 space-y-1">
                  {o.lines.map((l, i) => (
                    <li key={i}>
                      <span className="font-medium tabular-nums">{l.quantity}×</span> {l.name}
                      {l.addons.length > 0 && (
                        <span className="text-muted-foreground"> · {l.addons.join(", ")}</span>
                      )}
                      {l.note && <span className="text-muted-foreground italic"> · {l.note}</span>}
                    </li>
                  ))}
                </ul>
                {o.note && <p className="text-muted-foreground mb-2 text-sm italic">“{o.note}”</p>}
                {canApprove && (
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="outline"
                      disabled={act.isPending}
                      onClick={() => setRejecting(o)}
                    >
                      <X aria-hidden="true" /> Turn down
                    </Button>
                    <Button
                      disabled={act.isPending}
                      onClick={() => act.mutate({ path: `/api/pos/qr/${o.id}/approve` })}
                    >
                      <Check aria-hidden="true" /> Accept and send
                    </Button>
                  </div>
                )}
                {rejecting?.id === o.id && (
                  <div
                    className="mt-3 flex flex-wrap gap-2 border-t pt-3"
                    role="group"
                    aria-label="Reason"
                  >
                    {REASONS.map((reason) => (
                      <Button
                        key={reason}
                        variant="secondary"
                        disabled={act.isPending}
                        onClick={() =>
                          act.mutate({ path: `/api/pos/qr/${o.id}/reject`, body: { reason } })
                        }
                      >
                        {reason}
                      </Button>
                    ))}
                  </div>
                )}
              </article>
            ))}
            {waiting === 0 && (
              <p className="text-muted-foreground py-8 text-center">Nothing waiting.</p>
            )}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
