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
ALTER TABLE audit.access ADD COLUMN IF NOT EXISTS web_actor text;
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
  WHERE a.id=ticket AND a.web_actor IS NULL AND a.investigator=session_user AND a.tx<>pg_current_xact_id()
    AND a.accessed_at>now()-interval '1 minute'
  ORDER BY e.occurred_at,e.request_id,e.seq
$$;
REVOKE ALL ON FUNCTION audit.start_read(text,text,text), audit.fetch_read(bigint) FROM PUBLIC;
-- Independent from CLI privileges. The service login cannot read tables directly.
CREATE TABLE IF NOT EXISTS audit.web_investigator (
  login name NOT NULL, tenant text NOT NULL, user_id text NOT NULL,
  PRIMARY KEY (login,tenant,user_id)
);
ALTER TABLE audit.access ADD COLUMN IF NOT EXISTS submission text;
ALTER TABLE audit.access ADD COLUMN IF NOT EXISTS purpose text;
CREATE INDEX IF NOT EXISTS audit_submissions ON audit.event (tenant,occurred_at DESC,event DESC)
  WHERE kind='user.submitted';
CREATE INDEX IF NOT EXISTS audit_member_submissions ON audit.event (tenant,actor,occurred_at DESC,event DESC)
  WHERE kind='user.submitted';

CREATE INDEX IF NOT EXISTS audit_turn_events ON audit.event (tenant,thread,actor,turn_ref);
CREATE INDEX IF NOT EXISTS audit_access_history ON audit.access (tenant,web_actor,id DESC)
  WHERE web_actor IS NOT NULL;
CREATE INDEX IF NOT EXISTS audit_access_source ON audit.access (tenant,web_actor,submission)
  WHERE purpose='read';

-- Search only the index. Bound the page before checking the request sequences.
CREATE OR REPLACE FUNCTION audit.web_page(t text, who text, member_id text, th text,
  since_time timestamptz, until_time timestamptz, cursor_time timestamptz, cursor_id text)
RETURNS TABLE(id text,actor text,thread text,turn text,at timestamptz,expired boolean,status text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM audit.web_investigator WHERE login=session_user AND tenant=t AND user_id=who)
    THEN RAISE insufficient_privilege; END IF;
  RETURN QUERY WITH page AS MATERIALIZED (
    SELECT e.event,e.actor,e.thread,e.turn_ref,e.occurred_at,e.expires_at,e.metadata->>'device' AS device
    FROM audit.event e WHERE e.tenant=t AND e.kind='user.submitted'
    AND (member_id IS NULL OR e.actor=member_id) AND (th IS NULL OR e.thread=th)
    AND (since_time IS NULL OR e.occurred_at>=since_time)
    AND (until_time IS NULL OR e.occurred_at<until_time)
    AND (cursor_time IS NULL OR (e.occurred_at,e.event)<(cursor_time,cursor_id))
    ORDER BY e.occurred_at DESC,e.event DESC LIMIT 21
  )
  SELECT s.event,s.actor,s.thread,s.turn_ref,s.occurred_at,s.expires_at<=now(),
    CASE WHEN s.expires_at<=now() THEN 'expired'
         WHEN calls.complete THEN 'archived'
         WHEN coalesce(calls.latest,s.occurred_at)>now()-interval '5 minutes' THEN 'archiving'
         ELSE 'unknown' END
  FROM page s
  LEFT JOIN LATERAL (
    SELECT bool_and(q.intact) AS complete, max(q.latest) AS latest
    FROM (
      SELECT bool_or(e.kind='model.started' AND e.seq=0) AND bool_or(e.kind='model.ended')
             AND count(*)=max(e.seq)::bigint+1 AS intact, max(e.occurred_at) AS latest
      FROM audit.event e
      WHERE e.tenant=t AND e.actor=s.actor AND e.thread=s.thread AND e.turn_ref=s.turn_ref
        AND e.metadata->>'device'=s.device AND e.request_id IS NOT NULL
      GROUP BY e.request_id
    ) q
  ) calls ON s.expires_at>now()
  ORDER BY s.occurred_at DESC,s.event DESC;
END $$;

CREATE OR REPLACE FUNCTION audit.web_history(t text, who text, before_id bigint)
RETURNS TABLE(id text,at timestamptz,purpose text,thread text,turn text,reason text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT FROM audit.web_investigator WHERE login=session_user AND tenant=t AND user_id=who)
    THEN RAISE insufficient_privilege; END IF;
  RETURN QUERY
    SELECT a.id::text,a.accessed_at,a.purpose,a.thread,e.turn_ref,a.reason
    FROM audit.access a
    LEFT JOIN audit.event e ON e.tenant=a.tenant AND e.event=a.submission
    WHERE a.tenant=t AND a.web_actor=who AND a.purpose IN ('read','extract')
      AND (before_id IS NULL OR a.id<before_id)
    ORDER BY a.id DESC LIMIT 21;
END $$;

CREATE OR REPLACE FUNCTION audit.web_start(t text, who text, submission_id text, why text, action text)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE ticket bigint;
BEGIN
  IF action NOT IN ('read','extract') OR nullif(trim(why),'') IS NULL OR length(why)>500 OR NOT EXISTS
    (SELECT FROM audit.web_investigator WHERE login=session_user AND tenant=t AND user_id=who)
    THEN RAISE insufficient_privilege; END IF;
  INSERT INTO audit.access(tenant,thread,web_actor,submission,reason,purpose)
    SELECT t,e.thread,who,e.event,why,action FROM audit.event e
    WHERE e.tenant=t AND e.event=submission_id AND e.kind='user.submitted'
      AND (action='read' OR (e.expires_at>now() AND EXISTS (
        SELECT FROM audit.access a WHERE a.tenant=t AND a.web_actor=who
          AND a.submission=submission_id AND a.purpose='read' AND a.tx<>pg_current_xact_id()
      )))
    RETURNING id INTO ticket;
  RETURN ticket;
END $$;

CREATE OR REPLACE FUNCTION audit.web_fetch(t text, who text, ticket bigint)
RETURNS TABLE(metadata jsonb,digest text,nonce bytea,tag bytea,ciphertext bytea)
LANGUAGE sql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT e.metadata,e.digest,p.nonce,p.tag,p.ciphertext
  FROM audit.access a
  JOIN audit.web_investigator g ON g.login=session_user AND g.tenant=a.tenant AND g.user_id=a.web_actor
  JOIN audit.event s ON s.tenant=a.tenant AND s.event=a.submission
  JOIN audit.event e ON e.tenant=s.tenant AND e.thread=s.thread AND e.turn_ref=s.turn_ref
    AND e.actor=s.actor AND e.metadata->>'device'=s.metadata->>'device'
  LEFT JOIN audit.payload p ON p.tenant=e.tenant AND p.event=e.event AND p.expires_at>now() AND e.expires_at>now()
  WHERE a.tenant=t AND a.purpose='read' AND a.web_actor=who AND a.id=ticket AND a.investigator=session_user
    AND a.tx<>pg_current_xact_id() AND a.accessed_at>now()-interval '1 minute'
  ORDER BY e.occurred_at,e.request_id,e.seq,e.event LIMIT 10001
$$;
REVOKE ALL ON FUNCTION audit.web_page(text,text,text,text,timestamptz,timestamptz,timestamptz,text),
  audit.web_history(text,text,bigint),audit.web_start(text,text,text,text,text),audit.web_fetch(text,text,bigint) FROM PUBLIC;
COMMIT;
