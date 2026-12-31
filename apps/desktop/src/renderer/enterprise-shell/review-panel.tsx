import {
  useState,
  useEffect,
  useRef,
  type ReactNode,
  type FormEvent,
  type ComponentType,
} from 'react';
import { yuan, type Books, type Review, type CostSheet } from '@evowork/industrial-runtime';
import type { EvoworkBridge } from '../app.js';

type Props = {
  b: Books;
  enabled: boolean;
  tab: number;
  bridge: EvoworkBridge;
  focus: string | undefined;
  Table: ComponentType<{ rows: ReactNode[][] }>;
  form: (
    fn: (v: Record<string, string>) => Promise<void>,
  ) => (e: FormEvent<HTMLFormElement>) => void;
  fen: (v: string) => string;
  write: (op: string, input: Record<string, unknown>, label: string) => Promise<void>;
};
const buttons = ['单款成本测算', '实际成本核算', '成本差异复盘', '历史成本趋势'];
const objects = { sku: '品种', work: '工单', order: '订单' };
const amounts = [
  ['material', '材料成本'],
  ['labor', '人工成本'],
  ['overhead', '制造费用'],
  ['outside', '外协加工费'],
] as const;
function reference(value: string) {
  return value.length > 16 ? <abbr title={value}>{value.slice(0, 8)}…</abbr> : value;
}
const due = (days: number) =>
  days === 0 ? '今天到期' : days < 0 ? '已过期 ' + -days + ' 天' : '距到期 ' + days + ' 天';
