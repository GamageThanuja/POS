ALTER TABLE "bill_lines" ADD COLUMN "inclusive_tax_minor" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "previous_shift_id" uuid;--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "closed_by" uuid;--> statement-breakpoint
ALTER TABLE "shifts" ADD COLUMN "close_report" jsonb;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_previous_shift_id_shifts_id_fk" FOREIGN KEY ("previous_shift_id") REFERENCES "public"."shifts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_closed_by_users_id_fk" FOREIGN KEY ("closed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "cash_movements_client_uq" ON "cash_movements" USING btree ("tenant_id","client_id") WHERE "cash_movements"."client_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "shifts_previous_uq" ON "shifts" USING btree ("previous_shift_id");--> statement-breakpoint
ALTER TABLE "cash_movements" ADD CONSTRAINT "cash_movements_handover_check" CHECK (not "cash_movements"."handover" or "cash_movements"."kind" = 'drop');--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_close_fields_check" CHECK (("shifts"."status" = 'open') = ("shifts"."float_left_minor" is null and "shifts"."close_report" is null and "shifts"."closed_by" is null));--> statement-breakpoint
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_float_left_check" CHECK ("shifts"."float_left_minor" is null or "shifts"."float_left_minor" >= 0);