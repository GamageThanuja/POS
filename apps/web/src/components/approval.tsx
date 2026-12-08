"use client";

import type { ApprovalContext, ApprovalGrant } from "@pos/contracts/auth";
import { Button } from "@pos/ui/components/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@pos/ui/components/dialog";
import { PinPad } from "@pos/ui/components/pin-pad";
import { useCallback, useRef, useState, type ReactNode } from "react";
import { api, ApiClientError } from "@/lib/api-client";
import { lockedUntil, pinErrorText } from "@/lib/pin-errors";
import { mmss, useCountdown } from "@/lib/use-countdown";
import { useSession } from "./session-provider";

/**
 * W6 "Manager approval needed" (FR-USR-05, -06): what is being approved, a
 * reason, and a manager PIN typed on this device. The server returns a
 * single-use token bound to exactly this action.
 */
export interface ApprovalRequestSpec {
  /** "Void 1 × Fish & Chips · Rs. 1,900.00" */
  title: string;
  /** "Table 5 · Order 1024" */
  detail?: string;
  reasons: string[];
  /** Approve button text, e.g. "Approve · prints CANCEL ticket". */
  approveLabel?: string;
  subjectType: string;
  subjectId: string | null;
  /** The exact action body; the token only works for it. */
  payload: unknown;
  context?: ApprovalContext;
  /** Extra fields shown above the PIN (e.g. "Was it already made?"). */
  extra?: ReactNode;
}

export class ApprovalCancelled extends Error {
  constructor() {
    super("Approval cancelled");
  }
}

interface OpenState {
  spec: ApprovalRequestSpec;
  permission: string;
  resolve: (grant: ApprovalGrant) => void;
  reject: (e: Error) => void;
}

function ApprovalDialog({ state, onClose }: { state: OpenState; onClose: () => void }) {
  const { session } = useSession();
  const [reason, setReason] = useState<string | null>(state.spec.reasons[0] ?? null);
  const [note, setNote] = useState("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [until, setUntil] = useState<Date | null>(null);
  const lockedFor = useCountdown(until);
  const isOther = reason === "Other";
  const ready =
    reason !== null &&
    (!isOther || note.trim().length > 0) &&
    pin.length >= 4 &&
    !busy &&
    lockedFor === 0;

  const submit = async () => {
    if (!ready || !reason) return;
    setBusy(true);
    setError(null);
    try {
      const grant = await api<ApprovalGrant>("/api/approvals", {
        csrf: session.csrfToken,
        body: {
          permission: state.permission,
          subjectType: state.spec.subjectType,
          subjectId: state.spec.subjectId,
          payload: state.spec.payload,
          context: state.spec.context ?? {},
          reasonCode: reason,
          ...(isOther ? { reasonNote: note.trim() } : {}),
          pin,
        },
      });
      state.resolve(grant);
      onClose();
    } catch (e) {
      setPin("");
      setUntil(lockedUntil(e));
      setError(pinErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  const cancel = () => {
    state.reject(new ApprovalCancelled());
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent aria-describedby="approval-summary">
        <DialogTitle className="text-2xl font-bold">Manager approval needed</DialogTitle>
        <div id="approval-summary" className="bg-muted mt-4 rounded-lg border-2 p-4">
          <DialogDescription className="text-foreground text-lg font-semibold">
            {state.spec.title}
          </DialogDescription>
          <p className="text-muted-foreground text-sm">
            {state.spec.detail ? `${state.spec.detail} · ` : ""}requested by {session.user.name}
          </p>
        </div>

        <fieldset className="mt-5">
          <legend className="text-base font-bold">Reason</legend>
          <div className="mt-2 flex flex-col gap-1">
            {state.spec.reasons.map((r) => (
              <label key={r} className="flex min-h-11 cursor-pointer items-center gap-3 text-base">
                <input
                  type="radio"
                  name="approval-reason"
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
              maxLength={200}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          )}
        </fieldset>

        {state.spec.extra}

        <div className="mt-5">
          <p className="text-base font-bold">Manager PIN</p>
          <PinPad
            className="mt-3"
            layout="row"
            label="Manager PIN"
            value={pin}
            onChange={setPin}
            onSubmit={() => void submit()}
            disabled={busy || lockedFor > 0}
            captureKeyboard
          />
          <p role="alert" className="text-destructive mt-3 min-h-6 text-center font-medium">
            {lockedFor > 0 ? `Locked. Try again in ${mmss(lockedFor)}.` : error}
          </p>
        </div>

        <div className="mt-4 grid grid-cols-[1fr_2fr] gap-3">
          <Button type="button" variant="secondary" size="touch" onClick={cancel}>
            Cancel
          </Button>
          <Button type="button" size="touch" disabled={!ready} onClick={() => void submit()}>
            {busy ? "Checking…" : (state.spec.approveLabel ?? "Approve")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Runs an action; if the server answers approval_required, shows W6 and runs
 * it again with the approval token. Render `dialog` once in the screen.
 *
 *   const { withApproval, dialog } = useApproval();
 *   await withApproval(spec, (token) => api("/api/...", { body, csrf, headers: token ? { "x-approval-token": token } : {} }));
 */
export function useApproval() {
  const [open, setOpen] = useState<OpenState | null>(null);
  const busy = useRef(false);

  const withApproval = useCallback(
    async <T,>(
      spec: ApprovalRequestSpec,
      run: (approvalToken?: string) => Promise<T>,
    ): Promise<T> => {
      try {
        return await run();
      } catch (e) {
        if (!(e instanceof ApiClientError) || e.code !== "approval_required" || busy.current)
          throw e;
        busy.current = true;
        try {
          const grant = await new Promise<ApprovalGrant>((resolve, reject) =>
            setOpen({ spec, permission: e.info.permission ?? "", resolve, reject }),
          );
          return await run(grant.approvalToken);
        } finally {
          busy.current = false;
        }
      }
    },
    [],
  );

  const dialog = open ? (
    <ApprovalDialog key={open.permission} state={open} onClose={() => setOpen(null)} />
  ) : null;
  return { withApproval, dialog };
}
