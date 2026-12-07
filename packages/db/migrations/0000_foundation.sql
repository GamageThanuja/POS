-- M0 foundation (runs as pos_owner after `bootstrap` has created the roles).
-- Business tables start in M1.

-- Reporting views live in their own schema (FR-RPT-*, Phase 2 back office).
CREATE SCHEMA IF NOT EXISTS reporting;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public, reporting TO pos_app;
--> statement-breakpoint

-- Everything pos_owner creates later is usable by the application role.
-- Tables that must be append-only (audit_log) revoke UPDATE/DELETE explicitly (FR-RPT-03).
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO pos_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO pos_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT EXECUTE ON FUNCTIONS TO pos_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA reporting GRANT SELECT ON TABLES TO pos_app;
--> statement-breakpoint

-- Tenant of the current transaction for row level security policies.
-- The app sets it with set_config('app.tenant_id', <uuid>, true) inside each transaction.
-- Returns NULL when unset, so policies of the form tenant_id = app_tenant_id() match nothing.
CREATE OR REPLACE FUNCTION public.app_tenant_id()
RETURNS uuid
LANGUAGE sql
STABLE
PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT NULLIF(current_setting('app.tenant_id', true), '')::uuid
$$;
