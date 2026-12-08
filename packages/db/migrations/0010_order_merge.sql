ALTER TABLE "orders" DROP CONSTRAINT "orders_status_check";--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "merged_into_order_id" uuid;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_merged_into_order_id_orders_id_fk" FOREIGN KEY ("merged_into_order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_status_check" CHECK ("orders"."status" in ('open', 'bill_printed', 'paid', 'voided', 'merged'));--> statement-breakpoint
-- Same tenant only (migration 0005): FK checks bypass RLS.
ALTER TABLE "orders" ADD CONSTRAINT "orders_merged_into_order_id_tfk" FOREIGN KEY ("tenant_id", "merged_into_order_id") REFERENCES "public"."orders" ("tenant_id", "id");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_merged_check" CHECK (("status" = 'merged') = ("merged_into_order_id" IS NOT NULL));
