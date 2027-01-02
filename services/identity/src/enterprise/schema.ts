// 30 §4.3 PostgreSQL 15+。预算未配置时只检查实际余额。
export const ENTERPRISE_DDL = `
CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, password_hash TEXT);
CREATE TABLE signing_keys (kid TEXT PRIMARY KEY, key_enc TEXT NOT NULL);
CREATE TABLE platform_ops_users (
  otp_enc TEXT NOT NULL, last_counter BIGINT NOT NULL DEFAULT -1,
  id              TEXT PRIMARY KEY,
  email           TEXT NOT NULL UNIQUE,
  password_hash   TEXT NOT NULL,
  ops_role        TEXT NOT NULL CHECK (ops_role IN ('super_ops','sales_ops','finance_ops','support_ops')),
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE tenants (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, authz_version INTEGER NOT NULL DEFAULT 1, default_model TEXT, redlines JSONB NOT NULL DEFAULT '{}', sensitive_enabled BOOLEAN NOT NULL DEFAULT FALSE, protection_enc TEXT,
  kind               TEXT NOT NULL DEFAULT 'company' CHECK (kind IN ('company','personal')),
  owner_user_id      TEXT,
  industry_code      TEXT NOT NULL DEFAULT 'industry.general-psi',
  deploy_mode        TEXT NOT NULL DEFAULT 'saas' CHECK (deploy_mode IN ('saas','private')),
  status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('trial','active','readonly','suspended')),
  seats_limit        INTEGER NOT NULL DEFAULT 10,
  license_expires_at TIMESTAMPTZ,
  business_hub_url   TEXT,
  channel_partner_id TEXT,
  CHECK (seats_limit > 0), FOREIGN KEY(owner_user_id) REFERENCES users(id)
);
CREATE UNIQUE INDEX uq_personal_space ON tenants (owner_user_id) WHERE kind = 'personal';
CREATE TABLE tenant_app_licenses (
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  pack_or_app_id  TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','expired')),
  granted_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at      TIMESTAMPTZ,
  granted_by_ops  TEXT NOT NULL,
  PRIMARY KEY (tenant_id, pack_or_app_id)
);
CREATE TABLE departments (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  name            TEXT NOT NULL,
  parent_id       TEXT REFERENCES departments(id),
  dept_type       TEXT NOT NULL DEFAULT 'dept' CHECK (dept_type IN ('dept','workshop')),
  lead_user_id    TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(tenant_id,id), FOREIGN KEY(tenant_id,parent_id) REFERENCES departments(tenant_id,id),
  UNIQUE NULLS NOT DISTINCT (tenant_id, name, parent_id)
);
CREATE TABLE memberships (
  tenant_id TEXT NOT NULL REFERENCES tenants(id), user_id TEXT NOT NULL REFERENCES users(id), role TEXT NOT NULL CHECK(role IN ('member','admin','boss','finance','dept_lead')), activated BOOLEAN NOT NULL DEFAULT FALSE,
  department_id      TEXT REFERENCES departments(id),
  position_code      TEXT NOT NULL DEFAULT 'general',
  data_scope         TEXT NOT NULL DEFAULT 'self' CHECK (data_scope IN ('all','org','workshop','self')),
  seat_assigned      BOOLEAN NOT NULL DEFAULT FALSE,
  can_view_cost      BOOLEAN NOT NULL DEFAULT FALSE,
  status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','disabled')),
  monthly_credit_cap BIGINT,
  PRIMARY KEY(tenant_id,user_id), FOREIGN KEY(tenant_id,department_id) REFERENCES departments(tenant_id,id)
);
CREATE TABLE position_app_templates (
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  position_code   TEXT NOT NULL,
  app_id          TEXT NOT NULL,
  access_level    TEXT NOT NULL CHECK (access_level IN ('view','operate')),
  PRIMARY KEY (tenant_id, position_code, app_id)
);
CREATE TABLE app_grants (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  scope_type      TEXT NOT NULL CHECK (scope_type IN ('department','user')),
  scope_id        TEXT NOT NULL,
  app_id          TEXT NOT NULL,
  effect          TEXT NOT NULL CHECK (effect IN ('view','operate','deny')),
  updated_by      TEXT NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (tenant_id, scope_type, scope_id, app_id)
);
CREATE TABLE platform_config (singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK(singleton), personal_free BIGINT NOT NULL DEFAULT 0);
INSERT INTO platform_config DEFAULT VALUES;
CREATE TABLE platform_models (
  rounding TEXT NOT NULL CHECK(rounding IN ('ceil','floor','half_up')),
  id              TEXT PRIMARY KEY,
  display_name    TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('text','image','video','tts')),
  provider        TEXT NOT NULL,
  upstream_model  TEXT NOT NULL,
  base_url        TEXT NOT NULL,
  api_key_enc     TEXT NOT NULL,
  enabled         BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE TABLE model_credit_prices (
  model_id        TEXT NOT NULL REFERENCES platform_models(id),
  unit            TEXT NOT NULL CHECK (unit IN ('token_in','token_cached','token_out','image','video_second','tts_char')),
  credits_per_unit NUMERIC(18,8) NOT NULL CHECK (credits_per_unit >= 0),
  effective_from  TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (model_id, unit, effective_from)
);
CREATE TABLE tenant_credit_ledger (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  entry_type      TEXT NOT NULL CHECK (entry_type IN ('grant','topup','adjust','refund')),
  credit_delta    BIGINT NOT NULL,
  paid_amount_fen BIGINT NOT NULL DEFAULT 0,
  ref_no          TEXT NOT NULL UNIQUE,
  operator_id     TEXT NOT NULL,
  remark          TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE tenant_credit_balances (
  tenant_id       TEXT PRIMARY KEY REFERENCES tenants(id),
  available       BIGINT NOT NULL DEFAULT 0 CHECK (available >= 0),
  reserved        BIGINT NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  version         INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE credit_reservations (
  department_id TEXT, prices JSONB NOT NULL, rounding TEXT NOT NULL, estimate JSONB NOT NULL,
  loss_credits BIGINT NOT NULL DEFAULT 0,
  request_id      TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  user_id         TEXT NOT NULL,
  budget_ref      TEXT NOT NULL,
  model_id        TEXT NOT NULL,
  held_credits    BIGINT NOT NULL CHECK (held_credits >= 0),
  settled_credits BIGINT,
  period_month    TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('held','settled','released','unknown')),
  expires_at      TIMESTAMPTZ NOT NULL
);
CREATE TABLE credit_charge_records (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  request_id      TEXT NOT NULL UNIQUE,
  budget_ref      TEXT NOT NULL,
  app_id          TEXT,
  step_label      TEXT NOT NULL DEFAULT 'initial',
  payer_user_id   TEXT NOT NULL,
  department_id   TEXT,
  model_id        TEXT NOT NULL,
  tokens_in       BIGINT NOT NULL DEFAULT 0,
  tokens_out      BIGINT NOT NULL DEFAULT 0,
  credits_used    BIGINT NOT NULL CHECK (credits_used >= 0),
  period_month    TEXT NOT NULL,
  occurred_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX idx_credit_charges_tenant_time ON credit_charge_records (tenant_id, occurred_at DESC);
CREATE INDEX idx_credit_charges_tenant_user ON credit_charge_records (tenant_id, payer_user_id, occurred_at DESC);
CREATE INDEX idx_credit_charges_tenant_ref  ON credit_charge_records (tenant_id, budget_ref, occurred_at ASC);
CREATE TABLE credit_task_totals (
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  budget_ref      TEXT NOT NULL,
  app_id          TEXT,
  credits_used    BIGINT NOT NULL DEFAULT 0,
  credits_reserved BIGINT NOT NULL DEFAULT 0,
  cap_override    BIGINT,
  PRIMARY KEY (tenant_id, budget_ref)
);
CREATE TABLE credit_user_monthly (
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  user_id         TEXT NOT NULL,
  period_month    TEXT NOT NULL,
  credits_used    BIGINT NOT NULL DEFAULT 0,
  credits_reserved BIGINT NOT NULL DEFAULT 0,
  cap_override    BIGINT,
  PRIMARY KEY (tenant_id, user_id, period_month)
);
CREATE TABLE budget_topup_requests (
  period_month TEXT NOT NULL, required_credits BIGINT NOT NULL,
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  budget_ref      TEXT NOT NULL,
  requested_by    TEXT NOT NULL,
  pause_reason    TEXT NOT NULL CHECK (pause_reason IN ('task_cap','member_monthly')),
  requested_credits BIGINT NOT NULL CHECK (requested_credits > 0),
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  decided_by      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  decided_at      TIMESTAMPTZ
);
CREATE TABLE tenant_budget_policies (
  tenant_id               TEXT PRIMARY KEY REFERENCES tenants(id),
  monthly_credit_budget   BIGINT,
  single_task_credit_cap  BIGINT,
  low_balance_warn_line   BIGINT,
  allow_cost_to_model     BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE TABLE app_access_requests (
  id              TEXT PRIMARY KEY,
  tenant_id       TEXT NOT NULL REFERENCES tenants(id),
  user_id         TEXT NOT NULL,
  app_id          TEXT NOT NULL,
  requested_level TEXT NOT NULL CHECK (requested_level IN ('view','operate')),
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reviewed_by     TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at     TIMESTAMPTZ
);
CREATE TABLE invitations (reset BOOLEAN NOT NULL DEFAULT FALSE, digest TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  tenant_id TEXT REFERENCES tenants(id), expires_at TIMESTAMPTZ NOT NULL);
CREATE TABLE devices (digest TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, device_id TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL, challenge TEXT, redirect_uri TEXT,
  FOREIGN KEY(tenant_id,user_id) REFERENCES memberships(tenant_id,user_id));
CREATE TABLE credit_pauses (tenant_id TEXT NOT NULL, user_id TEXT NOT NULL, budget_ref TEXT NOT NULL,
  period_month TEXT NOT NULL, reason TEXT NOT NULL, required_credits BIGINT NOT NULL, PRIMARY KEY(tenant_id,user_id,budget_ref));
CREATE TABLE sensitive_counts(tenant_id TEXT REFERENCES tenants(id),day DATE,version INTEGER,category TEXT,action TEXT,hits BIGINT NOT NULL,PRIMARY KEY(tenant_id,day,version,category,action));
CREATE TABLE media_charges(digest TEXT PRIMARY KEY,tenant_id TEXT NOT NULL,user_id TEXT NOT NULL,model_id TEXT NOT NULL,request_id TEXT NOT NULL REFERENCES credit_reservations(request_id),seconds INTEGER NOT NULL);
CREATE TABLE approval_audit (request_id TEXT PRIMARY KEY, operator_id TEXT NOT NULL, credits BIGINT NOT NULL, occurred_at TIMESTAMPTZ DEFAULT NOW());
CREATE UNIQUE INDEX pending_access ON app_access_requests(tenant_id,user_id,app_id) WHERE status='pending';
CREATE UNIQUE INDEX pending_budget ON budget_topup_requests(tenant_id,requested_by,budget_ref) WHERE status='pending';
CREATE INDEX active_holds ON credit_reservations(expires_at) WHERE status IN ('held','unknown');
`;

