"use client";

import { Button } from "@pos/ui/components/button";
import { PinPad } from "@pos/ui/components/pin-pad";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { OnlinePill } from "@/components/online-pill";
import { WallClock } from "@/components/wall-clock";
import { api, ApiClientError } from "@/lib/api-client";
import { lockedUntil, pinErrorText } from "@/lib/pin-errors";
import { mmss, useCountdown } from "@/lib/use-countdown";

type Step = "pin" | "new" | "confirm";
type Message = { kind: "error" | "ok"; text: string } | null;

/**
 * W1 · PIN login. The PIN says who you are and what you may do; Log in goes
 * straight to the POS (docs/plans/POS1.md). A user whose PIN was set by a
 * manager chooses their own first (M2 decision 3).
 */
export function LoginScreen({
  outletName,
  footer,
  enrolled: initiallyEnrolled,
  lockedUntil: initialLock,
}: {
  outletName: string;
  footer: string;
  /** false: this browser has no device yet; it is enrolled before the first login. */
  enrolled: boolean;
  lockedUntil: string | null;
}) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("pin");
  const [pin, setPin] = useState("");
  const [oldPin, setOldPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message>(null);
  const [until, setUntil] = useState<Date | null>(initialLock ? new Date(initialLock) : null);
  const [enrolled, setEnrolled] = useState(initiallyEnrolled);
  const lockedFor = useCountdown(until);
  const disabled = busy || lockedFor > 0;

  const fail = (e: unknown) => {
    setUntil(lockedUntil(e));
    setMessage({ kind: "error", text: pinErrorText(e) });
  };

  const login = async (body: { pin: string; newPin?: string }) => {
    setBusy(true);
    setMessage(null);
    try {
      if (!enrolled) {
        await api("/api/devices/enrol", { body: {} });
        setEnrolled(true);
      }
      await api("/api/auth/login", { body });
      router.replace("/");
      router.refresh();
    } catch (e) {
      if (e instanceof ApiClientError && e.code === "pin_change_required") {
        setOldPin(body.pin);
        setStep("new");
        setMessage({ kind: "ok", text: "Welcome! Choose your own 4-digit PIN." });
      } else if (e instanceof ApiClientError && e.code === "pin_taken") {
        setStep("new");
        fail(e);
      } else {
        if (e instanceof ApiClientError && e.code === "device_unknown") setEnrolled(false);
        if (step !== "pin") setStep("pin");
        fail(e);
      }
    } finally {
      setPin("");
      setBusy(false);
    }
  };

  const submit = () => {
    if (disabled || pin.length < 4) return;
    if (step === "pin") return void login({ pin });
    if (step === "new") {
      if (pin === oldPin) {
        setPin("");
        return setMessage({
          kind: "error",
          text: "Choose a PIN different from the one you were given.",
        });
      }
      setNewPin(pin);
      setPin("");
      setMessage(null);
      return setStep("confirm");
    }
    if (pin !== newPin) {
      setPin("");
      setStep("new");
      return setMessage({ kind: "error", text: "The PINs didn't match. Choose your PIN again." });
    }
    void login({ pin: oldPin, newPin });
  };

  const heading =
    step === "pin"
      ? "Enter your PIN"
      : step === "new"
        ? "Choose a new PIN"
        : "Enter the new PIN again";

  return (
    <main className="grid min-h-dvh grid-cols-1 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      <section className="border-brand bg-ink text-ink-foreground flex flex-col gap-8 border-r-4 p-8 md:p-12">
        {/* Owner 2026-12-10: the outlet's name and the clock in the middle of the panel. */}
        <div className="flex flex-1 flex-col items-center justify-center gap-10 text-center">
          <h1 className="text-4xl font-bold tracking-wide uppercase">
            <span className="text-brand">●</span> {outletName}
          </h1>
          <WallClock />
        </div>
        <div className="flex flex-col items-start gap-3">
          <OnlinePill />
          <p className="text-ink-foreground/70 text-sm">{footer}</p>
        </div>
      </section>

      <section className="bg-muted/40 flex flex-col items-center justify-center gap-6 p-6">
        <h2 className="text-3xl font-bold">{heading}</h2>
        <PinPad
          value={pin}
          onChange={(v) => {
            setPin(v);
            if (message?.kind === "error") setMessage(null);
          }}
          onSubmit={submit}
          disabled={disabled}
          captureKeyboard
        />
        <p
          role={message?.kind === "error" || lockedFor > 0 ? "alert" : "status"}
          className={`min-h-7 text-center text-lg font-medium ${
            message?.kind === "ok" && lockedFor === 0 ? "text-brand" : "text-destructive"
          }`}
        >
          {lockedFor > 0 ? `Too many wrong PINs. Try again in ${mmss(lockedFor)}.` : message?.text}
        </p>
        {step === "pin" ? (
          <Button
            size="touch"
            className="h-16 w-48 text-xl"
            disabled={disabled || pin.length < 4}
            onClick={submit}
          >
            {busy ? "Logging in…" : "Log in"}
          </Button>
        ) : (
          <div className="grid w-full max-w-md grid-cols-2 gap-3">
            <Button
              variant="outline"
              size="touch"
              className="border-2"
              onClick={() => {
                setStep("pin");
                setPin("");
                setMessage(null);
              }}
            >
              Cancel
            </Button>
            <Button size="touch" disabled={disabled || pin.length < 4} onClick={submit}>
              {step === "new" ? "Next" : "Save and log in"}
            </Button>
          </div>
        )}
      </section>
    </main>
  );
}
