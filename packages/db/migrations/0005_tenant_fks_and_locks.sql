-- Review fixes for M1 (docs/plans/M1.md, decisions 14–16).

-- 1. Tenant-scoped foreign keys. FK checks bypass RLS, so a plain FK lets one
--    tenant point a row at another tenant's parent row. Every single-column FK
--    between two tenant tables gets a composite twin (tenant_id, col) →
--    parent(tenant_id, id), which makes cross-tenant references impossible.
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT t.table_name
    FROM information_schema.tables t
    WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'
      AND EXISTS (SELECT 1 FROM information_schema.columns c
                  WHERE c.table_schema = 'public' AND c.table_name = t.table_name AND c.column_name = 'tenant_id')
      AND EXISTS (SELECT 1 FROM information_schema.columns c
                  WHERE c.table_schema = 'public' AND c.table_name = t.table_name AND c.column_name = 'id')
  LOOP
    EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I UNIQUE (tenant_id, id)',
                   r.table_name, left(r.table_name, 50) || '_tenant_id_uq');
  END LOOP;

  FOR r IN
    SELECT src.relname AS child, att.attname AS col, dst.relname AS parent
    FROM pg_constraint con
    JOIN pg_class src ON src.oid = con.conrelid
    JOIN pg_class dst ON dst.oid = con.confrelid
    JOIN pg_namespace n ON n.oid = src.relnamespace
    JOIN pg_attribute att ON att.attrelid = con.conrelid AND att.attnum = con.conkey[1]
    JOIN pg_attribute patt ON patt.attrelid = con.confrelid AND patt.attnum = con.confkey[1]
    WHERE con.contype = 'f' AND n.nspname = 'public'
      AND array_length(con.conkey, 1) = 1
      AND patt.attname = 'id'
      AND dst.relname <> 'tenants'
      AND att.attname <> 'tenant_id'
      AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = con.conrelid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
      AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = con.confrelid AND a.attname = 'tenant_id' AND NOT a.attisdropped)
  LOOP
    EXECUTE format(
      'ALTER TABLE public.%I ADD CONSTRAINT %I FOREIGN KEY (tenant_id, %I) REFERENCES public.%I (tenant_id, id)',
      r.child, left(r.child || '_' || r.col, 55) || '_tfk', r.col, r.parent);
  END LOOP;
END $$;
--> statement-breakpoint

-- 2. Numbers are per tenant + scope + key.
CREATE OR REPLACE FUNCTION public.app_next_number(p_scope uuid, p_key text)
RETURNS integer LANGUAGE sql VOLATILE SET search_path = public, pg_catalog AS $$
  INSERT INTO number_sequences AS s (tenant_id, scope_id, key, next_value)
  VALUES (app_tenant_id(), p_scope, p_key, 2)
  ON CONFLICT (tenant_id, scope_id, key) DO UPDATE SET next_value = s.next_value + 1
  RETURNING next_value - 1
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.app_reserve_numbers(p_scope uuid, p_key text, p_size integer)
RETURNS integer LANGUAGE plpgsql VOLATILE SET search_path = public, pg_catalog AS $$
DECLARE first_value integer;
BEGIN
  IF p_size < 1 THEN RAISE EXCEPTION 'block size must be at least 1'; END IF;
  INSERT INTO number_sequences AS s (tenant_id, scope_id, key, next_value)
  VALUES (app_tenant_id(), p_scope, p_key, 1 + p_size)
  ON CONFLICT (tenant_id, scope_id, key) DO UPDATE SET next_value = s.next_value + p_size
  RETURNING next_value - p_size INTO first_value;
  RETURN first_value;
END $$;
--> statement-breakpoint

-- 3. A locked period can't be changed by adding lines to an existing entry either (FR-INT-03).
CREATE OR REPLACE FUNCTION public.app_check_line_period_open()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM journal_entries e
    JOIN fiscal_periods p ON p.tenant_id = e.tenant_id AND p.locked_at IS NOT NULL
      AND e.entry_date BETWEEN p.starts_on AND p.ends_on
    WHERE e.id = NEW.entry_id
  ) THEN
    RAISE EXCEPTION 'the finance period of journal entry % is locked', NEW.entry_id USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER journal_lines_period_open BEFORE INSERT ON public.journal_lines
  FOR EACH ROW EXECUTE FUNCTION public.app_check_line_period_open();