export function ReviewPanel(props: Props) {
  const { tab, b, bridge, enabled, Table, write, form, fen, focus } = props;
  const [data, set] = useState<Review>(),
    [error, fault] = useState(''),
    [view, choose] = useState(focus?.startsWith('sheet:') ? 3 : 2),
    [sku, filter] = useState('');
  const [dimension, setDimension] = useState<CostSheet['object_type']>('order');
  const [detail, showDetail] = useState<string | undefined>(
    focus?.startsWith('sheet:') ? focus.slice(6) : undefined,
  );
  const [adding, add] = useState(false);
  useEffect(() => {
    let active = true;
    void bridge.ledgerCall!({ op: 'review', input: { period: b.period } }).then(
      (r) => {
        if (active) set(r.review);
      },
      (e) => {
        if (active) fault(e.message);
      },
    );
    return () => {
      active = false;
    };
  }, [bridge, b.period]);
  if (!data) return error ? <p role="alert">{error}</p> : <p>正在读取台账…</p>;
  if (tab === 8)
    return (
      <article>
        <div className="psi-actions">
          <h2>合同管理</h2>
          <span />
          <button className="primary" disabled={!b.operate} onClick={() => add(!adding)}>
            {adding ? '取消' : '新增合同'}
          </button>
        </div>
        {adding && (
          <form onSubmit={form((v) => write('contract', v, '新增合同'))}>
            <div className="psi-form">
              <label>
                合同名称
                <input required name="name" maxLength={100} />
              </label>
              <label>
                负责人
                <input name="owner" required maxLength={100} />
              </label>
              <label>
                到期日
                <input type="date" name="due" required />
              </label>
              <button className="primary">保存合同</button>
            </div>
          </form>
        )}
        <p>按到期日排列，归档后停止提醒。</p>
        <Table
          rows={[
            ['合同名称', '负责人', '到期日', '状态', '操作'],
            ...data.contracts.map((r) => [
              r.name,
              r.owner,
              r.due,
              r.archived ? '已归档' : due(r.days),
              !r.archived && b.operate && (
                <button onClick={() => void write('archive_contract', { id: r.id }, '归档合同')}>
                  归档
                </button>
              ),
            ]),
          ]}
        />
        {!data.contracts.length && <p>暂无合同记录</p>}
      </article>
    );
  if (tab === 7)
    return (
      <>
        <h2>外协加工损耗对账</h2>
        <p>按组装入库单核对当前应付。损耗扣款同步调整应付及库存或已售成本。</p>
        {!data.subcontract.length && <p>暂无外协加工记录</p>}
        {data.subcontract.map((r) => (
          <article key={r.stock}>
            <h3>
              {r.partner} · {r.balance === '0' ? '已付款' : r.invoice ? '已开票' : '待开票'}
            </h3>
            <small>加工单 {r.stock}</small>
            <Table
              rows={[
                ['加工费', '损耗扣款', '应付金额', '未付余额', '发票号'],
                [yuan(r.fee), yuan(r.loss), yuan(r.payable), yuan(r.balance), r.invoice ?? '—'],
              ]}
            />
            {r.reason && <p>扣款原因 {r.reason}</p>}
            {enabled && (
              <form
                onSubmit={form((v) =>
                  write(
                    'subcontract',
                    {
                      stock: r.stock,
                      version: r.version,
                      ...(v.invoice ? { invoice: v.invoice } : {}),
                      ...(v.loss ? { loss: fen(v.loss), reason: v.reason } : {}),
                    },
                    '保存外协对账',
                  ),
                )}
              >
                <div className="psi-form">
                  <label>
                    发票号
                    <input name="invoice" defaultValue={r.invoice ?? ''} maxLength={32} />
                  </label>
                  {r.loss === '0' && (
                    <>
                      <label>
                        损耗扣款
                        <input
                          name="loss"
                          type="number"
                          min="0.01"
                          max={yuan(r.payable)}
                          step="0.01"
                        />
                      </label>
                      <label>
                        扣款原因
                        <input name="reason" maxLength={100} />
                      </label>
                    </>
                  )}
                  <button className="primary">确认对账</button>
                </div>
              </form>
            )}
          </article>
        ))}
      </>
    );
  const sheets = data.sheets.filter((s) => !sku || s.item_id === sku);
  const selected = sheets.find((s) => s.id === detail);
  const history = sheets.filter((s) => view === 3 || s.fiscal_period === b.period);
  return (
    <>
      <article>
        <h2>成本核算</h2>
        <div className="psi-actions">
          {buttons.map((v, i) => (
            <button className={view === i ? 'primary' : ''} key={v} onClick={() => choose(i)}>
              {v}
            </button>
          ))}
        </div>
        {view < 2 ? (
          <CostForm key={view} mode={view === 0 ? 'plan' : 'actual'} data={data} {...props} />
        ) : (
          <>
            <label>
              成品款号
              <select value={sku} onChange={(e) => filter(e.target.value)}>
                <option value="">全部款号</option>
                {data.items.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.id} · {g.item_name}
                  </option>
                ))}
              </select>
            </label>
            {view === 2 && (
              <>
                <div className="psi-actions">
                  <h3>{objects[dimension]}毛利复盘</h3>
                  <select
                    aria-label="毛利复盘维度"
                    value={dimension}
                    onChange={(e) => setDimension(e.target.value as typeof dimension)}
                  >
                    {Object.entries(objects).map(([k, v]) => (
                      <option key={k} value={k}>
                        {v}
                      </option>
                    ))}
                  </select>
                </div>
                <small>按本期实际净销售额与已结转成本计算，包含退货及已售加工费调整。</small>
                <Table
                  rows={[
                    [
                      '款号',
                      dimension === 'sku' ? '品名' : objects[dimension],
                      '净销量',
                      '净销售额',
                      '结转成本',
                      '毛利',
                      '毛利率',
                    ],
                    ...data.sales
                      .filter((r) => r.dimension === dimension && (!sku || r.item === sku))
                      .map((r) => [
                        r.item,
                        dimension === 'sku'
                          ? data.items.find((g) => g.id === r.item)?.item_name
                          : reference(r.order_id),
                        r.qty,
                        yuan(r.revenue),
                        yuan(r.cost),
                        yuan(r.profit),
                        r.rate === null ? '—' : r.rate + '%',
                      ]),
                  ]}
                />
              </>
            )}
            <h3>{buttons[view]}</h3>
            <Table
              rows={[
                [
                  '核算单号',
                  '期间',
                  '款号',
                  '核算对象',
                  '类型',
                  '数量',
                  '总成本',
                  '单位成本',
                  ...(view === 3 ? ['同款单件差额'] : ['标准成本', '成本差异']),
                  '状态',
                ],
                ...history.map((s) => [
                  <button
                    title="查看核算单"
                    onClick={() => showDetail(s.id === detail ? undefined : s.id)}
                  >
                    CB{s.id}
                  </button>,
                  s.fiscal_period,
                  s.item_id,
                  <>
                    {objects[s.object_type]} · {reference(s.object_id)}
                  </>,
                  s.mode === 'plan' ? '测算' : '实际',
                  s.inputs.qty,
                  yuan(s.amounts.total),
                  s.amounts.unit,
                  ...(view === 3
                    ? [s.amounts.change ?? '—']
                    : [s.amounts.standard ?? '—', s.amounts.variance ?? '—']),
                  s.archived ? (
                    '已归档'
                  ) : b.operate ? (
                    <button onClick={() => void write('archive_sheet', { id: s.id }, '验收归档')}>
                      验收归档
                    </button>
                  ) : (
                    '待核'
                  ),
                ]),
              ]}
            />
            {!history.length && <p>暂无成本核算单</p>}
            {selected && history.includes(selected) && (
              <section>
                <h3>成本核算单 CB{selected.id}</h3>
                <p>
                  {selected.fiscal_period} · {objects[selected.object_type]} {selected.object_id} ·{' '}
                  {selected.item_id}
                </p>
                <Table
                  rows={[
                    [...amounts.map(([, name]) => name), '总成本', '单位成本'],
                    [
                      ...amounts.map(([k]) => yuan(selected.amounts[k])),
                      yuan(selected.amounts.total),
                      selected.amounts.unit,
                    ],
                  ]}
                />
                <small>
                  {selected.mode === 'plan'
                    ? '测算损耗率 ' + selected.inputs.loss + '%'
                    : '按实际支出合计'}{' '}
                  · 数量 {selected.inputs.qty}
                </small>
              </section>
            )}
          </>
        )}
      </article>
    </>
  );
}
function CostForm({
  data,
  mode,
  b,
  bridge,
  write,
  Table,
}: { data: Review; mode: CostSheet['mode'] } & Props) {
  const [kind, choose] = useState<CostSheet['object_type']>('sku'),
    [id, select] = useState(''),
    [preview, set] = useState<{ input: Record<string, unknown>; sheet: CostSheet }>(),
    [error, fault] = useState('');
  const version = useRef(0);
  const plan = mode === 'plan',
    work = !plan && kind === 'work' ? data.production.find((w) => w.stock === id) : undefined;
  const choices =
    kind === 'sku'
      ? data.items.map((i) => [i.id, i.id + ' · ' + i.item_name])
      : kind === 'order'
        ? data.orders.map((o) => [o.id, o.item_id + ' · ' + o.id])
        : data.production.map((w) => [w.stock, w.item + ' · ' + w.stock]);
  const reset = () => {
    version.current++;
    set(undefined);
    fault('');
  };
  async function calculate(f: FormData) {
    reset();
    const n = version.current;
    const input = {
      period: b.period,
      mode,
      object_type: kind,
      object_id: id,
      inputs: Object.fromEntries(
        ['qty', 'loss', ...amounts.map(([k]) => k)].map((k) => [k, f.get(k) ?? '0']),
      ),
    };
    try {
      const r = await bridge.ledgerCall!({ op: 'cost_preview', input });
      if (n === version.current && r.sheet) set({ input, sheet: r.sheet });
    } catch (e) {
      if (n === version.current) fault((e as Error).message);
    }
  }
  return (
    <form
      onChange={reset}
      onSubmit={(e) => {
        e.preventDefault();
        void calculate(new FormData(e.currentTarget));
      }}
    >
      <p>
        {plan
          ? '按单件费用测算，材料成本按损耗率加计。'
          : '按完工量和实际支出合计核算。实际材料成本已包含损耗。工单取自本期组装入库单。'}
      </p>
      <div className="psi-form">
        <label>
          核算对象
          <select
            value={kind}
            onChange={(e) => {
              choose(e.target.value as typeof kind);
              select('');
            }}
          >
            {Object.entries(objects).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          {objects[kind]}
          <select required value={id} onChange={(e) => select(e.target.value)}>
            <option value="">请选择{objects[kind]}</option>
            {choices.map(([v, t]) => (
              <option key={v} value={v}>
                {t}
              </option>
            ))}
          </select>
        </label>
        <label>
          {plan ? '计划数量' : '实际完工数量'}
          <input
            name="qty"
            type="number"
            min="0.0001"
            step="0.0001"
            required
            key={id}
            defaultValue={work?.qty ?? '1'}
            readOnly={!!work}
          />
        </label>
        {plan && (
          <label>
            材料损耗率（%）
            <input
              name="loss"
              type="number"
              min="0"
              max="100"
              step="0.000001"
              defaultValue={data.defaultLoss}
              required
            />
          </label>
        )}
        {amounts.map(([k, name]) => {
          const value = work && k !== 'overhead' ? yuan(work[k]) : undefined;
          return (
            <label key={k + id}>
              {plan ? '单件' : '本批'}
              {name}
              <input
                name={k}
                type="number"
                min="0"
                step="0.01"
                required
                defaultValue={value ?? '0'}
                readOnly={value !== undefined}
              />
            </label>
          );
        })}
      </div>
      <footer>
        <button className="primary">计算并预览</button>
      </footer>
      {error && <p role="alert">{error}</p>}
      {preview && (
        <>
          <h3>核算预览</h3>
          {preview.sheet.amounts.change !== null && (
            <p>与上次入账单件成本差额 ¥{preview.sheet.amounts.change}</p>
          )}
          <Table
            rows={[
              [...amounts.map(([, n]) => n), '总成本', '单位成本', '标准成本', '成本差异'],
              [
                ...amounts.map(([k]) => yuan(preview.sheet.amounts[k])),
                yuan(preview.sheet.amounts.total),
                preview.sheet.amounts.unit,
                preview.sheet.amounts.standard ?? '—',
                preview.sheet.amounts.variance ?? '—',
              ],
            ]}
          />
          <footer>
            <small>保存到成本台账，不重复记账。</small>
            <button
              className="primary"
              type="button"
              disabled={!b.operate || b.closed}
              onClick={() =>
                void write(
                  'save_sheet',
                  { ...preview.input, preview: preview.sheet.amounts },
                  '保存成本核算单',
                )
              }
            >
              确认保存
            </button>
          </footer>
        </>
      )}
    </form>
  );
}
