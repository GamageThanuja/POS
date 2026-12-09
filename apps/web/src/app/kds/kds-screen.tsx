"use client";

import type { KdsCard, KdsView } from "@pos/contracts/kds";
import { canRecall, cardTimer, unacceptedAlert } from "@pos/core/kitchen";
import { Button } from "@pos/ui/components/button";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Ban, Check, ChefHat, LogOut, RotateCcw, Undo2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { StallSelect } from "@/components/stall-select";
import { UserStatus } from "@/components/user-status";
import { useSession } from "@/components/session-provider";
import { ThemeToggle } from "@/components/theme-toggle";
import { api } from "@/lib/api-client";
import { hhmm } from "@/lib/format";
import { useRealtime } from "@/lib/use-realtime";

/**
 * W9 · Kitchen display (docs/plans/M6.md; URS §7). One station at a time:
 * New → Accept with an estimate → Cooking → tap items done → Ready → Served.
 * Timers and alerts use the server's clock, so a tablet with a wrong clock
 * still shows the right colours.
 */

/** Owner request 2026-12-10: three columns, left to right as the order moves. */
const COLUMNS: { id: "new" | "cooking" | "ready"; label: string; empty: string; tone: string }[] = [
  { id: "new", label: "New orders", empty: "No new orders", tone: "bg-primary" },
  { id: "cooking", label: "Cooking", empty: "Nothing cooking", tone: "bg-amber-500" },
  { id: "ready", label: "Ready", empty: "Nothing waiting to go out", tone: "bg-emerald-600" },
];
const STATION_KEY = "pos.kds.station";

