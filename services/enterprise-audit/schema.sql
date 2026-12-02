BEGIN;
CREATE SCHEMA IF NOT EXISTS audit;
CREATE TABLE IF NOT EXISTS audit.event (
  tenant text NOT NULL, event text NOT NULL, actor text NOT NULL,
  thread text NOT NULL, turn_ref text NOT NULL, request_id text,
  kind text NOT NULL, seq integer NOT NULL CHECK (seq >= 0),
  occurred_at timestamptz NOT NULL, expires_at timestamptz NOT NULL,
  metadata jsonb NOT NULL, digest text NOT NULL,
  PRIMARY KEY (tenant, event), UNIQUE (tenant, request_id, seq)
);
CREATE INDEX IF NOT EXISTS audit_conversation ON audit.event (tenant, thread, occurred_at);
CREATE INDEX IF NOT EXISTS audit_event_time ON audit.event (occurred_at);
CREATE TABLE IF NOT EXISTS audit.conflict (
  tenant text NOT NULL, event text NOT NULL, digest text NOT NULL,
  detected_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY (tenant,event,digest),
  FOREIGN KEY (tenant,event) REFERENCES audit.event ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS audit.payload (
  tenant text NOT NULL, event text NOT NULL, nonce bytea NOT NULL,
  tag bytea NOT NULL, ciphertext bytea NOT NULL, expires_at timestamptz NOT NULL,
  PRIMARY KEY (tenant, event),
  FOREIGN KEY (tenant, event) REFERENCES audit.event ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS audit_payload_expiry ON audit.payload (expires_at);
CREATE TABLE IF NOT EXISTS audit.investigator (login name NOT NULL, tenant text NOT NULL, PRIMARY KEY (login,tenant));
CREATE TABLE IF NOT EXISTS audit.access (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, tx xid8 NOT NULL DEFAULT pg_current_xact_id(),
  tenant text NOT NULL, investigator text NOT NULL DEFAULT session_user,
  reason text NOT NULL, thread text NOT NULL, accessed_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE audit.event ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit.payload ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit.conflict ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit.access ENABLE ROW LEVEL SECURITY;
-- Bind the tenant in the trusted application transaction. Use separate non-owner roles.
DO $$
DECLARE tab text;
BEGIN
  FOREACH tab IN ARRAY ARRAY['event','payload','access','conflict'] LOOP
    IF NOT EXISTS (SELECT FROM pg_policies WHERE schemaname='audit' AND tablename=tab AND policyname='tenant_scope') THEN
      EXECUTE format('CREATE POLICY tenant_scope ON audit.%I USING (tenant = current_setting(''audit.tenant'', true)) WITH CHECK (tenant = current_setting(''audit.tenant'', true))', tab);
    END IF;
  END LOOP;
END $$;
-- Grant investigators EXECUTE on these two functions only. The schema owner
-- must be separate from the consumer and investigator login roles.
CREATE OR REPLACE FUNCTION audit.start_read(t text, th text, why text) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE ticket bigint;
BEGIN
  IF nullif(trim(why),'') IS NULL OR NOT EXISTS
    (SELECT FROM audit.investigator WHERE login=session_user AND tenant=t)
    THEN RAISE EXCEPTION 'unauthorized audit read'; END IF;
  INSERT INTO audit.access(tenant,thread,reason) VALUES(t,th,why) RETURNING id INTO ticket;
  RETURN ticket;
END $$;
CREATE OR REPLACE FUNCTION audit.fetch_read(ticket bigint)
RETURNS TABLE(metadata jsonb,digest text,nonce bytea,tag bytea,ciphertext bytea)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT e.metadata,e.digest,p.nonce,p.tag,p.ciphertext FROM audit.access a
  JOIN audit.investigator g ON g.login=session_user AND g.tenant=a.tenant
  JOIN audit.event e ON e.tenant=a.tenant AND e.thread=a.thread
  LEFT JOIN audit.payload p ON p.tenant=e.tenant AND p.event=e.event AND p.expires_at>now()
  WHERE a.id=ticket AND a.investigator=session_user AND a.tx<>pg_current_xact_id()
    AND a.accessed_at>now()-interval '1 minute'
  ORDER BY e.occurred_at,e.request_id,e.seq
$$;
REVOKE ALL ON FUNCTION audit.start_read(text,text,text), audit.fetch_read(bigint) FROM PUBLIC;
COMMIT;
