import type { Pool } from 'pg';

// 单据保留核算快照，库存、预占、收发货及往来单独记账。所有关系使用公司复合键。
const tables: Record<string, string> = {
  items: `id text not null,item_type text not null check(item_type in ('sku','material')),item_name text not null,unit text not null,
 item_category text not null, qty_precision smallint not null,pack_size numeric(14,4) not null check(pack_size>0),
 safety_stock numeric(14,4) not null,std_cost numeric(18,6),last_buy_price numeric(18,6),ext_attrs jsonb not null, primary key(tenant_id,id)`,
  partners: `kind text not null,name text not null,primary key(tenant_id,kind,name)`,
  inventory: `item_id text not null,on_hand_qty numeric(14,4) not null default 0,reserved_qty numeric(14,4) not null default 0,
 cost_fen bigint not null default 0,version int not null default 1,primary key(tenant_id,item_id),
 foreign key(tenant_id,item_id) references biz_items(tenant_id,id),check(on_hand_qty>=reserved_qty and reserved_qty>=0 and cost_fen>=0 and (on_hand_qty>0 or cost_fen=0))`,
  boms: `item_id text not null,version int not null,formula jsonb not null,primary key(tenant_id,item_id,version),foreign key(tenant_id,item_id) references biz_items(tenant_id,id)`,
  documents: `id text not null,kind text not null,origin_user_id text not null,department_id text,source text not null,
 item_id text not null,partner text not null,qty numeric(14,4) not null,fulfilled numeric(14,4) not null default 0,
 unit_price numeric(18,6) not null,tax_pct numeric(9,6),status text not null,content_version int not null,row_version int not null,
 content_digest text not null,snapshot jsonb not null,parent_id text,approval_digest text,created_at timestamptz not null default clock_timestamp(),
 primary key(tenant_id,id),foreign key(tenant_id,item_id) references biz_items(tenant_id,id),foreign key(tenant_id,parent_id) references biz_documents(tenant_id,id),check(fulfilled between 0 and qty)`,
  revisions: `doc_id text not null,content_version int not null,content_digest text not null,content jsonb not null,primary key(tenant_id,doc_id,content_version),foreign key(tenant_id,doc_id) references biz_documents(tenant_id,id)`,
  approvals: `doc_id text not null,content_version int not null,content_digest text not null,decision text not null,actor text not null,
 created_at timestamptz not null default now(),foreign key(tenant_id,doc_id,content_version) references biz_revisions(tenant_id,doc_id,content_version)`,
  stock_reservations: `requested boolean not null default false,order_id text not null,item_id text not null,kind text not null,required_qty numeric(14,4) not null,
 held_qty numeric(14,4) not null default 0,consumed_qty numeric(14,4) not null default 0,row_version int not null default 1,
 released boolean not null default false,primary key(tenant_id,order_id,item_id),
 foreign key(tenant_id,order_id) references biz_documents(tenant_id,id),foreign key(tenant_id,item_id) references biz_items(tenant_id,id),
 check(held_qty>=0 and consumed_qty>=0 and required_qty>=held_qty+consumed_qty)`,
  fiscal_periods: `period text not null,closed boolean not null default false,primary key(tenant_id,period)`,
  stock_docs: `id text not null,doc_id text,kind text not null,actor text not null,fiscal_period text not null,details jsonb not null,
 created_at timestamptz not null default clock_timestamp(),primary key(tenant_id,id),
 foreign key(tenant_id,doc_id) references biz_documents(tenant_id,id),foreign key(tenant_id,fiscal_period) references biz_fiscal_periods(tenant_id,period)`,
  inventory_ledger: `id bigint generated always as identity,stock_id text not null,item_id text not null,move_type text not null,qty numeric(14,4) not null,cost_fen bigint not null,
 fiscal_period text not null,primary key(tenant_id,id),foreign key(tenant_id,item_id) references biz_items(tenant_id,id),
 foreign key(tenant_id,stock_id) references biz_stock_docs(tenant_id,id)`,
  subcontract_fees: `stock_id text not null,partner text not null,net_fen bigint not null,primary key(tenant_id,stock_id),foreign key(tenant_id,stock_id) references biz_stock_docs(tenant_id,id)`,
  requests: `id text not null,actor text not null,digest text not null,result jsonb not null,primary key(tenant_id,id)`,
};
for (const kind of ['ar', 'ap'])
  tables[kind] =
    `id text not null,stock_id text,partner text not null,kind text not null,amount_fen bigint not null,net_fen bigint not null,primary key(tenant_id,id),foreign key(tenant_id,stock_id) references biz_stock_docs(tenant_id,id)`;
