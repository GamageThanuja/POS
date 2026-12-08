"use client";

import { Button } from "@pos/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@pos/ui/components/dialog";
import { useState } from "react";

/** Quick kitchen notes, tapped on and off (owner request 2026-12-08). */
export const NOTE_PRESETS = [
  "Spicy",
  "Extra spicy",
  "Mild",
  "Not spicy",
  "Hot",
  "Cold",
  "No ice",
  "Less sugar",
  "No sugar",
  "No onion",
  "No garlic",
  "Extra sauce",
  "Well done",
  "Pack separately",
] as const;

const SEP = ", ";
/** The note sent to the kitchen (and its 140-character limit, contracts lineInputSchema). */
const MAX = 140;

/** Splits a saved note back into the presets it contains and the free text. */
function parse(note: string): { picked: string[]; text: string } {
  const parts = note
    .split(SEP)
    .map((p) => p.trim())
    .filter(Boolean);
  const picked = parts.filter((p) => (NOTE_PRESETS as readonly string[]).includes(p));
  const text = parts.filter((p) => !picked.includes(p)).join(SEP);
  return { picked, text };
}

export function NoteDialog({
  itemName,
  note,
  onSave,
  onClose,
}: {
  itemName: string;
  note: string;
  onSave: (note: string) => void;
  onClose: () => void;
}) {
  const initial = parse(note);
  const [picked, setPicked] = useState<string[]>(initial.picked);
  const [text, setText] = useState(initial.text);
  // Presets keep the order of the list, then the free text.
  const result = [...NOTE_PRESETS.filter((p) => picked.includes(p)), text.trim()]
    .filter(Boolean)
    .join(SEP);
  const tooLong = result.length > MAX;

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-2xl" aria-describedby="note-help">
        <DialogTitle className="text-2xl font-bold">Note · {itemName}</DialogTitle>
        <DialogDescription id="note-help" className="text-muted-foreground">
          Tap what the guest wants. The kitchen sees it on the ticket.
        </DialogDescription>
        <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Quick notes">
          {NOTE_PRESETS.map((p) => {
            const on = picked.includes(p);
            return (
              <button
                key={p}
                type="button"
                aria-pressed={on}
                onClick={() => setPicked((c) => (on ? c.filter((x) => x !== p) : [...c, p]))}
                className={`min-h-12 rounded-full border-2 px-4 text-base font-semibold ${
                  on ? "border-brand bg-brand text-primary-foreground" : "bg-card"
                }`}
              >
                {p}
              </button>
            );
          })}
        </div>
        <label className="mt-4 grid gap-1 font-semibold">
          Other note
          <input
            className="bg-card focus-visible:border-brand h-12 rounded-md border-2 px-3 text-base font-normal outline-none"
            placeholder="e.g. no coriander, birthday plate"
            maxLength={MAX}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </label>
        <p
          className={`mt-2 min-h-6 text-sm ${tooLong ? "text-destructive" : "text-muted-foreground"}`}
        >
          {tooLong ? `Too long: ${result.length} of ${MAX} characters.` : result || "No note."}
        </p>
        <div className="mt-2 grid grid-cols-[1fr_1fr_2fr] gap-3">
          <Button variant="secondary" size="touch" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="outline"
            size="touch"
            className="border-2"
            onClick={() => {
              setPicked([]);
              setText("");
            }}
          >
            Clear
          </Button>
          <Button size="touch" disabled={tooLong} onClick={() => onSave(result)}>
            Save note
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
