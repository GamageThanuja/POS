-- M3 shift and cash rules (docs/plans/M3.md §2; FR-CSH-01..-13).

-- 1. Tenant-scoped twins of the new foreign keys (FK checks bypass RLS; see 0005).
ALTER TABLE public.shifts ADD CONSTRAINT shifts_previous_shift_id_tfk
  FOREIGN KEY (tenant_id, previous_shift_id) REFERENCES public.shifts (tenant_id, id);
--> statement-breakpoint
ALTER TABLE public.shifts ADD CONSTRAINT shifts_closed_by_tfk
  FOREIGN KEY (tenant_id, closed_by) REFERENCES public.users (tenant_id, id);
--> statement-breakpoint

-- 2. A closed shift is final: its figures were reported and drive the Z.
CREATE OR REPLACE FUNCTION public.app_shift_closed_is_final()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.status = 'closed' THEN
    RAISE EXCEPTION 'shift % is closed and cannot change', OLD.id USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER shifts_closed_final BEFORE UPDATE OR DELETE ON public.shifts
  FOR EACH ROW EXECUTE FUNCTION public.app_shift_closed_is_final();
--> statement-breakpoint

-- 3. Cash moves only on an open shift; the handover drop is written by the close
--    itself, before the shift row is marked closed.
CREATE OR REPLACE FUNCTION public.app_cash_movement_shift_open()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM shifts WHERE id = NEW.shift_id AND status = 'open') THEN
    RAISE EXCEPTION 'shift % is not open', NEW.shift_id USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER cash_movements_shift_open BEFORE INSERT ON public.cash_movements
  FOR EACH ROW EXECUTE FUNCTION public.app_cash_movement_shift_open();
--> statement-breakpoint

-- 4. Counts are records of what was counted: append-only.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['denomination_counts', 'noncash_counts']
  LOOP
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON public.%I FROM pos_app', t);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.app_forbid_change()',
      t || '_append_only', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- 5. A closed business day is final (FR-CSH-10: the Z cannot be undone).
CREATE OR REPLACE FUNCTION public.app_business_day_closed_is_final()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  IF OLD.status = 'closed' THEN
    RAISE EXCEPTION 'business day % is closed by its Z report', OLD.id USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER business_days_closed_final BEFORE UPDATE OR DELETE ON public.business_days
  FOR EACH ROW EXECUTE FUNCTION public.app_business_day_closed_is_final();
