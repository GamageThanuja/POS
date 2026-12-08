-- The balance trigger fires on journal_entries and journal_lines. PL/pgSQL resolves
-- NEW.<field> for both branches of a CASE, so read the entry id through jsonb instead.
CREATE OR REPLACE FUNCTION public.app_check_journal_balance()
RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_catalog AS $$
DECLARE
  r jsonb := to_jsonb(NEW);
  entry uuid := CASE WHEN TG_TABLE_NAME = 'journal_entries' THEN (r->>'id')::uuid ELSE (r->>'entry_id')::uuid END;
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
