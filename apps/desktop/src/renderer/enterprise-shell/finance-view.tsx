import { useEffect, useRef, useState, type ReactNode, type FormEvent } from 'react';
import { ReviewPanel } from './review-panel.js';
import { KpiStatGrid } from '@evowork/industrial-ui';
import {
  parties,
  methods,
  statement,
  yuan,
  type Books,
  type Journal,
  type Party,
} from '@evowork/industrial-runtime';
import type { EvoworkBridge } from '../app.js';
const tabs = [
  '往来核对',
  '资金流水',
  '退货与调整',
  '经营报表',
  '月度关账',
  '总账与凭证',
  '成本核算',
  '外协对账',
  '合同管理',
];
const labels: Record<string, string> = {
  sale_out: '销售出库',
  purchase_in: '采购入库',
  assembly: '组装入库',
  adjust: '盘点',
  opening: '期初入库',
};
function fen(s: string) {
  if (!/^-?\d{1,14}(\.\d{1,2})?$/.test(s)) throw new Error('请填写金额，最多两位小数');
  const [int, frac = ''] = s.split('.');
  return BigInt(int + frac.padEnd(2, '0')).toString();
}
function total(list: string[]) {
  return yuan(list.reduce((n, v) => n + BigInt(v), 0n).toString());
}
function Table({ rows }: { rows: ReactNode[][] }) {
  return (
    <div className="psi-scroll">
      <table>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((v, j) => (i === 0 ? <th key={j}>{v}</th> : <td key={j}>{v}</td>))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
type Form = Record<string, string>;
type Write = (op: string, input: Record<string, unknown>, label: string) => Promise<void>;
export function FinanceView({
  bridge,
  revision,
  focus,
  download,
}: {
  bridge: EvoworkBridge;
  revision: number;
  focus: string | undefined;
  download: (name: string, rows: string[][]) => void;
}) {
  const [tab, setTab] = useState(
      focus?.startsWith('contract:') ? 8 : focus?.startsWith('sheet:') ? 6 : 0,
    ),
    [period, setPeriod] = useState(''),
    [books, setBooks] = useState<Books>(),
    [tick, reload] = useState(0),
    [message, notice] = useState(''),
    [error, fault] = useState(''),
    [busy, lock] = useState(false);
  useEffect(() => {
    if (focus && books?.expenseDrafts?.some((d) => d.id === focus)) setTab(1);
  }, [focus, books]);
  const retry = useRef<{ hash: string; key: string } | undefined>(undefined);
  useEffect(() => {
    let active = true;
    fault('');
    void bridge.ledgerCall!({ op: 'books', input: period ? { period } : {} }).then(
      (r) => {
        if (active) setBooks(r.books);
      },
      (e) => {
        if (active) {
          fault(e.message);
          setBooks(undefined);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [bridge, period, tick, revision]);
  const write: Write = async (op, input, label) => {
    if (busy || !window.confirm('确认' + label + '？操作将写入企业台账。')) return;
    lock(true);
    notice('');
    fault('');
    const hash = JSON.stringify([op, input]),
      key = retry.current?.hash === hash ? retry.current.key : crypto.randomUUID();
    retry.current = { hash, key };
    try {
      await bridge.ledgerCall!({ op, input, key });
      retry.current = undefined;
      notice('已完成' + label);
      reload((n) => n + 1);
    } catch (e) {
      fault(e instanceof Error ? e.message : '写入失败，请重试');
    } finally {
      lock(false);
    }
  };
  const form = (fn: (v: Form) => Promise<void>) => (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    try {
      void fn(Object.fromEntries(new FormData(e.currentTarget)) as Form);
    } catch (e) {
      fault((e as Error).message);
    }
  };
  const b = books,
    enabled = b && b.operate && !b.closed && b.current === b.period;
  const accounts = (
    <label>
      资金账户
      <select name="account" required>
        <option value="">选择账户</option>
        {b?.accounts.map((a) => (
          <option key={a.name}>{a.name}</option>
        ))}
      </select>
    </label>
  );
  return (
    <section className="psi-pane psi-finance">
      <nav>
        {tabs.map((name, i) => (
          <button
            key={name}
            aria-current={tab === i}
            onClick={() => {
              setTab(i);
              fault('');
              notice('');
            }}
          >
            {name}
          </button>
        ))}
      </nav>
      {b && (
        <div className="psi-actions">
          <input
            type="month"
            aria-label="会计期间"
            value={b.period}
            max={b.current}
            onChange={(e) => {
              if (e.target.value) {
                setPeriod(e.target.value);
                setBooks(undefined);
                notice('');
              }
            }}
          />
          <small>
            {b.closed ? '已关账' : b.current === b.period ? '本期 · 金额单位为元' : '历史期间'}
            {!b.operate ? ' · 只读' : ''}
          </small>
          <span />
          {message && <strong role="status">{message}</strong>}
        </div>
      )}
      {error && (
        <div className="psi-note" role="alert">
          {error}
        </div>
      )}
      {!b ? (
        !error && <p>正在读取往来单据…</p>
      ) : (
        <fieldset disabled={busy} key={b.period}>
          {tab >= 6 && (
            <ReviewPanel
              key={tab + '-' + tick + '-' + revision}
              tab={tab}
              b={b}
              bridge={bridge}
              enabled={!!enabled}
              write={write}
              Table={Table}
              form={form}
              fen={fen}
              focus={focus}
            />
          )}
          {tab === 0 && (
            <Reconcile
              initial={b.bills.find((r) => 'ar:' + r.id === focus)?.partner ?? ''}
              b={b}
              enabled={!!enabled}
              form={form}
              write={write}
              accounts={accounts}
              exportPdf={async (kind, partner) => {
                lock(true);
                fault('');
                try {
                  const result = await bridge.ledgerCall!({
                    op: 'statement_pdf',
                    input: { period: b.period, kind, partner },
                  });
                  if (!result.pdf) throw new Error('未生成对账单');
                  const link = document.createElement('a');
                  link.href = URL.createObjectURL(
                    new Blob([new Uint8Array(result.pdf)], { type: 'application/pdf' }),
                  );
                  link.download = partner + '-对账单-' + b.period + '.pdf';
                  link.click();
                  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
                } catch (e) {
                  fault((e as Error).message);
                } finally {
                  lock(false);
                }
              }}
              download={download}
            />
          )}
          {tab === 1 && (
            <>
              <article>
                <h2>账户余额</h2>
                <Table
                  rows={[
                    ['资金账户', '本期净变动', '余额'],
                    ...b.accounts.map((a) => [a.name, yuan(a.change), yuan(a.balance)]),
                  ]}
                />
                {enabled && (
                  <form
                    key={tick}
                    onSubmit={form((v) =>
                      write(
                        'account',
                        { account: v.name, opening: fen(v.opening!) },
                        '新增资金账户',
                      ),
                    )}
                  >
                    <div className="psi-form">
                      <label>
                        账户名称
                        <input name="name" required />
                      </label>
                      <label>
                        期初余额
                        <input name="opening" defaultValue="0" required />
                      </label>
                      <button>新增账户</button>
                    </div>
                  </form>
                )}
              </article>
              {enabled &&
                b.expenseDrafts?.map((d) => (
                  <article key={d.id}>
                    <h2>
                      AI 草稿 · {d.category} · {yuan(d.amount)} 元
                    </h2>
                    <p>{d.reason}</p>
                    <p>尚未入账。委外加工费请通过组装单处理。</p>
                    <form
                      onSubmit={form((v) =>
                        write(
                          'post_expense',
                          { id: d.id, account: v.account },
                          '从' + v.account + '登记' + d.category + '费用 ' + yuan(d.amount) + ' 元',
                        ),
                      )}
                    >
                      <div className="psi-actions">
                        {accounts}
                        <button disabled={!b.accounts.length}>确认入账</button>
                        <button
                          type="button"
                          onClick={() =>
                            void write('discard_expense', { id: d.id }, '丢弃费用草稿')
                          }
                        >
                          丢弃草稿
                        </button>
                      </div>
                    </form>
                  </article>
                ))}
              {enabled && b.accounts.length > 0 && (
                <article>
                  <h2>期间费用</h2>
                  <small>委外加工费随组装入账，请在退货与调整中处理差额。</small>
                  <form
                    key={tick}
                    onSubmit={form((v) =>
                      write(
                        'expense',
                        { ...v, amount: fen(v.amount!) },
                        '登记费用 ' + v.amount + ' 元',
                      ),
                    )}
                  >
                    <div className="psi-form">
                      {accounts}
                      <label>
                        费用类别
                        <select name="category">
                          {['人工', '房租水电', '运费', '销售管理', '其他'].map((s) => (
                            <option key={s}>{s}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        支出金额
                        <input name="amount" required />
                      </label>
                      <label>
                        说明
                        <input name="reason" required />
                      </label>
                      <button>登记费用</button>
                    </div>
                  </form>
                </article>
              )}
              <article>
                <h2>收付款与费用流水</h2>
                <Table
                  rows={[
                    ['日期', '账户', '单位 / 费用', '收支', '金额', '未核销', ''],
                    ...b.flows
                      .slice()
                      .reverse()
                      .map((f) => [
                        f.date,
                        f.account,
                        f.partner,
                        f.kind === 'customer' ? '收入' : '支出',
                        yuan(f.amount),
                        yuan(f.available),
                        f.reversed
                          ? '已冲销'
                          : enabled && (
                              <RedEntry
                                label={'冲销 ' + f.partner + ' ' + yuan(f.amount) + ' 元'}
                                submit={(reason) =>
                                  write(
                                    'reverse_cash',
                                    { original: f.id, reason },
                                    '冲销 ' + f.partner + ' ' + yuan(f.amount) + ' 元',
                                  )
                                }
                              />
                            ),
                      ]),
                  ]}
                />
              </article>
            </>
          )}
          {tab === 2 && <Corrections b={b} enabled={!!enabled} form={form} write={write} />}
          {tab === 3 &&
            b.reports.map((r) => (
              <article key={r.name}>
                <div className="psi-actions">
                  <h2>{r.name}</h2>
                  <span />
                  <button
                    disabled={b.exportCost === false}
                    onClick={() =>
                      download(r.name + '-' + b.period, [
                        [b.period, r.name, '经营管理口径 · 元'],
                        ...r.rows,
                      ])
                    }
                  >
                    导出 Excel
                  </button>
                </div>
                <small>经营管理口径 · {b.period}</small>
                <Report rows={r.rows} />
              </article>
            ))}
          {tab === 5 && (
            <GeneralLedger
              key={b.period + tick}
              {...{ bridge, b, write, form, download }}
              enabled={!!enabled}
            />
          )}
          {tab === 4 && (
            <article>
              <h2>计价与关账</h2>
              <p>
                进项税{b.deductible ? '可抵扣' : '计入存货成本'} ·
                首次出库锁定该大类本年度计价方法。
              </p>
              <Table
                rows={[
                  ['大类', '计价方法', '状态'],
                  ...b.policies.map((p) => [
                    p.category || '公司默认',
                    methods[p.method],
                    p.locked ? '已锁定' : '未锁定',
                  ]),
                ]}
              />
              {b.configure && <p>公司默认及各大类在企业管理控制台的企业设置中维护。</p>}
              <footer>
                <small>关账后无法再向该月过账。请先核对库存、往来与经营报表。</small>
                {!b.closed && b.operate && (
                  <button
                    className="primary"
                    onClick={() =>
                      void write(
                        'close',
                        { period: b.period },
                        '关闭 ' + b.period + ' 期间，关账后不能撤销',
                      )
                    }
                  >
                    确认关账
                  </button>
                )}
              </footer>
            </article>
          )}
        </fieldset>
      )}
    </section>
  );
}
type Props = {
  b: Books;
  enabled: boolean;
  write: Write;
  form: (fn: (v: Form) => Promise<void>) => (e: FormEvent<HTMLFormElement>) => void;
};

function Reconcile({
  initial,
  b,
  enabled,
  write,
  form,
  accounts,
  exportPdf,
  download,
}: Props & {
  initial: string;
  exportPdf: (kind: Party, partner: string) => Promise<void>;
  accounts: ReactNode;
  download: (name: string, rows: string[][]) => void;
}) {
  const [kind, select] = useState<Party>('customer'),
    [name, choose] = useState(initial),
    [flow, pick] = useState('');
  const names = [...new Set(b.entries.filter((r) => r.kind === kind).map((r) => r.partner))];
  const partner = name || names[0] || '';
  const bills = b.bills.filter((r) => r.kind === kind && r.partner === partner),
    open = bills.filter((r) => r.balance !== '0');
  const unused = b.flows.filter(
    (f) => f.kind === kind && f.partner === partner && f.available !== '0',
  );
  const selected = unused.find((r) => r.id === flow);
  const ar = kind === 'customer',
    action = ar ? '收款' : '付款';
  const rows = statement(b, kind, partner);
  return (
    <>
      <article>
        <div className="psi-actions">
          <select
            aria-label="往来类型"
            value={kind}
            onChange={(e) => {
              select(e.target.value as Party);
              choose('');
              pick('');
            }}
          >
            {Object.entries(parties).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
          <select
            aria-label="往来单位"
            value={partner}
            onChange={(e) => {
              choose(e.target.value);
              pick('');
            }}
          >
            {!names.length && <option>暂无往来</option>}
            {names.map((n) => (
              <option key={n}>{n}</option>
            ))}
          </select>
          <span />
          {partner && b.exportCost !== false && (
            <>
              <button onClick={() => download(partner + '-对账单-' + b.period, rows)}>
                导出对账单
              </button>
              <button onClick={() => void exportPdf(kind, partner)}>导出 PDF</button>
            </>
          )}
        </div>
        <h2>{ar ? '应收账款核对' : '应付账款核对'}</h2>
        <KpiStatGrid
          items={[
            { label: ar ? '未收金额' : '未付金额', value: total(open.map((r) => r.balance)) },
            {
              label: '逾期金额',
              value: total(open.filter((r) => r.overdue).map((r) => r.balance)),
              warning: open.some((r) => r.overdue),
            },
            { label: ar ? '预收款' : '预付款', value: total(unused.map((f) => f.available)) },
            { label: '未结单据', value: open.length + ' 笔' },
          ]}
        />
        <Table
          rows={[
            ['单号 / 到期日', '账龄（天）', '原额', '调整', '已核销', '未结'],
            ...bills.map((r) => [
              <span title={r.id}>
                {r.id.slice(0, 8)}
                <small className={r.overdue ? 'warn' : ''}>
                  {r.overdue ? '已逾期 · ' : ''}
                  {r.due ?? '未定到期日'}
                </small>
              </span>,
              r.bucket,
              yuan(r.amount),
              yuan(r.adjustment),
              yuan(r.paid),
              yuan(r.balance),
            ]),
          ]}
        />
        {!bills.length && <p>暂无{parties[kind]}往来单据。</p>}
        {unused.length > 0 && (
          <>
            <h3>未认领流水</h3>
            <Table
              rows={[
                ['日期', '账户', '流水号', '未核销'],
                ...unused.map((f) => [f.date, f.account, f.id.slice(0, 8), yuan(f.available)]),
              ]}
            />
          </>
        )}
      </article>
      {enabled && (
        <article>
          <h2>{action}与核销</h2>
          {!b.accounts.length ? (
            <p>请先在「资金流水」新增账户。</p>
          ) : (
            <form
              key={[
                kind,
                partner,
                selected?.id,
                b.flows.length,
                unused.map((f) => f.available),
              ].join('/')}
              onSubmit={form((v) => {
                const allocations = open
                  .filter((r) => v[r.id])
                  .map((r) => ({ id: r.id, amount: fen(v[r.id]!) }));
                if (selected)
                  return write(
                    'allocate',
                    { flow: selected.id, allocations },
                    '核销 ' + partner + ' 的未认领流水',
                  );
                return write(
                  'pay',
                  {
                    kind,
                    partner: v.partner,
                    account: v.account,
                    amount: fen(v.amount!),
                    allocations,
                  },
                  v.partner + ' ' + action + ' ' + v.amount + ' 元',
                );
              })}
            >
              <div className="psi-form">
                <label>
                  流水
                  <select value={selected?.id ?? ''} onChange={(e) => pick(e.target.value)}>
                    <option value="">新增{action}</option>
                    {unused.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.id.slice(0, 8)} · 可核销 {yuan(f.available)}
                      </option>
                    ))}
                  </select>
                </label>
                {!selected && (
                  <>
                    <label>
                      {parties[kind]}名称
                      <input name="partner" required defaultValue={partner} />
                    </label>
                    {accounts}
                    <label>
                      {action}金额
                      <input name="amount" inputMode="decimal" required />
                    </label>
                  </>
                )}
              </div>
              {!!open.length && (
                <>
                  <small>
                    按单填写本次核销金额，留空表示不核销。余款计入{ar ? '预收' : '预付'}。
                  </small>
                  <div className="psi-form">
                    {open.map((r) => (
                      <label key={r.id}>
                        {r.id.slice(0, 8)}
                        <input
                          aria-label={'核销 ' + r.id.slice(0, 8)}
                          name={r.id}
                          placeholder={'未结 ' + yuan(r.balance)}
                          inputMode="decimal"
                        />
                      </label>
                    ))}
                  </div>
                </>
              )}
              <footer>
                <span />
                <button className="primary">{selected ? '确认核销' : '确认' + action}</button>
              </footer>
            </form>
          )}
        </article>
      )}
      {partner && (
        <article>
          <h2>往来对账单</h2>
          <Table
            rows={rows.map((r, i) =>
              i > 1 ? [r[0], <span title={r[1]}>{r[1]?.slice(0, 8)}</span>, ...r.slice(2)] : r,
            )}
          />
        </article>
      )}
    </>
  );
}
function Corrections({ b, enabled, write, form }: Props) {
  const [stock, select] = useState('');
  const row = b.postings.find((p) => p.stock === stock) ?? b.postings[0];
  if (!row) return <article>暂无可退货或冲销的原单。</article>;
  const original = row.stock;
  return (
    <article>
      <h2>按原单退货与调整</h2>
      <select aria-label="原单" value={original} onChange={(e) => select(e.target.value)}>
        {b.postings.map((r) => (
          <option key={r.stock} value={r.stock}>
            {r.date} · {labels[r.kind]} · {r.item} · {r.stock.slice(0, 8)}
          </option>
        ))}
      </select>
      <p>
        关联订单 {row.order || '—'} · 剩余数量 {row.remaining}
      </p>
      <Table
        rows={[
          ['来源层', '有效期至', '数量'],
          ...row.layers.map((l) => [l.id, l.expiry ?? '—', l.qty]),
        ]}
      />
      {enabled && (
        <div key={original}>
          {b.stockWrite && ['sale_out', 'purchase_in'].includes(row.kind) && (
            <form
              onSubmit={form((v) =>
                write(
                  'return_goods',
                  {
                    original,
                    reason: v.reason,
                    qty: v.qty,
                    ...(v.layer ? { layer: v.layer } : {}),
                  },
                  '退货 ' + v.qty,
                ),
              )}
            >
              <div className="psi-form">
                <label>
                  退货来源
                  <select name="layer">
                    <option value="">按原分摊逆序</option>
                    {row.layers.map((l) => (
                      <option value={l.id} key={l.id}>
                        层 {l.id} · {l.qty}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  退货数量
                  <input name="qty" required inputMode="decimal" />
                </label>
                <label>
                  退货原因
                  <input name="reason" required />
                </label>
              </div>
              <button className="primary">确认退货</button>
            </form>
          )}
          {row.fee && (
            <form
              onSubmit={form((v) =>
                write(
                  'fee_adjust',
                  { original, delta: fen(v.delta!), reason: v.reason },
                  '调整加工费 ' + v.delta + ' 元',
                ),
              )}
            >
              <div className="psi-form">
                <label>
                  加工费差额
                  <input name="delta" placeholder="减少填负数" required />
                </label>
                <label>
                  调整原因
                  <input required name="reason" />
                </label>
                <button>调整加工费</button>
              </div>
            </form>
          )}
          <footer>
            <small>
              {b.stockWrite
                ? '仅未退货、未调整且未被占用的原单可整单冲销。'
                : '退货和冲销还需要库存操作权限。'}
            </small>
            <span />
            {b.stockWrite && (
              <RedEntry
                key={original}
                label={'冲销 ' + original.slice(0, 8)}
                submit={(reason) =>
                  write('reverse', { original, reason }, '红字冲销 ' + original.slice(0, 8))
                }
              />
            )}
          </footer>
        </div>
      )}
    </article>
  );
}

function RedEntry({ label, submit }: { label: string; submit: (reason: string) => Promise<void> }) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" onClick={() => ref.current?.showModal()}>
        红字冲销
      </button>
      <dialog ref={ref} aria-label={label}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const reason = String(new FormData(e.currentTarget).get('reason') ?? '').trim();
            if (!reason) return;
            ref.current?.close();
            void submit(reason);
          }}
        >
          <h2>{label}</h2>
          <label>
            冲销原因 <input required maxLength={100} name="reason" />
          </label>
          <footer>
            <button type="button" onClick={() => ref.current?.close()}>
              取消
            </button>
            <button className="primary">确认冲销</button>
          </footer>
        </form>
      </dialog>
    </>
  );
}

function Report({ rows }: { rows: string[][] }) {
  const [query, filter] = useState('');
  const split = rows.findIndex((r) => r[0] === '订单' || r[0] === '账户');
  const summary = split < 0 ? rows : rows.slice(0, split);
  const detail = split < 0 ? [] : rows.slice(split);
  const sales = detail[0]?.[0] === '订单';
  return (
    <>
      <Table rows={[['项目', '金额（元）'], ...summary.filter((r) => r.length > 1)]} />
      {summary
        .filter((r) => r.length === 1)
        .map((r) => (
          <small key={r[0]}>{r[0]}</small>
        ))}
      {sales && (
        <div className="psi-actions">
          <h3>销售原单</h3>
          <span />
          <input
            type="search"
            aria-label="查询销售原单"
            placeholder="订单、编码或客户"
            value={query}
            onChange={(e) => filter(e.target.value)}
          />
        </div>
      )}
      {detail.length > 0 && (
        <Table
          rows={detail
            .filter(
              (r, i) =>
                i === 0 ||
                r.slice(0, 3).some((v) => v.toLowerCase().includes(query.trim().toLowerCase())),
            )
            .map((r, i) =>
              sales && i > 0 ? [<span title={r[0]}>{r[0]?.slice(0, 8)}</span>, ...r.slice(1)] : r,
            )}
        />
      )}
    </>
  );
}
function GeneralLedger({
  bridge,
  b,
  write,
  form,
  enabled,
  download,
}: {
  bridge: EvoworkBridge;
  b: Books;
  write: Write;
  form: (action: (v: Form) => Promise<void>) => (e: FormEvent<HTMLFormElement>) => void;
  enabled: boolean;
  download: (name: string, rows: string[][]) => void;
}) {
  const [data, set] = useState<Journal>(),
    [error, fail] = useState(''),
    [view, show] = useState('会计科目'),
    [count, resize] = useState(2);
  useEffect(() => {
    let active = true;
    void bridge.ledgerCall!({ op: 'journal', input: { period: b.period } }).then(
      (r) => {
        if (active) set(r.journal);
      },
      (e) => {
        if (active) fail(e.message);
      },
    );
    return () => {
      active = false;
    };
  }, [bridge, b.period]);
  if (!data) return <p>{error || '正在读取总账…'}</p>;
  if (!data.start)
    return (
      <article>
        <h2>期初建账</h2>
        <p>
          以当前往来、资金与库存结存作为起点，差额计入利润分配。历史流水不重复入账，请财务核实期初余额与科目后确认。
        </p>
        <Table
          rows={[
            ['编码', '科目', '借方', '贷方'],
            ...data.opening.map((r) => [
              r.code,
              r.name,
              BigInt(r.fen) > 0n ? yuan(r.fen) : '—',
              BigInt(r.fen) < 0n ? yuan(String(-BigInt(r.fen))) : '—',
            ]),
          ]}
        />
        {!data.opening.length && <p>当前无期初余额</p>}
        <button
          disabled={!enabled || !b.configure}
          onClick={() =>
            void write('start_book', { revision: data.revision }, '以当前余额建账并启用自动记账')
          }
        >
          确认期初并启用总账
        </button>
      </article>
    );
  const entries = data.entries;
  function exportTo(vendor: string) {
    const kingdee = vendor === '金蝶';
    download(vendor + '-凭证-' + b.period, [
      kingdee
        ? [
            '日期',
            '凭证字',
            '凭证号',
            '分录号',
            '摘要',
            '科目代码',
            '科目名称',
            '借方金额',
            '贷方金额',
            '核算项目',
          ]
        : [
            '会计期间',
            '凭证类别',
            '凭证编号',
            '制单日期',
            '分录号',
            '科目编码',
            '摘要',
            '借方本币金额',
            '贷方本币金额',
            '辅助核算',
          ],
      ...entries.map((r) => [
        ...(kingdee
          ? [r.day, '记', r.voucher_no, String(r.line_no), r.summary, r.account_code, r.name]
          : [b.period, '记', r.voucher_no, r.day, String(r.line_no), r.account_code, r.summary]),
        yuan(r.debit_fen),
        yuan(r.credit_fen),
        JSON.stringify(r.aux),
      ]),
    ]);
  }
  const trial = [
    ['科目', '期初（借正贷负）', '本期借方', '本期贷方', '期末（借正贷负）'],
    ...data.trial.map((a) => [
      a.code + ' ' + a.name,
      ...[a.before, a.debit, a.credit, a.balance].map(yuan),
    ]),
    [
      '合计',
      ...(['before', 'debit', 'credit', 'balance'] as const).map((k) =>
        total(data.trial.map((a) => a[k])),
      ),
    ],
  ];
  return (
    <>
      <div className="psi-actions">
        {['会计科目', '记账凭证', '试算平衡', ...data.statements.map((s) => s.name)].map((k) => (
          <button key={k} aria-pressed={view === k} onClick={() => show(k)}>
            {k}
          </button>
        ))}
      </div>
      <small>
        建账于 {data.start} · {b.closed ? '已结转' : '未关账'} · 科目、报表及导入模板待财务复核
      </small>
      {view === '会计科目' && (
        <article>
          {enabled && b.configure && (
            <form onSubmit={form((v) => write('new_account', v, '新增科目'))}>
              <input required name="code" placeholder="科目编码" pattern="[0-9]{4,12}" />
              <input required name="name" placeholder="科目名称" />
              <select name="category">
                {['资产', '负债', '权益', '收入', '费用'].map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
              <button>新增科目</button>
            </form>
          )}
          <Table
            rows={[
              ['编码', '科目名称', '类别'],
              ...data.trial.map((a) => [a.code, a.name, a.category]),
            ]}
          />
        </article>
      )}
      {view === '记账凭证' && (
        <article>
          {enabled && (
            <details>
              <summary>新增凭证</summary>
              <form
                onSubmit={form((v) =>
                  write(
                    v.draft ? 'voucher_draft' : 'voucher',
                    {
                      summary: v.summary,
                      lines: Array.from({ length: count }, (_, i) => ({
                        code: v['code' + i],
                        fen: fen((v['dir' + i] === '贷' ? '-' : '') + v['value' + i]),
                      })),
                    },
                    v.draft ? '保存凭证草稿' : '过账凭证',
                  ),
                )}
              >
                <input name="summary" placeholder="凭证摘要" required />
                {Array.from({ length: count }, (_, i) => (
                  <div key={i} className="psi-actions">
                    <select name={'code' + i}>
                      {data.trial.map((a) => (
                        <option key={a.code} value={a.code}>
                          {a.code} {a.name}
                        </option>
                      ))}
                    </select>
                    <select name={'dir' + i} defaultValue={i ? '贷' : '借'}>
                      <option>借</option>
                      <option>贷</option>
                    </select>
                    <input
                      name={'value' + i}
                      required
                      type="number"
                      min="0.01"
                      step="0.01"
                      placeholder="金额"
                    />
                  </div>
                ))}
                <button type="button" disabled={count >= 100} onClick={() => resize(count + 1)}>
                  ＋ 分录
                </button>
                <button type="button" disabled={count <= 2} onClick={() => resize(count - 1)}>
                  删除末行
                </button>
                <label>
                  <input type="checkbox" name="draft" />
                  暂存草稿
                </label>
                <button>确认</button>
              </form>
            </details>
          )}
          <div className="psi-actions">
            {data.drafts.map((d) => (
              <details key={d.id}>
                <summary>草稿 · {d.summary}</summary>
                <Table
                  rows={[
                    ['科目', '借方', '贷方'],
                    ...d.lines.map((r) => [
                      r.code,
                      BigInt(r.fen) > 0n ? yuan(r.fen) : '—',
                      BigInt(r.fen) < 0n ? yuan(String(-BigInt(r.fen))) : '—',
                    ]),
                  ]}
                />
                <small>制单人 {d.author}</small>
                {d.editable && b.operate && !b.closed && (
                  <div className="psi-actions">
                    <button onClick={() => void write('post_draft', { id: d.id }, '过账该凭证')}>
                      过账
                    </button>
                    <button
                      onClick={() => void write('discard_draft', { id: d.id }, '删除该凭证草稿')}
                    >
                      删除草稿
                    </button>
                  </div>
                )}
              </details>
            ))}
            {['金蝶', '用友'].map((v) => (
              <button
                key={v}
                disabled={!entries.length || b.exportCost === false}
                onClick={() => exportTo(v)}
              >
                导出{v}模板
              </button>
            ))}
          </div>
          <Table
            rows={[
              ['日期', '凭证号', '摘要', '科目', '借方', '贷方', '来源单据', '记账人', '状态'],
              ...entries.map((r) => [
                r.day,
                r.voucher_no,
                r.summary,
                r.name,
                yuan(r.debit_fen),
                yuan(r.credit_fen),
                r.source_id ?? '—',
                r.posted_by,
                r.status === 'closed' ? '已结账' : '已过账',
              ]),
            ]}
          />
        </article>
      )}
      {(view === '试算平衡'
        ? [{ name: view, rows: trial }]
        : data.statements
            .filter((s) => s.name === view)
            .map((s) => ({ ...s, rows: [['项目', '金额（元）'], ...s.rows] }))
      ).map((s) => (
        <article key={s.name}>
          <div className="psi-actions">
            <h2>{s.name}</h2>
            <span />
            <button
              disabled={b.exportCost === false}
              onClick={() =>
                download(s.name + '-' + b.period, [[b.period, s.name, '待复核'], ...s.rows])
              }
            >
              导出 Excel
            </button>
          </div>
          <Table rows={s.rows} />
        </article>
      ))}
    </>
  );
}
