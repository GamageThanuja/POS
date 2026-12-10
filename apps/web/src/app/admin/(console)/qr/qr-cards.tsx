"use client";

import type { AdminQrPage, AdminQrTable } from "@pos/contracts/qr";
import { Button } from "@pos/ui/components/button";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Printer, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import { useAdminCsrf } from "../admin-shell";

/**
 * Back office · Floor plan & QR (docs/plans/P2-QR.md §4; FR-QR-01): one fixed,
 * signed QR per table. Print one card or all of them (A6, the browser's print
 * until P2-3 brings Gotenberg PDFs); rotate a table's QR when a card is lost or
 * copied; turn QR ordering on for the outlet and per table.
 */
export function QrCards() {
  const csrf = useAdminCsrf();
  const qc = useQueryClient();
  const page = useQuery({
    queryKey: ["admin", "qr"],
    queryFn: () => api<AdminQrPage>("/api/admin/qr"),
  });
  const [error, setError] = useState<string | null>(null);
  const [printing, setPrinting] = useState<"all" | string | null>(null);
  const [rotating, setRotating] = useState<AdminQrTable | null>(null);

  const change = useMutation({
    mutationFn: ({ path, body }: { path: string; body: unknown }) => api(path, { body, csrf }),
    onSuccess: () => {
      setError(null);
      void qc.invalidateQueries({ queryKey: ["admin", "qr"] });
    },
    onError: (e) => setError(e.message),
  });

  // Print after the chosen cards are on the page, then put the page back.
  useEffect(() => {
    if (!printing) return;
    const done = () => setPrinting(null);
    window.addEventListener("afterprint", done, { once: true });
    window.print();
    return () => window.removeEventListener("afterprint", done);
  }, [printing]);

  if (page.isPending) return <p className="text-muted-foreground">Loading tables…</p>;
  if (!page.data)
    return <p className="text-destructive">{page.error?.message ?? "Couldn't load the tables."}</p>;
  const p = page.data;
  const settings = (next: Partial<Pick<AdminQrPage, "qrOrdering" | "approveEveryRound">>) =>
    change.mutate({
      path: "/api/admin/qr",
      body: { qrOrdering: p.qrOrdering, approveEveryRound: p.approveEveryRound, ...next },
    });

  return (
    <div className="qr-cards space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 print:hidden">
        <div>
          <h1 className="text-2xl font-semibold">Floor plan &amp; QR</h1>
          <p className="text-muted-foreground text-sm">
            One QR card per table. Guests scan it to see the menu and order while the table is open.
          </p>
        </div>
        <Button onClick={() => setPrinting("all")} disabled={p.tables.length === 0}>
          <Printer aria-hidden /> Print all cards
        </Button>
      </div>

      <section
        aria-label="QR ordering settings"
        className="bg-card grid gap-3 rounded-xl border p-4 sm:grid-cols-2 print:hidden"
      >
        <Toggle
          label="QR ordering"
          hint="Guests can order from the table's QR while staff have the table open."
          checked={p.qrOrdering}
          disabled={change.isPending}
          onChange={(v) => settings({ qrOrdering: v })}
        />
        <Toggle
          label="Waiter approves every QR order"
          hint="Off: only the first order of a seating waits for a waiter."
          checked={p.approveEveryRound}
          disabled={change.isPending}
          onChange={(v) => settings({ approveEveryRound: v })}
        />
      </section>

      {error && (
        <p role="alert" className="text-destructive text-sm print:hidden">
          {error}
        </p>
      )}

      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 print:block">
        {p.tables.map((t) => (
          <li
            key={t.id}
            className={`qr-card bg-card flex flex-col items-center gap-2 rounded-xl border p-4 text-center ${
              printing && printing !== "all" && printing !== t.id ? "print:hidden" : ""
            } ${t.qrEnabled ? "" : "opacity-60 print:opacity-100"}`}
          >
            <p className="text-muted-foreground text-xs tracking-wide uppercase">{p.outletName}</p>
            <h2 className="text-2xl font-semibold">Table {t.name}</h2>
            <div
              className="w-44 print:w-[70mm]"
              role="img"
              aria-label={`QR code for table ${t.name}`}
              // Generated on the server from the table's own address (qrcode).
              dangerouslySetInnerHTML={{ __html: t.svg }}
            />
            <p className="text-sm font-medium">Scan to see the menu and order</p>
            <p className="text-muted-foreground text-xs print:hidden">{t.area}</p>
            <a
              href={t.url}
              target="_blank"
              rel="noreferrer"
              className="text-primary max-w-full truncate text-xs underline print:hidden"
            >
              {t.url}
            </a>
            <div className="mt-1 flex flex-wrap items-center justify-center gap-2 print:hidden">
              <label className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={t.qrEnabled}
                  disabled={change.isPending}
                  onChange={(e) =>
                    change.mutate({
                      path: `/api/admin/qr/tables/${t.id}`,
                      body: { qrEnabled: e.target.checked },
                    })
                  }
                />
                QR on
              </label>
              <Button size="sm" variant="outline" onClick={() => setPrinting(t.id)}>
                <Printer aria-hidden /> Print
              </Button>
              <Button size="sm" variant="outline" onClick={() => setRotating(t)}>
                <RefreshCw aria-hidden /> New QR
              </Button>
            </div>
          </li>
        ))}
      </ul>

      {rotating && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 print:hidden"
          onClick={() => setRotating(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`New QR for table ${rotating.name}`}
            className="bg-card w-full max-w-sm space-y-3 rounded-xl p-5"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 className="text-lg font-semibold">New QR for table {rotating.name}?</h2>
            <p className="text-muted-foreground text-sm">
              The printed card stops working at once. Print and place the new card.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setRotating(null)}>
                Cancel
              </Button>
              <Button
                onClick={() => {
                  change.mutate({ path: `/api/admin/qr/tables/${rotating.id}/rotate`, body: {} });
                  setRotating(null);
                }}
              >
                Make a new QR
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Toggle({
  label,
  hint,
  checked,
  disabled,
  onChange,
}: {
  label: string;
  hint: string;
  checked: boolean;
  disabled: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-3">
      <input
        type="checkbox"
        role="switch"
        className="mt-1 size-4"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        <span className="block font-medium">{label}</span>
        <span className="text-muted-foreground block text-sm">{hint}</span>
      </span>
    </label>
  );
}
