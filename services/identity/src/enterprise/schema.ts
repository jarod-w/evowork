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
