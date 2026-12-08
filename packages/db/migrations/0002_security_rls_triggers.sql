-- Phase 1 security, integrity and realtime (docs/plans/M1.md §1).
-- Runs as pos_owner after 0001 created the tables.

-- 1. Row level security: one tenant_isolation policy on every table with tenant_id.
--    FORCE applies it to the table owner too, so seed and CLI must set app.tenant_id
--    like the app does. devices, sessions and print_agents are not FORCEd: their
--    token lookups (before the tenant is known) go through SECURITY DEFINER resolver
--    functions owned by pos_owner (M2/M7). pos_app is still bound by the policy.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables t USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND c.column_name = 'tenant_id' AND t.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.table_name);
    IF r.table_name NOT IN ('devices', 'sessions', 'print_agents') THEN
      EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', r.table_name);
    END IF;
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON public.%I USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id())',
      r.table_name);
  END LOOP;
END $$;
--> statement-breakpoint
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.tenants FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON public.tenants USING (id = app_tenant_id()) WITH CHECK (id = app_tenant_id());
--> statement-breakpoint

-- 2. Append-only records (FR-RPT-03, CLAUDE.md rules 5 and 7): no UPDATE or DELETE
--    for anyone, the owner role included. Corrections are new rows.
CREATE OR REPLACE FUNCTION public.app_forbid_change()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  RAISE EXCEPTION '% is append-only: % is not allowed', TG_TABLE_NAME, TG_OP USING ERRCODE = '42501';
END $$;
--> statement-breakpoint
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['audit_log', 'payments', 'cash_movements', 'journal_entries', 'journal_lines', 'z_reports', 'x_reports', 'voids', 'refunds', 'refund_lines', 'tips', 'clock_events']
  LOOP
    EXECUTE format('REVOKE UPDATE, DELETE, TRUNCATE ON public.%I FROM pos_app', t);
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE OR DELETE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.app_forbid_change()',
      t || '_append_only', t);
  END LOOP;
END $$;
--> statement-breakpoint

-- 3. updated_at on every update.
CREATE OR REPLACE FUNCTION public.app_touch_updated_at()
RETURNS trigger LANGUAGE plpgsql SET search_path = pg_catalog AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END $$;
--> statement-breakpoint
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.table_name FROM information_schema.columns c
    JOIN information_schema.tables t USING (table_schema, table_name)
    WHERE c.table_schema = 'public' AND c.column_name = 'updated_at' AND t.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.app_touch_updated_at()',
      r.table_name || '_touch', r.table_name);
  END LOOP;
END $$;
--> statement-breakpoint

-- 4. Journals balance at commit (FR-INT-01) and are never empty.
CREATE OR REPLACE FUNCTION public.app_check_journal_balance()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE
  entry uuid := CASE WHEN TG_TABLE_NAME = 'journal_entries' THEN NEW.id ELSE NEW.entry_id END;
  d bigint; c bigint; n integer;
BEGIN
  SELECT coalesce(sum(debit_minor), 0), coalesce(sum(credit_minor), 0), count(*)
    INTO d, c, n FROM journal_lines WHERE entry_id = entry;
  IF n = 0 THEN
    RAISE EXCEPTION 'journal entry % has no lines', entry USING ERRCODE = '23514';
  END IF;
  IF d <> c THEN
    RAISE EXCEPTION 'journal entry % does not balance: debit % credit %', entry, d, c USING ERRCODE = '23514';
  END IF;
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_lines_balance AFTER INSERT ON public.journal_lines
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.app_check_journal_balance();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER journal_entries_has_lines AFTER INSERT ON public.journal_entries
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.app_check_journal_balance();
--> statement-breakpoint

-- 5. No posting into a locked finance period (FR-INT-03).
CREATE OR REPLACE FUNCTION public.app_check_period_open()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM fiscal_periods p
    WHERE p.tenant_id = NEW.tenant_id AND p.locked_at IS NOT NULL
      AND NEW.entry_date BETWEEN p.starts_on AND p.ends_on
  ) THEN
    RAISE EXCEPTION 'the finance period containing % is locked', NEW.entry_date USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER journal_entries_period_open BEFORE INSERT ON public.journal_entries
  FOR EACH ROW EXECUTE FUNCTION public.app_check_period_open();
--> statement-breakpoint