function createTables(definitions: Record<string, string>) {
  return Object.entries(definitions)
    .map(
      ([name, fields]) => `
create table biz_${name}(tenant_id text not null default current_setting('app.tenant_id'),${fields});
alter table biz_${name} enable row level security;
alter table biz_${name} force row level security;
create policy company on biz_${name} using(tenant_id=current_setting('app.tenant_id',true)) with check(tenant_id=current_setting('app.tenant_id',true));`,
    )
    .join('\n');
}
const ddl =
  createTables(tables) +
  `
create unique index ar_origin on biz_ar(tenant_id,stock_id) where stock_id is not null;
create unique index ap_origin on biz_ap(tenant_id,stock_id) where stock_id is not null;
create index biz_lookup on biz_documents(tenant_id,kind,item_id,created_at);
create index biz_held on biz_stock_reservations(tenant_id,item_id) where not released;
create index biz_history on biz_inventory_ledger(tenant_id,item_id,fiscal_period);
create index biz_decisions on biz_approvals(tenant_id,doc_id);
create function biz_guard_item_category_lock() returns trigger language plpgsql as $$
begin
 if NEW.item_category is distinct from OLD.item_category and exists(select 1 from biz_inventory_ledger where tenant_id=OLD.tenant_id and item_id=OLD.id and qty<0 and left(fiscal_period,4)=to_char(now() at time zone 'UTC','YYYY')) then raise exception 'category locked'; end if;
 return NEW;
end $$;
create trigger trg_item_category_lock before update of item_category on biz_items for each row execute function biz_guard_item_category_lock();`;

export async function migrate(pool: Pool) {
  const c = await pool.connect();
  try {
    await c.query('begin');
    const user = await c.query(
      'select rolsuper,rolbypassrls from pg_roles where rolname=current_user',
    );
    if (user.rows[0].rolsuper || user.rows[0].rolbypassrls)
      throw new Error('业务库禁止使用超级用户或 BYPASSRLS 角色');
    await c.query("select pg_advisory_xact_lock(hashtext('evowork.business.v1'))");
    await c.query('create table if not exists business_migrations(version int primary key)');
    if (!(await c.query('select 1 from business_migrations where version=1')).rowCount) {
      await c.query(ddl);
      await c.query('insert into business_migrations values(1)');
    }
    if (!(await c.query('select 1 from business_migrations where version=2')).rowCount) {
      await c.query(createTables(financeTables) + financeDdl);
      await c.query('insert into business_migrations values(2)');
    }
    await c.query('commit');
  } catch (e) {
    await c.query('rollback');
    throw e;
  } finally {
    c.release();
  }
}

