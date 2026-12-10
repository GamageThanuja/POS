CREATE TABLE "bo_sessions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" "bytea" NOT NULL,
	"csrf_hash" "bytea" NOT NULL,
	"last_seen_at" timestamp with time zone DEFAULT now() NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid
);
--> statement-breakpoint
CREATE TABLE "qr_orders" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"outlet_id" uuid NOT NULL,
	"table_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"status" text NOT NULL,
	"lines" jsonb NOT NULL,
	"preview_minor" bigint NOT NULL,
	"guest_note" text,
	"reject_reason" text,
	"decided_by" uuid,
	"decided_at" timestamp with time zone,
	"round_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "qr_orders_status_check" CHECK ("qr_orders"."status" in ('pending', 'queued', 'sent', 'rejected')),
	CONSTRAINT "qr_orders_lines_check" CHECK (jsonb_typeof("qr_orders"."lines") = 'array'),
	CONSTRAINT "qr_orders_note_check" CHECK ("qr_orders"."guest_note" is null or length("qr_orders"."guest_note") <= 200),
	CONSTRAINT "qr_orders_reject_check" CHECK (("qr_orders"."status" = 'rejected') = ("qr_orders"."reject_reason" is not null)),
	CONSTRAINT "qr_orders_sent_check" CHECK (("qr_orders"."status" = 'sent') = ("qr_orders"."round_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "table_calls" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"outlet_id" uuid NOT NULL,
	"table_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"done_by" uuid,
	"done_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	CONSTRAINT "table_calls_kind_check" CHECK ("table_calls"."kind" in ('waiter', 'bill'))
);
--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "password_failures" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "password_locked_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "dining_tables" ADD COLUMN "qr_token_version" integer DEFAULT 1 NOT NULL;--> statement-breakpoint
ALTER TABLE "order_rounds" ADD COLUMN "source" text DEFAULT 'staff' NOT NULL;--> statement-breakpoint
ALTER TABLE "bo_sessions" ADD CONSTRAINT "bo_sessions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "bo_sessions" ADD CONSTRAINT "bo_sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qr_orders" ADD CONSTRAINT "qr_orders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qr_orders" ADD CONSTRAINT "qr_orders_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qr_orders" ADD CONSTRAINT "qr_orders_table_id_dining_tables_id_fk" FOREIGN KEY ("table_id") REFERENCES "public"."dining_tables"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qr_orders" ADD CONSTRAINT "qr_orders_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qr_orders" ADD CONSTRAINT "qr_orders_decided_by_users_id_fk" FOREIGN KEY ("decided_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "qr_orders" ADD CONSTRAINT "qr_orders_round_id_order_rounds_id_fk" FOREIGN KEY ("round_id") REFERENCES "public"."order_rounds"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_calls" ADD CONSTRAINT "table_calls_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_calls" ADD CONSTRAINT "table_calls_outlet_id_outlets_id_fk" FOREIGN KEY ("outlet_id") REFERENCES "public"."outlets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_calls" ADD CONSTRAINT "table_calls_table_id_dining_tables_id_fk" FOREIGN KEY ("table_id") REFERENCES "public"."dining_tables"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_calls" ADD CONSTRAINT "table_calls_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "table_calls" ADD CONSTRAINT "table_calls_done_by_users_id_fk" FOREIGN KEY ("done_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "bo_sessions_token_uq" ON "bo_sessions" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "bo_sessions_user_idx" ON "bo_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "qr_orders_open_idx" ON "qr_orders" USING btree ("outlet_id","status") WHERE "qr_orders"."status" in ('pending', 'queued');--> statement-breakpoint
CREATE INDEX "qr_orders_order_idx" ON "qr_orders" USING btree ("order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "table_calls_open_uq" ON "table_calls" USING btree ("table_id","kind") WHERE "table_calls"."done_at" is null;--> statement-breakpoint
ALTER TABLE "order_rounds" ADD CONSTRAINT "order_rounds_source_check" CHECK ("order_rounds"."source" in ('staff', 'qr'));--> statement-breakpoint
-- QR ordering and the back-office login (docs/plans/P2-QR.md). Runs as pos_owner;
-- bootstrap has created pos_guest. Hand-written from here on.

-- 1. Row level security on the new tables, like 0002. qr_orders and table_calls are
--    FORCEd. bo_sessions is not: its token lookup runs before the tenant is known,
--    through auth_bo_session_tenant() below (like sessions in 0006).
ALTER TABLE public.qr_orders ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.qr_orders FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON public.qr_orders USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
--> statement-breakpoint
ALTER TABLE public.table_calls ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.table_calls FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON public.table_calls USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
--> statement-breakpoint
ALTER TABLE public.bo_sessions ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON public.bo_sessions USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
--> statement-breakpoint

-- 2. Tenant-scoped foreign keys (0005): FK checks bypass RLS.
ALTER TABLE public.qr_orders ADD CONSTRAINT qr_orders_tenant_id_uq UNIQUE (tenant_id, id);
--> statement-breakpoint
ALTER TABLE public.table_calls ADD CONSTRAINT table_calls_tenant_id_uq UNIQUE (tenant_id, id);
--> statement-breakpoint
ALTER TABLE public.bo_sessions ADD CONSTRAINT bo_sessions_tenant_id_uq UNIQUE (tenant_id, id);
--> statement-breakpoint
ALTER TABLE public.qr_orders ADD CONSTRAINT qr_orders_outlet_id_tfk FOREIGN KEY (tenant_id, outlet_id) REFERENCES public.outlets (tenant_id, id);
--> statement-breakpoint
ALTER TABLE public.qr_orders ADD CONSTRAINT qr_orders_table_id_tfk FOREIGN KEY (tenant_id, table_id) REFERENCES public.dining_tables (tenant_id, id);
--> statement-breakpoint
ALTER TABLE public.qr_orders ADD CONSTRAINT qr_orders_order_id_tfk FOREIGN KEY (tenant_id, order_id) REFERENCES public.orders (tenant_id, id);
--> statement-breakpoint
ALTER TABLE public.qr_orders ADD CONSTRAINT qr_orders_decided_by_tfk FOREIGN KEY (tenant_id, decided_by) REFERENCES public.users (tenant_id, id);
--> statement-breakpoint
ALTER TABLE public.qr_orders ADD CONSTRAINT qr_orders_round_id_tfk FOREIGN KEY (tenant_id, round_id) REFERENCES public.order_rounds (tenant_id, id);
--> statement-breakpoint
ALTER TABLE public.table_calls ADD CONSTRAINT table_calls_outlet_id_tfk FOREIGN KEY (tenant_id, outlet_id) REFERENCES public.outlets (tenant_id, id);
--> statement-breakpoint
ALTER TABLE public.table_calls ADD CONSTRAINT table_calls_table_id_tfk FOREIGN KEY (tenant_id, table_id) REFERENCES public.dining_tables (tenant_id, id);
--> statement-breakpoint
ALTER TABLE public.table_calls ADD CONSTRAINT table_calls_order_id_tfk FOREIGN KEY (tenant_id, order_id) REFERENCES public.orders (tenant_id, id);
--> statement-breakpoint
ALTER TABLE public.table_calls ADD CONSTRAINT table_calls_done_by_tfk FOREIGN KEY (tenant_id, done_by) REFERENCES public.users (tenant_id, id);
--> statement-breakpoint
ALTER TABLE public.bo_sessions ADD CONSTRAINT bo_sessions_user_id_tfk FOREIGN KEY (tenant_id, user_id) REFERENCES public.users (tenant_id, id);
--> statement-breakpoint

-- 3. Realtime: a new QR order or call (and its outcome) refreshes the POS screens.
CREATE TRIGGER qr_orders_notify AFTER INSERT OR UPDATE ON public.qr_orders
  FOR EACH ROW EXECUTE FUNCTION public.app_notify_event('qr.updated');
--> statement-breakpoint
CREATE TRIGGER table_calls_notify AFTER INSERT OR UPDATE ON public.table_calls
  FOR EACH ROW EXECUTE FUNCTION public.app_notify_event('qr.updated');
--> statement-breakpoint

-- 4. Back-office resolvers (decision B1). Each returns ids only. Users are FORCEd,
--    so the email lookup sets app.tenant_id for each tenant (outlets is not FORCEd)
--    and puts the caller's value back afterwards.
CREATE FUNCTION public.auth_bo_user(p_email text)
RETURNS TABLE (user_id uuid, tenant_id uuid)
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  t uuid;
  prev text := coalesce(current_setting('app.tenant_id', true), '');
BEGIN
  FOR t IN SELECT DISTINCT o.tenant_id FROM public.outlets o LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    RETURN QUERY
      SELECT u.id, u.tenant_id FROM public.users u
      WHERE lower(u.email) = lower(p_email) AND u.password_hash IS NOT NULL;
  END LOOP;
  PERFORM set_config('app.tenant_id', prev, true);
END $$;
--> statement-breakpoint
CREATE FUNCTION public.auth_bo_session_tenant(p_token_hash bytea)
RETURNS TABLE (session_id uuid, tenant_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT s.id, s.tenant_id
  FROM public.bo_sessions s
  WHERE s.token_hash = p_token_hash AND s.revoked_at IS NULL AND s.expires_at > now()
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.auth_bo_user(text) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.auth_bo_session_tenant(bytea) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.auth_bo_user(text) TO pos_app;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.auth_bo_session_tenant(bytea) TO pos_app;
--> statement-breakpoint

-- 5. The guest role (decision D1). It reads the menu, its own table and that
--    table's current order, and may only add QR orders and table calls. It has no
--    access to users, sessions, devices, approvals, audit, bills, payments, cash,
--    the ledger or settings. The guest app sets app.guest_table_id and
--    app.guest_order_id per transaction next to app.tenant_id; the RESTRICTIVE
--    policies below narrow every order row it can see to that one order.
CREATE FUNCTION public.app_guest_table_id()
RETURNS uuid LANGUAGE sql STABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT NULLIF(current_setting('app.guest_table_id', true), '')::uuid
$$;
--> statement-breakpoint
CREATE FUNCTION public.app_guest_order_id()
RETURNS uuid LANGUAGE sql STABLE PARALLEL SAFE SET search_path = pg_catalog AS $$
  SELECT NULLIF(current_setting('app.guest_order_id', true), '')::uuid
$$;
--> statement-breakpoint
-- A table's tenant, found from the id inside a verified QR token. dining_tables is
-- FORCEd, so it looks per tenant like auth_bo_user().
CREATE FUNCTION public.guest_table_tenant(p_table_id uuid)
RETURNS uuid
LANGUAGE plpgsql VOLATILE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  t uuid;
  found uuid;
  prev text := coalesce(current_setting('app.tenant_id', true), '');
BEGIN
  FOR t IN SELECT DISTINCT o.tenant_id FROM public.outlets o LOOP
    PERFORM set_config('app.tenant_id', t::text, true);
    SELECT d.tenant_id INTO found FROM public.dining_tables d WHERE d.id = p_table_id;
    EXIT WHEN found IS NOT NULL;
  END LOOP;
  PERFORM set_config('app.tenant_id', prev, true);
  RETURN found;
END $$;
--> statement-breakpoint
-- The only settings a guest may read: the feature switches and the QR options.
CREATE FUNCTION public.guest_setting(p_outlet_id uuid, p_key text)
RETURNS jsonb
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT s.value FROM public.settings s
  WHERE p_key IN ('features', 'qr') AND s.outlet_id = p_outlet_id AND s.key = p_key
    AND s.effective_from <= now()
  ORDER BY s.effective_from DESC LIMIT 1
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.guest_table_tenant(uuid) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.guest_setting(uuid, text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.guest_table_tenant(uuid) TO pos_guest;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.guest_setting(uuid, text) TO pos_guest;
--> statement-breakpoint
GRANT SELECT ON public.menu_categories, public.menu_items, public.addon_groups, public.addon_options,
  public.menu_item_addon_groups, public.item_availability, public.price_lists, public.price_list_items
  TO pos_guest;
--> statement-breakpoint
GRANT SELECT (id, tenant_id, name, archived_at) ON public.outlets TO pos_guest;
--> statement-breakpoint
GRANT SELECT (id, tenant_id, outlet_id, name, qr_enabled, qr_token_version, status, current_order_id, archived_at)
  ON public.dining_tables TO pos_guest;
--> statement-breakpoint
GRANT SELECT (id, tenant_id, outlet_id, number, type, status, table_id, price_list_id) ON public.orders TO pos_guest;
--> statement-breakpoint
GRANT SELECT (id, tenant_id, order_id, round_id, item_id, parent_line_id, name, quantity, unit_price_minor,
  status, note, sort, created_at) ON public.order_lines TO pos_guest;
--> statement-breakpoint
GRANT SELECT (id, tenant_id, line_id, name, price_minor) ON public.order_line_addons TO pos_guest;
--> statement-breakpoint
GRANT SELECT (id, tenant_id, kind, status) ON public.kitchen_tickets TO pos_guest;
--> statement-breakpoint
GRANT SELECT (id, tenant_id, ticket_id, order_line_id, status, created_at) ON public.kitchen_ticket_lines TO pos_guest;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.qr_orders, public.table_calls TO pos_guest;
--> statement-breakpoint
CREATE POLICY guest_table ON public.dining_tables AS RESTRICTIVE FOR SELECT TO pos_guest
  USING (id = app_guest_table_id());
--> statement-breakpoint
CREATE POLICY guest_order ON public.orders AS RESTRICTIVE FOR SELECT TO pos_guest
  USING (id = app_guest_order_id());
--> statement-breakpoint
CREATE POLICY guest_order ON public.order_lines AS RESTRICTIVE FOR SELECT TO pos_guest
  USING (order_id = app_guest_order_id());
--> statement-breakpoint
CREATE POLICY guest_order ON public.order_line_addons AS RESTRICTIVE FOR SELECT TO pos_guest
  USING (EXISTS (SELECT 1 FROM public.order_lines l WHERE l.id = line_id));
--> statement-breakpoint
CREATE POLICY guest_order ON public.kitchen_ticket_lines AS RESTRICTIVE FOR SELECT TO pos_guest
  USING (EXISTS (SELECT 1 FROM public.order_lines l WHERE l.id = order_line_id));
--> statement-breakpoint
CREATE POLICY guest_order ON public.kitchen_tickets AS RESTRICTIVE FOR SELECT TO pos_guest
  USING (EXISTS (SELECT 1 FROM public.kitchen_ticket_lines k WHERE k.ticket_id = kitchen_tickets.id));
--> statement-breakpoint
CREATE POLICY guest_order ON public.qr_orders AS RESTRICTIVE FOR ALL TO pos_guest
  USING (table_id = app_guest_table_id() AND order_id = app_guest_order_id())
  WITH CHECK (table_id = app_guest_table_id() AND order_id = app_guest_order_id()
              AND status IN ('pending', 'queued') AND decided_by IS NULL AND round_id IS NULL
              AND created_by IS NULL AND updated_by IS NULL);
--> statement-breakpoint
CREATE POLICY guest_order ON public.table_calls AS RESTRICTIVE FOR ALL TO pos_guest
  USING (table_id = app_guest_table_id() AND order_id = app_guest_order_id())
  WITH CHECK (table_id = app_guest_table_id() AND order_id = app_guest_order_id()
              AND done_by IS NULL AND done_at IS NULL);
