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

const timeFmt = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Colombo",
  hour: "2-digit",
  minute: "2-digit",
});

/**
 * W1 · Login and clock in. Enter a PIN, then Log in, Clock in or Clock out.
 * A user whose PIN was set by a manager chooses their own first (decision 3).
 */
export function LoginScreen({
  outletName,
  footer,
  lockedUntil: initialLock,
}: {
  outletName: string;
  footer: string;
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
      await api("/api/auth/login", { body });
      router.replace("/");
      router.refresh();
    } catch (e) {
      if (e instanceof ApiClientError && e.code === "pin_change_required") {
        setOldPin(body.pin);
        setStep("new");
        setMessage({ kind: "ok", text: "Welcome! Choose your own PIN (4 to 6 digits)." });
      } else if (e instanceof ApiClientError && e.code === "pin_taken") {
        setStep("new");
        fail(e);
      } else {
        if (step !== "pin") setStep("pin");
        fail(e);
      }
    } finally {
      setPin("");
      setBusy(false);
    }
  };

  const clock = async (kind: "in" | "out") => {
    if (pin.length < 4) return setMessage({ kind: "error", text: "Enter your PIN first." });
    setBusy(true);
    setMessage(null);
    try {
      const r = await api<{ user: { name: string }; at: string }>("/api/clock", {
        body: { pin, kind },
      });
      setMessage({
        kind: "ok",
        text: `${r.user.name} clocked ${kind} at ${timeFmt.format(new Date(r.at))}.`,
      });
    } catch (e) {
      fail(e);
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
      <section className="flex flex-col justify-between gap-8 bg-zinc-800 p-8 text-white md:p-12">
        <div className="flex flex-col gap-10">
          <h1 className="text-4xl font-bold tracking-wide uppercase">{outletName}</h1>
          <WallClock />
        </div>
        <div className="flex flex-col items-start gap-3">
          <OnlinePill />
          <p className="text-sm text-zinc-300">{footer}</p>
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
            message?.kind === "ok" && lockedFor === 0 ? "text-green-800" : "text-destructive"
          }`}
        >
          {lockedFor > 0 ? `Too many wrong PINs. Try again in ${mmss(lockedFor)}.` : message?.text}
        </p>
        {step === "pin" ? (
          <div className="grid w-full max-w-xl grid-cols-3 gap-3">
            <Button
              variant="outline"
              size="touch"
              className="border-2"
              disabled={disabled}
              onClick={() => void clock("in")}
            >
              Clock in
            </Button>
            <Button
              variant="outline"
              size="touch"
              className="border-2"
              disabled={disabled}
              onClick={() => void clock("out")}
            >
              Clock out
            </Button>
            <Button size="touch" disabled={disabled || pin.length < 4} onClick={submit}>
              {busy ? "Checking…" : "Log in"}
            </Button>
          </div>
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