export const GOVERNANCE_DDL = `
alter table tenants add column arrears boolean not null default false;
create table channel_partners(id text primary key,name text unique not null,region text not null,contact text not null,enabled boolean not null);
alter table platform_config add column block_sharing boolean not null default false, add column managed_hooks boolean not null default false,add column default_model text references platform_models(id);
alter table devices add column issued_at timestamptz not null default now();
create table data_policy_matrix(tenant_id text primary key references tenants(id),matrix_version integer not null,settings jsonb not null);
create table external_grants(id text primary key,tenant_id text not null references tenants(id),partner_name text not null,scope text not null,expires_at timestamptz not null,revoked_at timestamptz,created_by text not null,created_at timestamptz not null default now());
create table tenant_models(tenant_id text not null references tenants(id),model_id text not null references platform_models(id),endpoint text not null,upstream text not null,api_key_enc text not null,primary key(tenant_id,model_id));
create table tenant_sources(id text primary key,tenant_id text not null references tenants(id),name text not null,endpoint text not null,verification_key text not null,enabled boolean not null,unique(tenant_id,endpoint));
create table tenant_backups(id text primary key,tenant_id text not null references tenants(id),settings jsonb not null,created_by text not null,created_at timestamptz not null default now());
create table handovers(id text primary key,tenant_id text not null references tenants(id),previous_id text not null,next_id text not null,actor text not null,reason text not null,created_at timestamptz not null default now(),completed_at timestamptz,foreign key(tenant_id,previous_id) references memberships(tenant_id,user_id),foreign key(tenant_id,next_id) references memberships(tenant_id,user_id));
create unique index handover_pending on handovers(tenant_id,previous_id) where completed_at is null;
create table admin_audit_diffs(id bigint generated always as identity primary key,scope text not null,tenant_id text,actor_id text not null,action text not null,before_values jsonb,after_values jsonb,created_at timestamptz not null default clock_timestamp());
create index tenant_events on admin_audit_diffs(scope,tenant_id,created_at);
-- 列白名单，禁止记录口令、模型密钥、设备凭据、敏感词表或公司业务数据。
create function record_admin_change() returns trigger language plpgsql as $$
declare a text:=current_setting('ew.actor',true); s text:=current_setting('ew.scope',true); k text; b jsonb:='{}'; n jsonb:='{}';
begin
 if coalesce(a,'')='' then return null; end if;
 foreach k in array TG_ARGV loop
 if (to_jsonb(old)->k) is distinct from (to_jsonb(new)->k) or k in ('id','user_id','scope_id','model_id','app_id','device_id','position_code') then
 if TG_OP<>'INSERT' then b:=b||jsonb_build_object(k,to_jsonb(old)->k); end if;
 if TG_OP<>'DELETE' then n:=n||jsonb_build_object(k,to_jsonb(new)->k); end if;
 end if;
 end loop;
 if b<>n or TG_TABLE_NAME in ('platform_models','tenant_sources','tenant_models') or current_setting('ew.action',true)='data-protection' then
 insert into admin_audit_diffs(scope,tenant_id,actor_id,action,before_values,after_values)
 values(s,nullif(current_setting('ew.company',true),''),a,current_setting('ew.action',true)||' · '||TG_TABLE_NAME,b,n);
 end if;
 return null;
end $$;
${Object.entries({
  tenants:
    'id name default_model redlines sensitive_enabled seats_limit license_expires_at status arrears channel_partner_id',
  tenant_budget_policies:
    'monthly_credit_budget single_task_credit_cap low_balance_warn_line allow_cost_to_model',
  tenant_app_licenses: 'pack_or_app_id status expires_at',
  memberships:
    'user_id member_name role status department_id position_code data_scope seat_assigned can_view_cost monthly_credit_cap',
  departments: 'id name parent_id lead_user_id dept_type',
  devices: 'device_id user_id',
  position_app_templates: 'position_code app_id access_level',
  app_grants: 'scope_id app_id effect',
  app_access_requests: 'id status',
  budget_topup_requests: 'id status requested_credits',
  platform_config: 'personal_free default_model managed_hooks block_sharing',
  platform_models: 'id display_name kind provider upstream_model enabled rounding',
  model_credit_prices: 'model_id unit credits_per_unit effective_from',
  tenant_credit_ledger: 'id tenant_id entry_type credit_delta paid_amount_fen ref_no',
  channel_partners: 'id name region contact enabled',
  data_policy_matrix: 'matrix_version settings',
  external_grants: 'id partner_name scope expires_at revoked_at',
  tenant_models: 'model_id upstream',
  tenant_sources: 'id name enabled',
  tenant_backups: 'id created_at',
  handovers: 'id previous_id next_id completed_at',
})
  .map(
    ([table, fields]) =>
      `create trigger log_changes after insert or update or delete on ${table} for each row execute function record_admin_change('${fields.split(' ').join("','")}');`,
  )
  .join('\n')}
`;

