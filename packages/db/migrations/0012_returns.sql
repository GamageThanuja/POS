ALTER TABLE "bill_lines" ADD COLUMN "tax_detail" jsonb;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "delivery_minor" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "card_last4" char(4);--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "reference" text;--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "client_id" uuid;--> statement-breakpoint
CREATE INDEX "refund_lines_bill_line_idx" ON "refund_lines" USING btree ("bill_line_id");--> statement-breakpoint
CREATE UNIQUE INDEX "refunds_client_uq" ON "refunds" USING btree ("tenant_id","client_id") WHERE "refunds"."client_id" is not null;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_delivery_check" CHECK ("refunds"."delivery_minor" >= 0);--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_last4_check" CHECK ("refunds"."card_last4" is null or "refunds"."card_last4" ~ '^[0-9]{4}$');--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_reference_check" CHECK ("refunds"."reference" is null or length("refunds"."reference") <= 64);--> statement-breakpoint
-- Per-tax detail for bills paid before this migration (returns, docs/plans/RET1.md).
-- A bill with one tax (or none) gets it exactly; a bill with several taxes keeps
-- null, and the POS refuses to return it rather than guess the split.
-- The tables are FORCEd for RLS; the owner lifts FORCE for this one update.
ALTER TABLE public.bill_lines NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.bill_taxes NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
UPDATE public.bill_lines bl
SET tax_detail = coalesce(
  (SELECT jsonb_build_object(bt.tax_id::text, (bl.tax_minor + bl.inclusive_tax_minor)::text)
   FROM public.bill_taxes bt WHERE bt.bill_id = bl.bill_id),
  '{}'::jsonb)
WHERE bl.tax_detail IS NULL
  AND (SELECT count(*) FROM public.bill_taxes bt WHERE bt.bill_id = bl.bill_id) <= 1;--> statement-breakpoint
ALTER TABLE public.bill_lines FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE public.bill_taxes FORCE ROW LEVEL SECURITY;
