import { divRound, RoundingMode } from "../money/rounding";
import { quantityToMilli } from "../order/quantity";

/** QR ordering rules (docs/plans/P2-QR.md; URS FR-QR-03, -04; decision D2). */

/**
 * A new QR order waits for the waiter ("pending") when it is the seating's first,
 * or when the outlet approves every round; otherwise it goes straight to the
 * kitchen ("queued" until a staff screen sends it).
 */
export function qrOrderStatus(o: {
  approveEveryRound: boolean;
  approvedBefore: boolean;
}): "pending" | "queued" {
  return o.approveEveryRound || !o.approvedBefore ? "pending" : "queued";
}

export type GuestKitchenStatus = "ordered" | "preparing" | "ready" | "served";

/** What the guest sees for a line from its kitchen card; null when no kitchen makes it. */
export function guestKitchenStatus(
  ticketStatus: "new" | "cooking" | "ready" | "completed" | null,
  lineDone: boolean,
): GuestKitchenStatus | null {
  switch (ticketStatus) {
    case null:
      return null;
    case "new":
      return "ordered";
    case "cooking":
      return lineDone ? "ready" : "preparing";
    case "ready":
      return "ready";
    case "completed":
      return "served";
  }
}

/** A line's amount, rounded like the totals engine. */
export function guestLineAmount(unitPriceMinor: bigint, quantity: string): bigint {
  return divRound(unitPriceMinor * quantityToMilli(quantity), 1000n, RoundingMode.HALF_UP);
}
