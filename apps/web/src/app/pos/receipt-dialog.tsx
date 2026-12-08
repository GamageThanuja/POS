"use client";

import type { ReceiptView } from "@pos/contracts/pos";
import { Button } from "@pos/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@pos/ui/components/dialog";
import { Printer } from "lucide-react";
import { dateTime, rs } from "@/lib/format";

/**
 * The paid bill (P1 layout) on screen, printable with the browser's print
 * dialog at 80 mm. Printing through the print agent comes with M7.
 */
export function ReceiptDialog({
  receipt,
  onClose,
  closeLabel = "New order",
}: {
  receipt: ReceiptView;
  onClose: () => void;
  closeLabel?: string;
}) {
  const t = receipt.totals;
  const paid = receipt.kind === "final";
  const part =
    receipt.splitPart !== null ? `Part ${receipt.splitPart} of ${receipt.splitOf ?? "?"}` : null;
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md" aria-describedby="receipt-change">
        <DialogTitle className="text-2xl font-bold">
          {paid ? `Paid · Bill ${receipt.number}` : `Guest bill${part ? ` · ${part}` : ""}`}
        </DialogTitle>
        <DialogDescription id="receipt-change" className="mt-1 text-lg">
          {!paid ? (
            "Not a receipt. Print it for the guest to check."
          ) : BigInt(receipt.changeMinor) > 0n ? (
            <>
              Change:{" "}
              <strong className="text-2xl text-green-700">Rs. {rs(receipt.changeMinor)}</strong>
            </>
          ) : (
            "No change due."
          )}
        </DialogDescription>

        <div className="print-area mt-4 rounded-lg border bg-white p-4 font-mono text-sm text-black">
          <div className="text-center">
            <p className="text-base font-bold uppercase">{receipt.outlet.name}</p>
            {receipt.outlet.address && <p>{receipt.outlet.address}</p>}
            {receipt.outlet.phone && <p>Tel: {receipt.outlet.phone}</p>}
          </div>
          <hr className="my-2 border-dashed border-black" />
          {paid ? (
            <p>Bill: {receipt.number}</p>
          ) : (
            <p className="text-center font-bold">*** NOT A RECEIPT ***</p>
          )}
          {part && <p>{part}</p>}
          <p>
            Order: {receipt.orderNumber} · {receipt.label}
          </p>
          {receipt.paidAt && <p>Date: {dateTime(receipt.paidAt)}</p>}
          <p>
            {receipt.register ? `${receipt.register} · ` : ""}
            {paid ? "Cashier" : "By"}: {receipt.cashier}
          </p>
          <hr className="my-2 border-dashed border-black" />
          {receipt.lines.map((l, i) => (
            <div key={i} className="mb-1">
              <div className="flex justify-between gap-2">
                <span>
                  {l.quantity} × {l.name}
                </span>
                <span>{rs(l.grossMinor)}</span>
              </div>
              {l.addons.length > 0 && <p className="pl-4 text-xs">+ {l.addons.join(" · + ")}</p>}
            </div>
          ))}
          <hr className="my-2 border-dashed border-black" />
          <Row label="Subtotal" value={t.subtotalMinor} />
          {BigInt(t.discountMinor) > 0n && <Row label="Discount" value={`-${t.discountMinor}`} />}
          {BigInt(t.serviceChargeMinor) > 0n && (
            <Row label="Service charge" value={t.serviceChargeMinor} />
          )}
          {t.taxes.map((x) => (
            <Row
              key={x.id}
              label={x.inclusive ? `${x.name} (incl.)` : x.name}
              value={x.amountMinor}
            />
          ))}
          {BigInt(t.deliveryChargeMinor) > 0n && (
            <Row label="Delivery" value={t.deliveryChargeMinor} />
          )}
          {BigInt(t.roundingMinor) !== 0n && <Row label="Rounding" value={t.roundingMinor} />}
          <div className="mt-1 flex justify-between text-base font-bold">
            <span>TOTAL</span>
            <span>Rs. {rs(t.totalMinor)}</span>
          </div>
          <hr className="my-2 border-dashed border-black" />
          {receipt.payments.map((p, i) => (
            <div key={i}>
              <Row
                label={`${p.method}${p.cardLast4 ? ` ···· ${p.cardLast4}` : ""}${p.reference ? ` · ${p.reference}` : ""}`}
                value={p.tenderedMinor}
              />
              {BigInt(p.changeMinor) > 0n && <Row label="Change" value={p.changeMinor} />}
            </div>
          ))}
          {receipt.outlet.footer && <p className="mt-3 text-center">{receipt.outlet.footer}</p>}
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3">
          <Button
            variant="outline"
            size="touch"
            className="border-2"
            onClick={() => window.print()}
          >
            <Printer aria-hidden="true" /> Print
          </Button>
          <Button size="touch" onClick={onClose}>
            {closeLabel}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-2">
      <span>{label}</span>
      <span>{rs(value)}</span>
    </div>
  );
}