-- 6. Gap-free numbers (FR-BIL-13, FR-ORD-15, FR-CSH-10). The upsert takes a row lock,
--    so concurrent callers queue and every number is issued exactly once.
CREATE OR REPLACE FUNCTION public.app_next_number(p_scope uuid, p_key text)
RETURNS integer LANGUAGE sql VOLATILE SET search_path = public, pg_catalog AS $$
  INSERT INTO number_sequences AS s (tenant_id, scope_id, key, next_value)
  VALUES (app_tenant_id(), p_scope, p_key, 2)
  ON CONFLICT (scope_id, key) DO UPDATE SET next_value = s.next_value + 1
  RETURNING next_value - 1
$$;
--> statement-breakpoint
-- Reserves p_size consecutive numbers for an offline block (FR-OFF-03); returns the first.
CREATE OR REPLACE FUNCTION public.app_reserve_numbers(p_scope uuid, p_key text, p_size integer)
RETURNS integer LANGUAGE plpgsql VOLATILE SET search_path = public, pg_catalog AS $$
DECLARE first_value integer;
BEGIN
  IF p_size < 1 THEN RAISE EXCEPTION 'block size must be at least 1'; END IF;
  INSERT INTO number_sequences AS s (tenant_id, scope_id, key, next_value)
  VALUES (app_tenant_id(), p_scope, p_key, 1 + p_size)
  ON CONFLICT (scope_id, key) DO UPDATE SET next_value = s.next_value + p_size
  RETURNING next_value - p_size INTO first_value;
  RETURN first_value;
END $$;
--> statement-breakpoint

-- 7. Realtime events (contracts/events.ts): ids only, sent at commit by pg_notify.
CREATE OR REPLACE FUNCTION public.app_notify_event()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE
  r jsonb := to_jsonb(NEW);
  event_type text := CASE WHEN TG_OP = 'INSERT' THEN TG_ARGV[0] ELSE coalesce(TG_ARGV[1], TG_ARGV[0]) END;
  payload jsonb;
BEGIN
  payload := jsonb_build_object(
    'type', event_type,
    'tenantId', r->>'tenant_id',
    'outletId', r->>'outlet_id',
    'entityId', coalesce(r->>'id', r->>'item_id'),
    'at', to_jsonb(clock_timestamp()));
  IF r->>'station_id' IS NOT NULL THEN
    payload := payload || jsonb_build_object('stationId', r->>'station_id');
  END IF;
  IF TG_TABLE_NAME = 'print_jobs' AND r->>'device_id' IS NOT NULL THEN
    payload := payload || jsonb_build_object('deviceId', r->>'device_id');
  END IF;
  IF r ? 'version' THEN
    payload := payload || jsonb_build_object('version', (r->>'version')::integer);
  END IF;
  PERFORM pg_notify('pos_events', payload::text);
  RETURN NULL;
END $$;
--> statement-breakpoint
CREATE TRIGGER dining_tables_notify AFTER INSERT OR UPDATE ON public.dining_tables
  FOR EACH ROW EXECUTE FUNCTION public.app_notify_event('table.updated');
--> statement-breakpoint
CREATE TRIGGER orders_notify AFTER INSERT OR UPDATE ON public.orders
  FOR EACH ROW EXECUTE FUNCTION public.app_notify_event('order.updated');
--> statement-breakpoint
CREATE TRIGGER reservations_notify AFTER INSERT OR UPDATE ON public.reservations
  FOR EACH ROW EXECUTE FUNCTION public.app_notify_event('reservation.updated');
--> statement-breakpoint
CREATE TRIGGER kitchen_tickets_notify AFTER INSERT OR UPDATE ON public.kitchen_tickets
  FOR EACH ROW EXECUTE FUNCTION public.app_notify_event('kds.ticket.updated');
--> statement-breakpoint
CREATE TRIGGER item_availability_notify AFTER INSERT OR UPDATE ON public.item_availability
  FOR EACH ROW EXECUTE FUNCTION public.app_notify_event('item.availability');
--> statement-breakpoint
CREATE TRIGGER approvals_notify AFTER INSERT OR UPDATE ON public.approvals
  FOR EACH ROW EXECUTE FUNCTION public.app_notify_event('approval.requested', 'approval.resolved');
--> statement-breakpoint
CREATE TRIGGER print_jobs_notify AFTER INSERT OR UPDATE ON public.print_jobs
  FOR EACH ROW EXECUTE FUNCTION public.app_notify_event('print_job.created', 'print_job.updated');
--> statement-breakpoint
CREATE TRIGGER printers_notify AFTER UPDATE OF status, queue_length ON public.printers
  FOR EACH ROW EXECUTE FUNCTION public.app_notify_event('printer.status');
--> statement-breakpoint
CREATE TRIGGER shifts_notify AFTER INSERT OR UPDATE ON public.shifts
  FOR EACH ROW EXECUTE FUNCTION public.app_notify_event('shift.updated');