export function KdsScreen({ realtimeUrl }: { realtimeUrl: string | null }) {
  const { session, lock } = useSession();
  const qc = useQueryClient();
  useRealtime(realtimeUrl);
  const csrf = session.csrfToken;

  const [stationId, setStationId] = useState<string | null>(null);
  useEffect(() => setStationId(localStorage.getItem(STATION_KEY)), []);
  const kdsQ = useQuery({
    queryKey: ["kds", stationId],
    queryFn: () =>
      api<KdsView>(`/api/kds${stationId ? `?station=${encodeURIComponent(stationId)}` : ""}`),
    refetchInterval: 10_000,
  });
  const view = kdsQ.data;

  // Server clock: the offset is taken at each fetch, the tick is local.
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    if (view) setOffset(Date.parse(view.now) - Date.now());
  }, [view]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const serverNow = now + offset;

  const [showCompleted, setShowCompleted] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);

  // No toasts on the kitchen screen (owner 2026-12-10): the board itself shows
  // what happened. A refused change (another screen got there first) just
  // reloads the cards.
  const act = async (cardId: string, path: string, body: unknown) => {
    setBusy(cardId);
    try {
      await api(path, { body, csrf });
    } catch {
      // The refetch below shows the card as it is now.
    } finally {
      setBusy(null);
      await qc.invalidateQueries({ queryKey: ["kds"] });
    }
  };

  const chooseStation = (id: string) => {
    localStorage.setItem(STATION_KEY, id);
    setStationId(id);
  };

  const cards = view?.cards ?? [];
  const bySent = (a: KdsCard, b: KdsCard) => Date.parse(a.sentAt) - Date.parse(b.sentAt);
  // CANCEL and MOVED notices sit with the new orders until someone taps OK.
  const column = (id: "new" | "cooking" | "ready") =>
    cards
      .filter((c) =>
        id === "new"
          ? c.status === "new" ||
            ((c.kind === "cancel" || c.kind === "moved") && c.status !== "completed")
          : c.status === id && c.kind !== "cancel" && c.kind !== "moved",
      )
      .sort(bySent);
  const completed = cards
    .filter((c) => c.status === "completed")
    .sort((a, b) => Date.parse(b.completedAt ?? b.sentAt) - Date.parse(a.completedAt ?? a.sentAt));

  return (
    <div className="flex h-dvh flex-col">
      {/* Owner 2026-12-10: the same header as the POS: board controls left, who and
          whether online in the middle, stall, theme and log out right. */}
      <header className="border-brand bg-ink text-ink-foreground grid min-h-16 grid-cols-[1fr_auto_1fr] items-center gap-3 border-b-4 px-4 py-2">
        <div className="flex flex-wrap items-center gap-3">
          <ChefHat aria-hidden="true" className="size-7" />
          <span className="text-2xl font-light tabular-nums">
            {hhmm(new Date(serverNow).toISOString())}
          </span>
          <button
            aria-pressed={showCompleted}
            onClick={() => setShowCompleted((v) => !v)}
            className="aria-pressed:bg-ink-foreground aria-pressed:text-ink h-11 rounded-lg border border-current/40 px-3 text-base font-medium"
          >
            {showCompleted ? "Back to orders" : `Completed ${completed.length}`}
          </button>
        </div>
        <UserStatus />
        <div className="flex items-center justify-end gap-3">
          {view && view.stations.length > 1 && (
            <StallSelect stalls={view.stations} value={view.station.id} onChange={chooseStation} />
          )}
          {session.user.role !== "kitchen" && (
            <Button size="touch" variant="secondary" asChild>
              <Link href="/">POS</Link>
            </Button>
          )}
          <ThemeToggle />
          <Button size="touch" variant="secondary" onClick={() => void lock("manual")}>
            <LogOut aria-hidden="true" /> Log out
          </Button>
        </div>
      </header>

      {kdsQ.isError && !view ? (
        <main className="flex flex-1 flex-col items-center justify-center gap-4 p-6">
          <p role="alert" className="text-destructive text-lg">
            The kitchen screen could not be loaded: {kdsQ.error.message}
          </p>
          <Button size="touch" onClick={() => void kdsQ.refetch()}>
            Try again
          </Button>
        </main>
      ) : !view ? (
        <main className="flex flex-1 items-center justify-center text-lg">Loading…</main>
      ) : (
        <div className="flex min-h-0 flex-1">
          <SidePanel view={view} busy={busy} act={act} />
          {showCompleted ? (
            <main className="min-h-0 flex-1 overflow-y-auto p-3">
              {completed.length === 0 ? (
                <p className="text-muted-foreground mt-20 text-center text-xl">
                  Nothing completed yet.
                </p>
              ) : (
                <ul className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] items-start gap-3">
                  {completed.map((c) => (
                    <li key={c.id}>
                      <Card card={c} view={view} now={serverNow} busy={busy === c.id} act={act} />
                    </li>
                  ))}
                </ul>
              )}
            </main>
          ) : (
            <main className="grid min-h-0 flex-1 grid-cols-3 gap-3 p-3">
              {COLUMNS.map((col) => {
                const list = column(col.id);
                return (
                  <section
                    key={col.id}
                    aria-label={col.label}
                    className="bg-muted/60 flex min-h-0 flex-col overflow-hidden rounded-xl border"
                  >
                    <h2
                      className={`${col.tone} flex items-center justify-between px-4 py-2 text-lg font-bold text-white`}
                    >
                      {col.label}
                      <span className="rounded-full bg-black/20 px-3 text-base tabular-nums">
                        {list.length}
                      </span>
                    </h2>
                    {list.length === 0 ? (
                      <p className="text-muted-foreground mt-10 text-center text-base">
                        {col.empty}
                      </p>
                    ) : (
                      <ul className="grid min-h-0 flex-1 grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] content-start items-start gap-3 overflow-y-auto p-2">
                        {list.map((c) => (
                          <li key={c.id}>
                            <Card
                              card={c}
                              view={view}
                              now={serverNow}
                              busy={busy === c.id}
                              act={act}
                            />
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                );
              })}
            </main>
          )}
        </div>
      )}
    </div>
  );
}

type Act = (cardId: string, path: string, body: unknown) => Promise<void>;

/** FR-KIT-03 item totals and FR-KIT-08 sold out. */
function SidePanel({ view, busy, act }: { view: KdsView; busy: string | null; act: Act }) {
  const [picking, setPicking] = useState(false);
  const soldOutIds = new Set(view.soldOut.map((s) => s.itemId));
  const soldOut = (itemId: string, value: boolean) =>
    void act(`item:${itemId}`, "/api/kds/sold-out", { itemId, soldOut: value });
  return (
    <aside className="bg-sidebar border-sidebar-border flex w-64 shrink-0 flex-col gap-4 overflow-y-auto border-r p-3">
      <section aria-labelledby="totals-h">
        <h2 id="totals-h" className="text-muted-foreground mb-2 text-xs font-bold tracking-wider">
          ALL OPEN ITEMS
        </h2>
        {view.totals.length === 0 ? (
          <p className="text-muted-foreground text-sm">Nothing to cook.</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {view.totals.map((t) => (
              <li key={t.name} className="flex justify-between gap-2 text-base">
                <span className="truncate">{t.name}</span>
                <strong className="tabular-nums">× {t.quantity}</strong>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="soldout-h">
        <h2 id="soldout-h" className="text-muted-foreground mb-2 text-xs font-bold tracking-wider">
          SOLD OUT
        </h2>
        {view.soldOut.length === 0 && (
          <p className="text-muted-foreground mb-2 text-sm">Everything is available.</p>
        )}
        <ul className="mb-2 flex flex-col gap-1">
          {view.soldOut.map((s) => (
            <li key={s.itemId} className="flex items-center justify-between gap-2">
              <span className="text-destructive truncate font-medium line-through">{s.name}</span>
              <Button
                size="sm"
                variant="outline"
                disabled={busy === `item:${s.itemId}`}
                onClick={() => soldOut(s.itemId, false)}
                aria-label={`Undo sold out ${s.name}`}
              >
                <Undo2 aria-hidden="true" /> Undo
              </Button>
            </li>
          ))}
        </ul>
        {picking ? (
          <div className="flex flex-col gap-1">
            <ul className="bg-card flex max-h-72 flex-col overflow-y-auto rounded-lg border">
              {view.items
                .filter((i) => !soldOutIds.has(i.itemId))
                .map((i) => (
                  <li key={i.itemId}>
                    <button
                      className="hover:bg-accent w-full px-3 py-2 text-left text-sm"
                      onClick={() => {
                        setPicking(false);
                        soldOut(i.itemId, true);
                      }}
                    >
                      {i.name}
                    </button>
                  </li>
                ))}
            </ul>
            <Button variant="ghost" onClick={() => setPicking(false)}>
              Cancel
            </Button>
          </div>
        ) : (
          <Button variant="outline" className="w-full" onClick={() => setPicking(true)}>
            <Ban aria-hidden="true" /> Mark sold out
          </Button>
        )}
      </section>
    </aside>
  );
}

const KIND_LABEL: Record<KdsCard["kind"], string | null> = {
  new: null,
  addon: "ADD-ON",
  cancel: "CANCEL",
  moved: "MOVED",
};

/** "4:07" under an hour, then "2h 05m". */
function elapsed(seconds: number) {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m.toString().padStart(2, "0")}m`;
  return `${m}:${(seconds % 60).toString().padStart(2, "0")}`;
}

function Card({
  card,
  view,
  now,
  busy,
  act,
}: {
  card: KdsCard;
  view: KdsView;
  now: number;
  busy: boolean;
  act: Act;
}) {
  const [estimate, setEstimate] = useState<number | null>(null);
  const [rejecting, setRejecting] = useState<string | null>(null);
  // CANCEL and MOVED cards are notices; so is a card whose items were all cancelled.
  const empty =
    card.kind !== "cancel" &&
    card.kind !== "moved" &&
    card.lines.every((l) => l.state === "voided" || l.state === "rejected");
  const notice = card.kind === "cancel" || card.kind === "moved" || empty;
  const timer = cardTimer(Date.parse(card.sentAt), now, view.station);
  const alert =
    !notice &&
    unacceptedAlert(card.status, Date.parse(card.sentAt), now, view.station.unacceptedAlertS);
  const base = `/api/kds/tickets/${card.id}`;
  const v = { version: card.version };

  const head =
    card.kind === "moved"
      ? "bg-amber-400 text-black"
      : notice && card.status !== "completed"
        ? "bg-destructive text-white"
        : card.status === "new"
          ? "bg-primary text-primary-foreground"
          : card.status === "ready"
            ? "bg-emerald-600 text-white"
            : card.status === "completed"
              ? "bg-muted text-muted-foreground"
              : timer.level === "red"
                ? "bg-red-600 text-white"
                : timer.level === "amber"
                  ? "bg-amber-400 text-black"
                  : "bg-secondary text-secondary-foreground";
  const courses = new Set(card.lines.map((l) => l.course ?? ""));
  const byCourse = courses.size > 1;
  const readyBy =
    card.acceptedAt && card.estimateMin
      ? hhmm(new Date(Date.parse(card.acceptedAt) + card.estimateMin * 60_000).toISOString())
      : null;

  return (
    <article
      aria-label={`${card.label}, order ${card.orderNumber}`}
      data-status={card.status}
      className={`bg-card overflow-hidden rounded-xl border-2 shadow-sm ${
        alert ? "border-destructive" : "border-border"
      } ${card.status === "completed" ? "opacity-75" : ""}`}
    >
      <header className={`flex items-start justify-between gap-2 px-3 py-2 ${head}`}>
        <div className="min-w-0">
          <h3 className="truncate text-lg leading-tight font-bold">
            {KIND_LABEL[card.kind] && (
              <span className="mr-2 rounded bg-black/25 px-1.5 py-0.5 text-sm">
                {KIND_LABEL[card.kind]}
              </span>
            )}
            {card.label}
          </h3>
          <p className="truncate text-sm opacity-90">
            Order {card.orderNumber}
            {card.waiter ? ` · ${card.waiter.split(" ")[0]}` : ""}
            {card.guests ? ` · ${card.guests} guests` : ""}
          </p>
        </div>
        <span
          className="text-xl font-bold whitespace-nowrap tabular-nums"
          aria-label="Waiting time"
        >
          {elapsed(timer.seconds)}
        </span>
      </header>

      {alert && (
        <p
          role="status"
          className="bg-destructive animate-pulse px-3 py-1 text-sm font-bold text-white uppercase"
        >
          Not accepted · {Math.floor(timer.seconds / 60)} min
        </p>
      )}
      {notice && (
        <p
          className={`px-3 pt-2 text-sm font-bold uppercase ${card.kind === "moved" ? "" : "text-destructive"}`}
        >
          {card.kind === "moved" ? `Moved to ${card.label}` : "Stop: cancelled"}
        </p>
      )}

      <ul className="flex flex-col px-2 py-2">
        {card.lines.map((l, i) => {
          const dead = l.state === "voided" || l.state === "rejected";
          const showCourse = byCourse && (i === 0 || card.lines[i - 1]!.course !== l.course);
          const tickable =
            !notice && !dead && (card.status === "cooking" || card.status === "ready");
          const body = (
            <>
              <span
                aria-hidden="true"
                className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded border-2 ${
                  l.state === "done"
                    ? "border-emerald-600 bg-emerald-600 text-white"
                    : "border-border"
                } ${tickable ? "" : "invisible"}`}
              >
                {l.state === "done" && <Check className="size-4" />}
              </span>
              <span className="min-w-0 flex-1">
                <span
                  className={`block text-base font-semibold ${
                    dead || card.kind === "cancel"
                      ? "text-destructive line-through"
                      : l.state === "done"
                        ? "text-muted-foreground line-through"
                        : ""
                  }`}
                >
                  {l.quantity} × {l.name}
                </span>
                {l.addons.length > 0 && (
                  <span className="text-muted-foreground block text-sm">
                    + {l.addons.join(", ")}
                  </span>
                )}
                {l.note && (
                  <span className="mt-0.5 block rounded bg-amber-200 px-1.5 text-sm font-semibold text-black">
                    {l.note}
                  </span>
                )}
                {l.state === "voided" && !notice && (
                  <span className="text-destructive block text-xs font-bold">CANCELLED</span>
                )}
                {l.state === "rejected" && (
                  <span className="text-destructive block text-xs font-bold">
                    REJECTED · {l.rejectedReason}
                  </span>
                )}
              </span>
            </>
          );
          return (
            <li key={l.id}>
              {showCourse && (
                <p className="text-muted-foreground mt-1 px-1 text-xs font-bold tracking-wider uppercase">
                  {l.course || "Other"}
                </p>
              )}
              {tickable ? (
                <button
                  className="hover:bg-accent flex w-full items-start gap-2 rounded-lg px-1 py-1.5 text-left disabled:opacity-60"
                  disabled={busy}
                  aria-pressed={l.state === "done"}
                  onClick={() =>
                    void act(card.id, `${base}/line`, {
                      ...v,
                      lineId: l.id,
                      done: l.state !== "done",
                    })
                  }
                >
                  {body}
                </button>
              ) : (
                <div className="flex items-start gap-2 px-1 py-1.5">
                  {body}
                  {card.status === "new" && !notice && !dead && (
                    <Button
                      size="sm"
                      variant="ghost"
                      className="text-destructive"
                      onClick={() => setRejecting(rejecting === l.id ? null : l.id)}
                      aria-label={`Reject ${l.name}`}
                    >
                      Reject
                    </Button>
                  )}
                </div>
              )}
              {rejecting === l.id && (
                <div className="mx-1 mb-1 flex flex-wrap gap-1" role="group" aria-label="Reason">
                  {view.rejectReasons.map((r) => (
                    <Button
                      key={r}
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => {
                        setRejecting(null);
                        void act(card.id, `${base}/reject`, { ...v, lineId: l.id, reason: r });
                      }}
                    >
                      {r}
                    </Button>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      <footer className="flex flex-col gap-2 border-t px-3 py-2">
        {notice ? (
          card.status === "completed" ? (
            <Recall card={card} view={view} now={now} busy={busy} act={act} />
          ) : (
            <Button
              size="touch"
              variant={card.kind === "moved" ? "default" : "destructive"}
              disabled={busy}
              onClick={() => void act(card.id, `${base}/serve`, v)}
            >
              <Check aria-hidden="true" /> OK
            </Button>
          )
        ) : card.status === "new" ? (
          <>
            <div className="flex gap-1" role="group" aria-label="Estimate">
              {view.estimateChoicesMin.map((m) => (
                <button
                  key={m}
                  aria-pressed={estimate === m}
                  onClick={() => setEstimate(estimate === m ? null : m)}
                  className="aria-pressed:bg-primary aria-pressed:text-primary-foreground aria-pressed:border-primary h-10 flex-1 rounded-lg border text-sm font-semibold"
                >
                  {m} min
                </button>
              ))}
            </div>
            <Button
              size="touch"
              disabled={busy}
              onClick={() => void act(card.id, `${base}/accept`, { ...v, estimateMin: estimate })}
            >
              Accept
            </Button>
          </>
        ) : card.status === "cooking" ? (
          <>
            <p className="text-muted-foreground text-sm">
              {readyBy ? `Ready by ${readyBy}` : "Cooking"}
              {card.acceptedBy ? ` · ${card.acceptedBy.split(" ")[0]}` : ""}
            </p>
            <Button
              size="touch"
              className="bg-amber-500 text-black hover:bg-amber-600"
              disabled={busy}
              onClick={() => void act(card.id, `${base}/finish`, v)}
            >
              <Check aria-hidden="true" /> Finish
            </Button>
          </>
        ) : card.status === "ready" ? (
          <Button
            size="touch"
            className="bg-emerald-600 text-white hover:bg-emerald-700"
            disabled={busy}
            onClick={() => void act(card.id, `${base}/serve`, v)}
          >
            <Check aria-hidden="true" /> Served
          </Button>
        ) : (
          <Recall card={card} view={view} now={now} busy={busy} act={act} />
        )}
      </footer>
    </article>
  );
}

function Recall({
  card,
  view,
  now,
  busy,
  act,
}: {
  card: KdsCard;
  view: KdsView;
  now: number;
  busy: boolean;
  act: Act;
}) {
  const completed = card.completedAt ? Date.parse(card.completedAt) : null;
  if (!canRecall(completed, now, view.recallWindowMin))
    return (
      <p className="text-muted-foreground text-sm">
        Completed {card.completedAt ? hhmm(card.completedAt) : ""}
      </p>
    );
  return (
    <Button
      size="touch"
      variant="outline"
      disabled={busy}
      onClick={() =>
        void act(card.id, `/api/kds/tickets/${card.id}/recall`, { version: card.version })
      }
    >
      <RotateCcw aria-hidden="true" /> Recall
    </Button>
  );
}
