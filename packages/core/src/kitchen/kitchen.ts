/**
 * Kitchen display rules (URS §7, wireframe W9; docs/plans/M6.md). Pure: the
 * web loads tickets and the clock, these decide colours, alerts and status.
 */

export type TicketStatus = "new" | "cooking" | "ready" | "completed";
export type TicketKind = "new" | "addon" | "cancel" | "moved";
export type TicketLineState = "pending" | "done" | "rejected" | "voided";
export type TimerLevel = "normal" | "amber" | "red";

/** FR-KIT-04: time since the ticket was sent, amber and red per station. */
export function cardTimer(
  sentAtMs: number,
  nowMs: number,
  station: { amberAfterS: number; redAfterS: number },
): { seconds: number; level: TimerLevel } {
  const seconds = Math.max(0, Math.floor((nowMs - sentAtMs) / 1000));
  const level =
    seconds >= station.redAfterS ? "red" : seconds >= station.amberAfterS ? "amber" : "normal";
  return { seconds, level };
}

/** FR-KIT-14: a new card not accepted in time flashes. */
export function unacceptedAlert(
  status: TicketStatus,
  sentAtMs: number,
  nowMs: number,
  alertAfterS: number,
): boolean {
  return status === "new" && nowMs - sentAtMs >= alertAfterS * 1000;
}

/** FR-KIT-09: a completed card can be recalled for `windowMin` minutes. */
export function canRecall(completedAtMs: number | null, nowMs: number, windowMin: number): boolean {
  return completedAtMs !== null && nowMs - completedAtMs < windowMin * 60_000;
}

/**
 * The card's status after an item is ticked or unticked: Cooking becomes
 * Ready when every live item (not voided or rejected) is done, and Ready goes
 * back to Cooking when one is unticked. New and Completed don't move here.
 */
export function ticketStatusAfter(
  status: TicketStatus,
  lines: readonly TicketLineState[],
): TicketStatus {
  if (status !== "cooking" && status !== "ready") return status;
  const live = lines.filter((l) => l === "pending" || l === "done");
  if (live.length === 0) return status;
  return live.every((l) => l === "done") ? "ready" : "cooking";
}

/** FR-KIT-03: "Chicken Kottu × 7", items still to cook on New and Cooking cards. */
export function itemTotals(
  cards: readonly {
    status: TicketStatus;
    lines: readonly { name: string; qtyMilli: bigint; state: TicketLineState }[];
  }[],
): { name: string; qtyMilli: bigint }[] {
  const totals = new Map<string, bigint>();
  for (const c of cards) {
    if (c.status !== "new" && c.status !== "cooking") continue;
    for (const l of c.lines)
      if (l.state === "pending") totals.set(l.name, (totals.get(l.name) ?? 0n) + l.qtyMilli);
  }
  return [...totals]
    .map(([name, qtyMilli]) => ({ name, qtyMilli }))
    .sort((a, b) => Number(b.qtyMilli - a.qtyMilli) || a.name.localeCompare(b.name));
}

/**
 * What the waiter sees for an order: the least advanced of its cooking
 * tickets (CANCEL and MOVED cards are notices, not cooking).
 */
export function orderKitchenStatus(
  tickets: readonly { kind: TicketKind; status: TicketStatus }[],
): "new" | "cooking" | "ready" | "served" | null {
  const cooking = tickets.filter((t) => t.kind === "new" || t.kind === "addon");
  if (cooking.length === 0) return null;
  if (cooking.some((t) => t.status === "new")) return "new";
  if (cooking.some((t) => t.status === "cooking")) return "cooking";
  if (cooking.some((t) => t.status === "ready")) return "ready";
  return "served";
}