export const ACCOUNT_DDL = `alter table users add column warn_opt_out boolean not null default false,add column warned_month text;
      create table account_sessions(digest text primary key,user_id text not null references users(id),expires_at timestamptz not null);
      create index account_sessions_user on account_sessions(user_id);`;

export const SMS_DDL = `
ALTER TABLE users ALTER COLUMN email DROP NOT NULL,
 ADD COLUMN phone_enc text, ADD COLUMN phone_lookup text UNIQUE,
 ADD COLUMN phone_verified_at timestamptz, ADD COLUMN phone_mask text,
 ADD COLUMN min_token_iat bigint NOT NULL DEFAULT 0,
 ADD COLUMN phone_risk boolean NOT NULL DEFAULT false,
 ADD CONSTRAINT user_contact CHECK (email IS NOT NULL OR phone_lookup IS NOT NULL);
ALTER TABLE platform_ops_users ADD COLUMN phone_enc text, ADD COLUMN phone_lookup text UNIQUE,
 ADD COLUMN phone_verified_at timestamptz, ADD COLUMN phone_mask text;
ALTER TABLE devices ADD COLUMN sms_only boolean NOT NULL DEFAULT false, ADD COLUMN console_login boolean NOT NULL DEFAULT false;
ALTER TABLE invitations ADD COLUMN id text NOT NULL UNIQUE DEFAULT gen_random_uuid()::text,
 ADD COLUMN channel text NOT NULL DEFAULT 'email', ADD COLUMN first_admin boolean NOT NULL DEFAULT false,
 ADD COLUMN state text NOT NULL DEFAULT 'pending', ADD COLUMN generation int NOT NULL DEFAULT 1,
 ADD COLUMN optional_contact_enc text, ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
UPDATE invitations i SET first_admin=true FROM memberships m WHERE i.tenant_id=m.tenant_id AND m.user_id=i.user_id AND m.role='admin' AND NOT EXISTS(SELECT 1 FROM memberships a WHERE a.tenant_id=m.tenant_id AND a.activated);
CREATE UNIQUE INDEX pending_invitation ON invitations(tenant_id,user_id) WHERE state='pending' AND tenant_id IS NOT NULL;
CREATE TABLE invitation_requests(scope text, request_key text, fingerprint text NOT NULL, tenant_id text NOT NULL, invitation_id text NOT NULL, PRIMARY KEY(scope,request_key));
CREATE TABLE sms_challenges(
 id text PRIMARY KEY, purpose text NOT NULL, realm text NOT NULL, phone_lookup text NOT NULL,
 session_hash text NOT NULL, subject text, binding jsonb NOT NULL, verifier text,
 expires_at timestamptz NOT NULL, attempts int NOT NULL DEFAULT 0, consumed_at timestamptz,
 proof_hash text UNIQUE);
CREATE INDEX challenge_target ON sms_challenges(phone_lookup,purpose);
CREATE INDEX challenge_expiry ON sms_challenges(expires_at);
CREATE TABLE ops_login_challenges(
 id text PRIMARY KEY, actor text NOT NULL, role text NOT NULL, session_hash text NOT NULL,
 phone_lookup text, expires_at timestamptz NOT NULL, attempts int NOT NULL DEFAULT 0);
CREATE TABLE sms_deliveries(
 id text PRIMARY KEY, invitation_id text, generation int, challenge_id text UNIQUE,
 template text NOT NULL, state text NOT NULL DEFAULT 'pending', biz_id text,
 created_at timestamptz NOT NULL DEFAULT now(),accepted_at timestamptz,error_class text,
 UNIQUE(invitation_id,generation));
CREATE TABLE sms_limits(bucket text NOT NULL, at_time timestamptz NOT NULL DEFAULT clock_timestamp());
CREATE INDEX sms_window ON sms_limits(bucket,at_time);
`;
