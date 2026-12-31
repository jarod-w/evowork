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

// 同一采购单可分批入库。仅排除已冲销或累计退清的入库批次。
export const validPurchases = `from biz_stock_docs s join biz_documents d on d.tenant_id=s.tenant_id and d.id=s.doc_id
 where s.tenant_id=$1 and s.kind='purchase_in' and not exists (
 select 1 from biz_stock_docs r where r.tenant_id=s.tenant_id and r.kind in ('reverse','purchase_return')
 and r.details->>'original'=s.id group by r.tenant_id
 having bool_or(r.kind='reverse') or sum((r.details->>'qty')::numeric)>=(s.details->>'qty')::numeric)`;
export const refreshBuyPrice = `update biz_items i set last_buy_price=(
 select d.unit_price*100/(100+coalesce(d.tax_pct,0)) ${validPurchases} and d.item_id=i.id
 order by s.created_at desc,s.id desc limit 1) where i.tenant_id=$1 and i.id=$2`;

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
    if (!(await c.query('select 1 from business_migrations where version=3')).rowCount) {
      await c.query(phaseTwo);
      await c.query('alter table biz_documents no force row level security');
      const companies = await c.query('select distinct tenant_id from biz_documents');
      await c.query('alter table biz_documents force row level security');
      for (const { tenant_id } of companies.rows) {
        await c.query("select set_config('app.tenant_id',$1,true)", [tenant_id]);
        await c.query('update biz_documents set owner_user_id=null where tenant_id=$1', [
          tenant_id,
        ]);
      }
      await c.query('insert into business_migrations values(3)');
    }
    if (!(await c.query('select 1 from business_migrations where version=4')).rowCount) {
      await c.query(phaseThree);
      await c.query('insert into business_migrations values(4)');
    }
    if (!(await c.query('select 1 from business_migrations where version=5')).rowCount) {
      await c.query(closeout);
      await c.query('insert into business_migrations values(5)');
    }
    if (!(await c.query('select 1 from business_migrations where version=6')).rowCount) {
      await c.query(
        createTables({
          expense_drafts: `id uuid default gen_random_uuid(),actor text not null,category text not null,amount_fen bigint not null check(amount_fen>0),reason text not null,created_at timestamptz default now(),status text not null default 'draft' check(status in ('draft','posted','discarded')),posted_id text,primary key(tenant_id,id),foreign key(tenant_id,posted_id) references biz_stock_docs(tenant_id,id)`,
        }),
      );
      await c.query(`alter table biz_boms add column active boolean not null default false;
      alter table biz_boms no force row level security;
      update biz_boms b set active=true where version=(select max(v.version) from biz_boms v where v.tenant_id=b.tenant_id and v.item_id=b.item_id);
      alter table biz_boms force row level security;
      create unique index one_active_bom on biz_boms(tenant_id,item_id) where active;
      insert into business_migrations values(6)`);
    }
    if (!(await c.query('select 1 from business_migrations where version=7')).rowCount) {
      await c.query(`alter table biz_work_records drop constraint biz_work_records_source_check,
         add constraint biz_work_records_source_check check(source in ('manual','collab','auto','agent'));
        alter table biz_stock_reservations add column accepted_at timestamptz;
        alter table biz_stock_reservations alter column accepted_at set default clock_timestamp();
        create index biz_reverse_source on biz_stock_docs(tenant_id,(details->>'original')) where kind in ('reverse','purchase_return');
        alter table biz_stock_docs no force row level security`);
      const tenants = await c.query(
        `select distinct tenant_id from biz_stock_docs where kind in ('reverse','purchase_return')`,
      );
      await c.query('alter table biz_stock_docs force row level security');
      for (const { tenant_id } of tenants.rows) {
        await c.query("select set_config('app.tenant_id',$1,true)", [tenant_id]);
        const affected = await c.query(
          `select distinct d.item_id from biz_stock_docs r
          join biz_stock_docs s on s.tenant_id=r.tenant_id and s.id=r.details->>'original'
          join biz_documents d on d.tenant_id=s.tenant_id and d.id=s.doc_id
          where r.tenant_id=$1 and r.kind in ('reverse','purchase_return') and s.kind='purchase_in'`,
          [tenant_id],
        );
        for (const { item_id } of affected.rows)
          await c.query(refreshBuyPrice, [tenant_id, item_id]);
      }
      await c.query('insert into business_migrations values(7)');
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
const phaseTwo =
  createTables({
    work_records: `id text not null,work_no text generated always as (id) stored,source text not null check(source in ('manual','collab','auto')),status text not null check(status in ('pending','running','pending_approval','budget_paused','waiting_data','completed','failed')),app_id text not null,budget_ref uuid,owner_user_id text not null,initiator_user_id text not null,department_id text,linked_doc_id text,kind text not null,created_at timestamptz not null default clock_timestamp(),updated_at timestamptz not null default clock_timestamp(),primary key(tenant_id,id),foreign key(tenant_id,linked_doc_id) references biz_documents(tenant_id,id)`,
    chart: `code text not null,name text not null,category text not null check(category in ('资产','负债','权益','收入','费用')),primary key(tenant_id,code)`,
    journals: `start_period text not null,primary key(tenant_id)`,
    voucher_drafts: `id uuid not null default gen_random_uuid(),fiscal_period text not null,author text not null,summary text not null,lines jsonb not null,created_at timestamptz not null default clock_timestamp(),primary key(tenant_id,id),foreign key(tenant_id,fiscal_period) references biz_fiscal_periods(tenant_id,period)`,
    vouchers: `created_at timestamptz not null default clock_timestamp(),voucher_no varchar(24) not null,voucher_date date not null,fiscal_period text not null,summary text not null,posted_by text not null,status text not null default 'posted' check(status in ('posted','closed')),source_id text,kind text not null,primary key(tenant_id,voucher_no),unique(tenant_id,source_id),foreign key(tenant_id,source_id) references biz_stock_docs(tenant_id,id),foreign key(tenant_id,fiscal_period) references biz_fiscal_periods(tenant_id,period),check(to_char(voucher_date,'YYYY-MM')=fiscal_period)`,
    voucher_lines: `voucher_no varchar(24) not null,line_no int not null,account_code text not null,debit_fen bigint not null,credit_fen bigint not null,aux jsonb not null,primary key(tenant_id,voucher_no,line_no),foreign key(tenant_id,voucher_no) references biz_vouchers(tenant_id,voucher_no),foreign key(tenant_id,account_code) references biz_chart(tenant_id,code),check((debit_fen>0 and credit_fen=0) or (credit_fen>0 and debit_fen=0))`,
  }) +
  `
create index biz_work_time on biz_work_records(tenant_id,updated_at desc);
create index biz_work_budget on biz_work_records(tenant_id,budget_ref) where budget_ref is not null;
create index biz_period_vouchers on biz_vouchers(tenant_id,fiscal_period,voucher_no);
alter table biz_documents add column owner_user_id text;
alter table biz_costing_policies drop constraint biz_costing_policies_costing_method_check,add check(costing_method in ('moving_weighted_avg','fifo','fefo','period_weighted_avg'));
create function biz_track_work() returns trigger language plpgsql as $$
begin
 insert into biz_work_records(id,source,status,app_id,budget_ref,owner_user_id,initiator_user_id,department_id,linked_doc_id,kind,created_at)
 values(new.id,case when new.parent_id is not null or new.owner_user_id is not null then 'collab' else 'manual' end,
 case when new.status in ('converted','cancelled','received','shipped','posted') then 'completed' when new.status='rejected' then 'failed' when new.status='draft' then 'pending' when new.status='pending_approval' then new.status else 'running' end,
 case new.kind when 'purchase' then 'psi.purchase' when 'stocktake' then 'psi.inventory' else 'psi.sales-quote' end,nullif(current_setting('app.budget_ref',true),'')::uuid,coalesce(new.owner_user_id,new.origin_user_id),new.origin_user_id,new.department_id,new.id,new.kind,new.created_at)
 on conflict(tenant_id,id) do update set status=excluded.status,budget_ref=coalesce(biz_work_records.budget_ref,excluded.budget_ref),owner_user_id=excluded.owner_user_id,department_id=excluded.department_id,source=case when biz_work_records.source='collab' then 'collab' else excluded.source end,updated_at=clock_timestamp();
 return new;
end $$;
create trigger work after insert or update on biz_documents for each row execute function biz_track_work();
create function biz_track_collaboration() returns trigger language plpgsql as $$
begin
 update biz_work_records set source='collab',updated_at=clock_timestamp() where tenant_id=new.tenant_id and id=new.order_id;
 return new;
end $$;
create trigger collaboration after update on biz_stock_reservations for each row when (new.requested and not old.requested) execute function biz_track_collaboration();
create trigger draft_period before insert on biz_voucher_drafts for each row execute function biz_open_period();
create trigger journal_period before insert on biz_vouchers for each row execute function biz_open_period();
create function biz_mark_closed() returns trigger language plpgsql as $$
begin
 if old.status='posted' and new.status='closed' and to_jsonb(old)-'status'=to_jsonb(new)-'status'
 and exists(select from biz_fiscal_periods where tenant_id=new.tenant_id and period=new.fiscal_period and closed)
 then return new; end if;
 raise exception 'posted voucher';
end $$;
create trigger fixed_voucher before update on biz_vouchers for each row execute function biz_mark_closed();
create trigger no_voucher_delete before delete on biz_vouchers for each row execute function biz_immutable();
create trigger fixed_line before update or delete on biz_voucher_lines for each row execute function biz_immutable();
create function biz_balanced() returns trigger language plpgsql as $$
begin
 if (select count(*)<2 or sum(debit_fen-credit_fen)<>0 from biz_voucher_lines where tenant_id=new.tenant_id and voucher_no=new.voucher_no) then raise exception 'unbalanced voucher'; end if;
 return new;
end $$;
create constraint trigger trial after insert on biz_vouchers deferrable initially deferred for each row execute function biz_balanced();
create function biz_new_line() returns trigger language plpgsql as $$
begin
 if not exists(select from biz_vouchers where tenant_id=new.tenant_id and voucher_no=new.voucher_no and status='posted' and xmin=pg_current_xact_id()::xid) then raise exception 'posted voucher'; end if;
 return new;
end $$;
create trigger fixed_entries before insert on biz_voucher_lines for each row execute function biz_new_line();
`;
const phaseThree =
  createTables({
    contracts: `id uuid not null default gen_random_uuid(),name text not null,owner text not null,due_date date not null,created_by text not null,archived_by text,created_at timestamptz not null default now(),primary key(tenant_id,id)`,
    cost_sheets: `id bigint generated always as identity,fiscal_period text not null,object_type text not null check(object_type in ('sku','order','work')),object_id text not null,item_id text not null,mode text not null check(mode in ('plan','actual')),inputs jsonb not null,amounts jsonb not null,created_by text not null,archived_by text,created_at timestamptz not null default now(),primary key(tenant_id,id),foreign key(tenant_id,item_id) references biz_items(tenant_id,id)`,
    subcontract_reviews: `stock_id text not null,invoice_no varchar(32),loss_fen bigint not null default 0 check(loss_fen>=0),reason text,actor text not null,version integer not null,updated_at timestamptz not null default now(),primary key(tenant_id,stock_id),foreign key(tenant_id,stock_id) references biz_stock_docs(tenant_id,id)`,
    inspections: `kind text not null check(kind in ('ledger','purchase','audit','receivable')),mode text not null check(mode in ('manual','day','week')),days int not null check(days between 0 and 365),paused boolean not null,owner text not null,version int not null,primary key(tenant_id,kind)`,
    inspection_runs: `id uuid not null default gen_random_uuid(),kind text not null,actor text not null,automatic boolean not null,window_start date,checked_at timestamptz not null default clock_timestamp(),result jsonb not null,primary key(tenant_id,id),unique(tenant_id,kind,window_start)`,
  }) +
  `
alter table biz_costing_policies drop constraint biz_costing_policies_costing_method_check,add check(costing_method in ('moving_weighted_avg','fifo','fefo','period_weighted_avg','specific_id'));
create index biz_sheet_period on biz_cost_sheets(tenant_id,fiscal_period,item_id);
create index biz_contract_due on biz_contracts(tenant_id,due_date) where archived_by is null;
create index biz_inspection_history on biz_inspection_runs(tenant_id,kind,checked_at desc);
create trigger immutable_inspection before update or delete on biz_inspection_runs for each row execute function biz_immutable();
`;
const closeout =
  createTables({
    archives: `id uuid default gen_random_uuid(),doc_id text not null,content_version int not null,object_key text not null,sha256 text not null,name text not null,size int not null,actor text not null,delivered boolean not null,confirmed boolean not null default false,created_at timestamptz default now(),primary key(tenant_id,id),unique(tenant_id,object_key),foreign key(tenant_id,doc_id,content_version) references biz_revisions(tenant_id,doc_id,content_version)`,
  }) +
  `
alter table biz_documents add column group_id uuid,add column line_no int,add constraint group_line check((group_id is null and line_no is null) or (group_id is not null and line_no is not null and line_no>0)),add unique(tenant_id,group_id,line_no);
alter table biz_approvals add column self_decided boolean not null default false,add constraint direct_approval check(self_decided=(decision='direct'));
create index approval_doc_version on biz_approvals(tenant_id,doc_id,content_version,created_at);
alter table biz_revisions add column recorded_at timestamptz;
alter table biz_revisions alter column recorded_at set default clock_timestamp();
create index archive_doc on biz_archives(tenant_id,doc_id,content_version);
create trigger archived before update or delete on biz_archives for each row when(old.confirmed) execute function biz_immutable();
`;
