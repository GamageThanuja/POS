"use client";

import { Button } from "@pos/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@pos/ui/components/dialog";
import { useState } from "react";

/**
 * Void a sent line or the whole order (FR-VOID-01, -02): a reason from the
 * list and "was it already made?". A manager PIN approves it next (W6), even a
 * manager's own (owner decision 2026-12-09).
 */
export function VoidDialog({
  title,
  reasons,
  onConfirm,
  onClose,
}: {
  title: string;
  reasons: string[];
  onConfirm: (reason: string, made: boolean) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [made, setMade] = useState<boolean | null>(null);
  const isOther = reason === "Other";
  const finalReason = isOther ? note.trim() : reason;
  const ready = !!finalReason && made !== null;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent aria-describedby="void-help">
        <DialogTitle className="text-2xl font-bold">{title}</DialogTitle>
        <DialogDescription id="void-help" className="text-muted-foreground">
          The kitchen gets a CANCEL ticket. Voids are kept on the report with your name.
        </DialogDescription>
        <fieldset className="mt-4">
          <legend className="font-bold">Reason</legend>
          <div className="mt-2 flex flex-col gap-1">
            {reasons.map((r) => (
              <label key={r} className="flex min-h-11 cursor-pointer items-center gap-3 text-base">
                <input
                  type="radio"
                  name="void-reason"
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
              className="mt-2 h-11 w-full rounded-md border-2 px-3"
              placeholder="Say why"
              aria-label="Other reason"
              maxLength={80}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </fieldset>
        <fieldset className="mt-4">
          <legend className="font-bold">Was it already made?</legend>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {[
              { v: true, label: "Yes, made" },
              { v: false, label: "No, not made" },
            ].map((o) => (
              <button
                key={o.label}
                type="button"
                aria-pressed={made === o.v}
                onClick={() => setMade(o.v)}
                className={`h-12 rounded-lg border-2 font-semibold ${
                  made === o.v ? "bg-primary text-primary-foreground" : "bg-background"
                }`}
              >
                {o.label}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="mt-6 grid grid-cols-[1fr_2fr] gap-3">
          <Button variant="secondary" size="touch" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            size="touch"
            disabled={!ready}
            onClick={() => ready && onConfirm(finalReason, made)}
          >
            Void
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