const financeTables = {
  costing_policies: `fiscal_year text not null,item_category text not null,costing_method text not null check(costing_method in ('moving_weighted_avg','fifo','fefo')),locked_at timestamptz,updated_by text not null,primary key(tenant_id,fiscal_year,item_category)`,
  books: `deductible boolean not null default true,primary key(tenant_id)`,
  inventory_cost_layers: `id bigint generated always as identity,item_id text not null,stock_id text,in_time timestamptz not null default clock_timestamp(),expiry_date date,remaining_qty numeric(14,4) not null check(remaining_qty>=0),remaining_cost_fen bigint not null check(remaining_cost_fen>=0),primary key(tenant_id,id),foreign key(tenant_id,item_id) references biz_items(tenant_id,id),foreign key(tenant_id,stock_id) references biz_stock_docs(tenant_id,id)`,
  cash_accounts: `name text not null,opening_fen bigint not null,fiscal_period text not null,actor text not null,primary key(tenant_id,name),foreign key(tenant_id,fiscal_period) references biz_fiscal_periods(tenant_id,period)`,
  cash_flows: `id text not null,account text not null,kind text not null check(kind in ('customer','supplier','subcontractor','expense')),partner text not null,amount_fen bigint not null check(amount_fen<>0),original text,primary key(tenant_id,id),unique(tenant_id,original),foreign key(tenant_id,id) references biz_stock_docs(tenant_id,id),foreign key(tenant_id,original) references biz_cash_flows(tenant_id,id),foreign key(tenant_id,account) references biz_cash_accounts(tenant_id,name)`,
  settlements: `stock_id text not null,cash_flow_id text not null,ar_id text,ap_id text,amount_fen bigint not null check(amount_fen<>0),check((ar_id is null)<>(ap_id is null)),foreign key(tenant_id,stock_id) references biz_stock_docs(tenant_id,id),foreign key(tenant_id,cash_flow_id) references biz_cash_flows(tenant_id,id),foreign key(tenant_id,ar_id) references biz_ar(tenant_id,id),foreign key(tenant_id,ap_id) references biz_ap(tenant_id,id)`,
};
const financeDdl = `
alter table biz_fiscal_periods add column closed_by text,add column closed_at timestamptz;
alter table biz_inventory_ledger add column cost_allocations_json jsonb not null default '[]';
create index biz_cost_available on biz_inventory_cost_layers(tenant_id,item_id,in_time,id) where remaining_qty>0;
create index biz_ext on biz_items using gin(ext_attrs);
create index biz_original on biz_stock_docs(tenant_id,(details->>'original'));
create index biz_stock_lines on biz_inventory_ledger(tenant_id,stock_id);
create index biz_allocated on biz_settlements(tenant_id,cash_flow_id);
${['ar', 'ap'].map((k) => `alter table biz_${k} add column original text,add column due_date date,add column tax_fen bigint generated always as (amount_fen-net_fen) stored,add column posted_on date not null default (now() at time zone 'UTC')::date,add foreign key(tenant_id,original) references biz_${k}(tenant_id,id);`).join('\n')}
-- v1 只有移动平均余额。升级事务独占表，按原公司复制余额与锁定记录，不推断历史批次。
${['inventory', 'items', 'inventory_ledger', 'inventory_cost_layers', 'costing_policies', 'books', 'ar', 'ap', 'stock_docs'].map((k) => 'alter table biz_' + k + ' no force row level security;').join('\n')}
insert into biz_inventory_cost_layers(tenant_id,item_id,remaining_qty,remaining_cost_fen) select tenant_id,item_id,on_hand_qty,cost_fen from biz_inventory where on_hand_qty>0;
insert into biz_books(tenant_id) select distinct tenant_id from biz_inventory;
insert into biz_costing_policies(tenant_id,fiscal_year,item_category,costing_method,locked_at,updated_by)
select distinct l.tenant_id,left(l.fiscal_period,4),i.item_category,'moving_weighted_avg',now(),'migration' from biz_inventory_ledger l join biz_items i on i.tenant_id=l.tenant_id and i.id=l.item_id where l.qty<0;
${['ar', 'ap'].map((k) => 'update biz_' + k + " b set posted_on=(s.created_at at time zone 'UTC')::date from biz_stock_docs s where b.tenant_id=s.tenant_id and b.stock_id=s.id;").join('\n')}
${['inventory', 'items', 'inventory_ledger', 'inventory_cost_layers', 'costing_policies', 'books', 'ar', 'ap', 'stock_docs'].map((k) => 'alter table biz_' + k + ' force row level security;').join('\n')}
create function biz_immutable() returns trigger language plpgsql as $$
begin raise exception 'posted record is immutable'; end $$;
${['ar', 'ap', 'inventory_ledger', 'stock_docs', 'settlements', 'cash_accounts', 'cash_flows', 'subcontract_fees'].map((k) => `create trigger posted before update or delete on biz_${k} for each row execute function biz_immutable();`).join('\n')}
create trigger trg_costing_lock before update or delete on biz_costing_policies for each row when (old.locked_at is not null) execute function biz_immutable();
create trigger period_lock before update or delete on biz_fiscal_periods for each row when (old.closed) execute function biz_immutable();
create function biz_open_period() returns trigger language plpgsql as $$
begin
 if exists(select 1 from biz_fiscal_periods where tenant_id=NEW.tenant_id and period=NEW.fiscal_period and closed)
 then raise exception 'period closed'; end if;
 return NEW;
end $$;
create trigger ledger_lock before insert on biz_inventory_ledger for each row execute function biz_open_period();
create trigger stock_lock before insert on biz_stock_docs for each row execute function biz_open_period();
`;
