import { QrCode } from "lucide-react";

/** /g without a table: guests always arrive through a table's QR code. */
export default function Home() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 p-8 text-center">
      <QrCode className="text-primary size-12" aria-hidden />
      <h1 className="text-xl font-semibold">Scan the QR code on your table</h1>
      <p className="text-muted-foreground max-w-xs text-sm">
        It opens the menu for your table, where you can order and call a waiter.
      </p>
    </main>
  );
}
