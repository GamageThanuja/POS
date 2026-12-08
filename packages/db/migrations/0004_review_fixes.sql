ALTER TABLE "journal_entries" DROP CONSTRAINT "journal_entries_source_check";--> statement-breakpoint
DROP INDEX "number_sequences_scope_key_uq";--> statement-breakpoint
CREATE UNIQUE INDEX "menu_items_outlet_code_ci_uq" ON "menu_items" USING btree ("outlet_id",lower("code"));--> statement-breakpoint
CREATE UNIQUE INDEX "number_sequences_tenant_scope_key_uq" ON "number_sequences" USING btree ("tenant_id","scope_id","key");--> statement-breakpoint
CREATE INDEX "refunds_bill_idx" ON "refunds" USING btree ("bill_id");--> statement-breakpoint
CREATE INDEX "refunds_shift_idx" ON "refunds" USING btree ("shift_id");--> statement-breakpoint
CREATE INDEX "tips_bill_idx" ON "tips" USING btree ("bill_id");--> statement-breakpoint
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_source_check" CHECK ("journal_entries"."source" in ('z_report', 'bill', 'reversal', 'adjustment'));