"use client";

import type { DeviceInfo, DeviceKind } from "@pos/contracts/auth";
import { Button } from "@pos/ui/components/button";
import { PinPad } from "@pos/ui/components/pin-pad";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, ApiClientError } from "@/lib/api-client";
import { lockedUntil, pinErrorText } from "@/lib/pin-errors";
import { mmss, useCountdown } from "@/lib/use-countdown";

const KINDS: { kind: DeviceKind; label: string; hint: string }[] = [
  { kind: "terminal", label: "Cashier terminal", hint: "A counter PC with a cash drawer" },
  { kind: "tablet", label: "Waiter tablet", hint: "Takes orders at the tables" },
  { kind: "phone", label: "Waiter phone", hint: "Takes orders at the tables" },
  { kind: "kds", label: "Kitchen screen", hint: "Shows orders for one station" },
];

type Outlet = { id: string; code: string; name: string };

/**
 * Two steps on the new device: (1) outlet, name and kind; (2) its counter or
 * station and a manager PIN. Wrong PINs count towards this device's lockout.
 */
export function PairingScreen({ hasPending }: { hasPending: boolean }) {
  const router = useRouter();
  const [outlets, setOutlets] = useState<Outlet[] | null>(null);
  const [outletId, setOutletId] = useState<string>("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState<DeviceKind>("tablet");
  const [device, setDevice] = useState<DeviceInfo | null>(null);
  const [binding, setBinding] = useState<string>("");
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [until, setUntil] = useState<Date | null>(null);
  const lockedFor = useCountdown(until);

  const loadDevice = useCallback(async () => {
    try {
      const d = await api<DeviceInfo>("/api/devices/me");
      setDevice(d);
      if (d.lockedUntil) setUntil(new Date(d.lockedUntil));
    } catch {
      setDevice(null);
    }
  }, []);

  useEffect(() => {
    if (hasPending) void loadDevice();
    api<{ outlets: Outlet[] }>("/api/devices/outlets")
      .then((r) => {
        setOutlets(r.outlets);
        if (r.outlets.length === 1) setOutletId(r.outlets[0]!.id);
      })
      .catch((e: unknown) =>
        setError(e instanceof ApiClientError ? e.message : "Can't reach the server."),
      );
  }, [hasPending, loadDevice]);

  const register = async () => {
    setBusy(true);
    setError(null);
    try {
      await api("/api/devices/register", { body: { outletId, name: name.trim(), kind } });
      await loadDevice();
    } catch (e) {
      setError(e instanceof ApiClientError ? e.message : "Something went wrong.");
    } finally {
      setBusy(false);
    }
  };

  const needsRegister = device?.kind === "terminal";
  const needsStation = device?.kind === "kds";
  const approve = async () => {
    if (!device || pin.length < 4 || busy) return;
    setBusy(true);
    setError(null);
    try {
      await api("/api/devices/approve", {
        body: {
          pin,
          ...(needsRegister ? { registerId: binding } : {}),
          ...(needsStation ? { stationId: binding } : {}),
        },
      });
      router.replace("/login");
      router.refresh();
    } catch (e) {
      setPin("");
      setUntil(lockedUntil(e));
      if (e instanceof ApiClientError && (e.code === "expired" || e.code === "device_unknown")) {
        setDevice(null);
      }
      setError(pinErrorText(e));
    } finally {
      setBusy(false);
    }
  };

  const pending = device?.status === "pending" ? device : null;
  const bindingChoices = needsRegister
    ? pending?.registers
    : needsStation
      ? pending?.stations
      : undefined;

  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-6 p-6">
      <header>
        <h1 className="text-3xl font-bold">Register this device</h1>
        <p className="text-muted-foreground mt-1 text-lg">
          {pending
            ? "Step 2 of 2: a manager approves it with their PIN."
            : "Step 1 of 2: say where this device works and what it is for."}
        </p>
      </header>

      {!pending && (
        <form
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            void register();
          }}
        >
          {outlets && outlets.length > 1 && (
            <label className="flex flex-col gap-2 text-base font-semibold">
              Outlet
              <select
                className="h-12 rounded-md border-2 px-3 text-base font-normal"
                value={outletId}
                onChange={(e) => setOutletId(e.target.value)}
                required
              >
                <option value="">Choose…</option>
                {outlets.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {outlets?.length === 1 && (
            <p className="text-base">
              Outlet: <strong>{outlets[0]!.name}</strong>
            </p>
          )}
          <label className="flex flex-col gap-2 text-base font-semibold">
            Device name
            <input
              className="h-12 rounded-md border-2 px-3 text-base font-normal"
              placeholder="e.g. Counter 1 PC, Waiter tablet 3"
              maxLength={40}
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
            />
          </label>
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-base font-semibold">This device is a…</legend>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {KINDS.map((k) => (
                <label
                  key={k.kind}
                  className={`flex min-h-16 cursor-pointer flex-col justify-center rounded-lg border-2 px-4 py-2 ${
                    kind === k.kind
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border"
                  }`}
                >
                  <input
                    type="radio"
                    name="kind"
                    className="sr-only"
                    checked={kind === k.kind}
                    onChange={() => setKind(k.kind)}
                  />
                  <span className="text-base font-semibold">{k.label}</span>
                  <span className="text-sm opacity-80">{k.hint}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <Button type="submit" size="touch" disabled={busy || !outletId || name.trim() === ""}>
            {busy ? "Please wait…" : "Next"}
          </Button>
        </form>
      )}

      {pending && (
        <section className="flex flex-col gap-5">
          <p className="text-base">
            <strong>{pending.name}</strong> · {KINDS.find((k) => k.kind === pending.kind)?.label} at{" "}
            {pending.outlet.name}
          </p>
          {bindingChoices && (
            <label className="flex flex-col gap-2 text-base font-semibold">
              {needsRegister ? "Counter" : "Station"}
              <select
                className="h-12 rounded-md border-2 px-3 text-base font-normal"
                value={binding}
                onChange={(e) => setBinding(e.target.value)}
              >
                <option value="">Choose…</option>
                {bindingChoices.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div>
            <p className="text-center text-lg font-bold">Manager PIN</p>
            <PinPad
              className="mt-3"
              label="Manager PIN"
              value={pin}
              onChange={setPin}
              onSubmit={() => void approve()}
              disabled={busy || lockedFor > 0}
              captureKeyboard
            />
          </div>
          <Button
            type="button"
            size="touch"
            disabled={busy || pin.length < 4 || lockedFor > 0 || (!!bindingChoices && !binding)}
            onClick={() => void approve()}
          >
            {busy ? "Checking…" : "Approve this device"}
          </Button>
        </section>
      )}

      <p role="alert" className="text-destructive min-h-6 text-center text-base font-medium">
        {lockedFor > 0 ? `Too many wrong PINs. Try again in ${mmss(lockedFor)}.` : error}
      </p>
    </main>
  );
}
