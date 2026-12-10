ALTER TABLE "qr_orders" ALTER COLUMN "order_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "table_calls" ALTER COLUMN "order_id" DROP NOT NULL;--> statement-breakpoint
-- Hand-written from here on. Owner 2026-12-11: a guest may order (and call a waiter)
-- from a table nobody has opened yet. Staff check that someone sits there and accept
-- the order, which opens the table's order. Such rows carry no order_id.
--
-- The guest sees its table's current order's rows, plus rows with no order that
-- still wait or were decided in the last 15 minutes (so a party doesn't see an old
-- party's turned-down request). It may only add rows for the current seating:
-- the table's open order, or none when the table is free.
DROP POLICY guest_order ON public.qr_orders;
--> statement-breakpoint
CREATE POLICY guest_order ON public.qr_orders AS RESTRICTIVE FOR ALL TO pos_guest
  USING (table_id = app_guest_table_id()
         AND (order_id = app_guest_order_id()
              OR (order_id IS NULL
                  AND (status IN ('pending', 'queued') OR decided_at > now() - interval '15 minutes'))))
  WITH CHECK (table_id = app_guest_table_id() AND order_id IS NOT DISTINCT FROM app_guest_order_id()
              AND status IN ('pending', 'queued') AND decided_by IS NULL AND round_id IS NULL
              AND created_by IS NULL AND updated_by IS NULL);
--> statement-breakpoint
DROP POLICY guest_order ON public.table_calls;
--> statement-breakpoint
CREATE POLICY guest_order ON public.table_calls AS RESTRICTIVE FOR ALL TO pos_guest
  USING (table_id = app_guest_table_id() AND (order_id = app_guest_order_id() OR order_id IS NULL))
  WITH CHECK (table_id = app_guest_table_id() AND order_id IS NOT DISTINCT FROM app_guest_order_id()
              AND done_by IS NULL AND done_at IS NULL);
