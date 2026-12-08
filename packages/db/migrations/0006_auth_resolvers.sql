-- M2 auth and devices (docs/plans/M2.md §2). Runs as pos_owner.

-- 1. Outlets are listed on the pairing screen before any tenant is known, so
--    the table owner (and only the owner's SECURITY DEFINER functions) may read
--    it without app.tenant_id. pos_app is still bound by tenant_isolation.
ALTER TABLE public.outlets NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint

-- 2. Resolvers. Each returns ids only, so the app can set app.tenant_id and
--    do everything else under row level security.
CREATE FUNCTION public.auth_outlet_directory()
RETURNS TABLE (outlet_id uuid, tenant_id uuid, code text, name text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT o.id, o.tenant_id, o.code, o.name
  FROM public.outlets o
  WHERE o.archived_at IS NULL
  ORDER BY o.name, o.code
$$;
--> statement-breakpoint
CREATE FUNCTION public.auth_device_tenant(p_token_hash bytea)
RETURNS TABLE (device_id uuid, tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT d.id, d.tenant_id
  FROM public.devices d
  WHERE d.token_hash = p_token_hash AND d.status IN ('pending', 'active')
$$;
--> statement-breakpoint
CREATE FUNCTION public.auth_session_tenant(p_token_hash bytea)
RETURNS TABLE (session_id uuid, tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT s.id, s.tenant_id
  FROM public.sessions s
  WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > now()
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.auth_outlet_directory() FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.auth_device_tenant(bytea) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.auth_session_tenant(bytea) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.auth_outlet_directory() TO pos_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.auth_device_tenant(bytea) TO pos_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.auth_session_tenant(bytea) TO pos_app;
--> statement-breakpoint

-- 3. An active terminal is bound to a register and an active KDS to a station;
--    tablets and phones to neither.
ALTER TABLE public.devices ADD CONSTRAINT devices_binding_check CHECK (
  status <> 'active'
  OR ((kind = 'terminal') = (register_id IS NOT NULL) AND (kind = 'kds') = (station_id IS NOT NULL))
);
--> statement-breakpoint

-- 4. A device leaving 'active' (revoked) ends every session on it (NFR-06).
CREATE FUNCTION public.revoke_device_sessions()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $$
BEGIN
  UPDATE public.sessions
  SET revoked_at = now(), updated_at = now()
  WHERE device_id = NEW.id AND revoked_at IS NULL;
  RETURN NULL;
END
$$;
--> statement-breakpoint
CREATE TRIGGER devices_revoke_sessions
  AFTER UPDATE OF status ON public.devices
  FOR EACH ROW WHEN (OLD.status = 'active' AND NEW.status <> 'active')
  EXECUTE FUNCTION public.revoke_device_sessions();
--> statement-breakpoint
CREATE INDEX sessions_open_device_idx ON public.sessions (device_id) WHERE revoked_at IS NULL;
--> statement-breakpoint
CREATE INDEX approvals_requested_idx ON public.approvals (requested_by, created_at);
