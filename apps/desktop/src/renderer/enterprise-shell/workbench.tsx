import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { KpiStatGrid, LedgerDataTable } from '@evowork/industrial-ui';
import {
  applications,
  finance,
  industryPack,
  trade,
  inventory,
  purchase,
  sales,
  breakdown,
  preview,
  workbook,
  templates,
  readSheet,
  imports,
  customerRows,
  type Sheet,
  type XmlNode,
  type Application,
  type Draft,
  type RecordView,
  type Reply,
  type Snapshot,
} from '@evowork/industrial-runtime';
import type { CompanySpace } from './index.js';
import type { EvoworkBridge } from '../app.js';
import { RuleEditor } from './business-manage-view.js';
import { FinanceView } from './finance-view.js';
import './workbench.css';

function xmlNode(node: Document | Element): XmlNode {
  return {
    get value() {
      return node.textContent ?? '';
    },
    attr: (k) => ('getAttribute' in node ? node.getAttribute(k) : null),
    all: (k) => Array.from(node.getElementsByTagNameNS('*', k), xmlNode),
  };
}
function download(name: string, rows: string[][]) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(
    new Blob([new Uint8Array(workbook(rows))], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
  );
  link.download = name + '.xlsx';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 5000);
}
const states: Record<string, string> = {
  draft: '草稿',
  approved: '已批准',
  rejected: '已驳回',
  pending_approval: '待审批',
  converted: '已转单',
  confirmed: '待发货',
  shipped: '已发货',
  partial_shipped: '部分发货',
  partial_received: '部分收货',
  ordered: '待收货',
  received: '已收货',
  posted: '已过账',
  cancelled: '已取消',
};
const kinds = {
  quote: '报价单',
  sale: '销售单',
  purchase: '采购单',
  stocktake: '盘点单',
  stock: '库存单',
};
const moves: Record<string, string> = {
  sale_return: '销售退货',
  purchase_return: '采购退货',
  reverse: '红字冲销',
  fee_adjust: '加工费调整',
  cost_adjust: '成本调整',
  opening: '期初',
  sale_out: '销售出库',
  purchase_in: '收货入库',
  adjust: '盘点',
  assembly_in: '组装入库',
  assembly_out: '组装领料',
};
const money = (s: string) =>
  '¥' + Number(s).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const blank = (kind: Draft['kind']): Draft => ({
  kind,
  itemId: '',
  price: '',
  taxPct: null,
  partner: '',
  qty: '',
});
type Run = (op: string, input: Record<string, unknown>) => Promise<Reply | undefined>;
function Grid({ heads, children }: { heads: string[]; children: ReactNode }) {
  return (
    <div className="psi-scroll">
      <table>
        <thead>
          <tr>
            {heads.map((k) => (
              <th key={k}>{k}</th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}
type Tab =
  | '报价试算'
  | '备料核对'
  | '客户报价单'
  | '库存台账'
  | '出入库流水'
  | '采购比价'
  | '单据'
  | '报价规则';
const landing = (app: Application) =>
  app === inventory ? '库存台账' : app === sales ? '报价试算' : '采购比价';
export function Workbench({
  app,
  select,
  exit,
  bridge,
  space,
  children,
  reply,
  suggest,
  active,
  taskId,
}: {
  taskId?: string | null;
  active: boolean;
  app: Application;
  select: (app: Application) => void;
  exit: () => void;
  space: CompanySpace;
  bridge: EvoworkBridge;
  children: ReactNode;
  reply?: Reply | undefined;
  suggest: (q: string) => void;
}) {
  const pack = industryPack(space.profile.industryCode),
    general = pack.id === trade.id;
  const fields =
    pack.entityExtensions.item?.filter((e) => e.includeInExcel).map((e) => e.key) ?? [];
  const [revision, refreshBooks] = useState(0);
  const [tab, setTab] = useState<Tab>(landing(app)),
    [data, setData] = useState<Snapshot>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Draft>(blank(app === purchase ? 'purchase' : 'quote')),
    [editing, setEditing] = useState<RecordView>(),
    [sheet, setSheet] = useState<Sheet>('items');
  const [customer, setCustomer] = useState<Reply['customer']>(),
    [comparison, setComparison] = useState<Reply['comparison']>();
  const seq = useRef(0),
    locked = useRef(false),
    retry = useRef<{ hash: string; key: string } | undefined>(undefined);
  const fault = (e: unknown) => setError(e instanceof Error ? e.message : '读取失败，请重试');
  const reload = useCallback(async () => {
    if (app === finance) {
      refreshBooks((n) => n + 1);
      return;
    }
    const n = ++seq.current;
    try {
      const result = await bridge.ledgerCall!({ op: 'snapshot', input: { app } });
      if (seq.current === n) setData(result.data);
    } catch (e) {
      if (seq.current === n) {
        setData(undefined);
        fault(e);
      }
    }
  }, [bridge, app]);
  const seed = useRef<Draft | undefined>(undefined);
  const [expanded, setExpanded] = useState(true);
  function edit(d: Draft, doc?: RecordView) {
    setExpanded(!!doc || d.kind === 'purchase' || !d.itemId || d.taxPct === null);
    setDraft(d);
    setEditing(doc);
    setComparison(undefined);
    setCustomer(undefined);
    setError('');
    setTab(d.kind === 'purchase' ? '采购比价' : '报价试算');
  }
  useEffect(() => {
    setData(undefined);
    setComparison(undefined);
    setCustomer(undefined);
    setError('');
    setEditing(undefined);
    setExpanded(true);
    setDraft(seed.current ?? blank(app === purchase ? 'purchase' : 'quote'));
    seed.current = undefined;
    setTab(landing(app));
    void reload();
    return () => {
      seq.current++;
    };
  }, [app, reload]);
  useEffect(() => {
    if (!reply) return;
    if (reply.draft && reply.app !== inventory) {
      edit(reply.draft);
      setComparison(reply.comparison);
    }
    if (reply.recordId) {
      setTab('单据');
      void reload();
    }
  }, [reply]);
  const run: Run = async (op, input) => {
    if (locked.current) return;
    locked.current = true;
    setBusy(true);
    setError('');
    try {
      const hash = JSON.stringify([op, input]),
        key = retry.current?.hash === hash ? retry.current.key : crypto.randomUUID();
      retry.current = { hash, key };
      const res = await bridge.ledgerCall!({ op, input, key, taskId: taskId ?? null });
      retry.current = undefined;
      if (res.customer) {
        setCustomer(res.customer);
        setTab('客户报价单');
      } else if (op === 'preview') setComparison(res.comparison);
      else {
        if (op !== 'rules' && op !== 'master') {
          setTab('单据');
          setEditing(undefined);
        }
        await reload();
      }
      return res;
    } catch (e) {
      fault(e);
      return undefined;
    } finally {
      locked.current = false;
      setBusy(false);
    }
  };
  const mode: Sheet = app === inventory ? sheet : app === sales ? 'quote' : 'purchase';
  async function importFile(file: File) {
    setError('');
    try {
      if (!/\.(csv|xlsx)$/i.test(file.name) || file.size > 4194304)
        throw new Error('请选择 4 MB 以内的 CSV 或 XLSX 文件');
      const rows = readSheet(new Uint8Array(await file.arrayBuffer()), (xml) => {
        const doc = new DOMParser().parseFromString(xml, 'application/xml');
        if (doc.querySelector('parsererror')) throw new Error('无法读取工作表');
        return xmlNode(doc);
      });
      const input = imports(rows, mode, fields, pack.glossary.defaultUnit);
      if ('draft' in input && input.draft) {
        if (!data?.items.some((i) => i.id === input.draft.itemId))
          throw new Error('未找到该编码，请先导入档案');
        edit({
          ...input.draft,
          ...(draft.orderId && draft.itemId === input.draft.itemId
            ? { orderId: draft.orderId }
            : {}),
        });
      } else if (
        window.confirm('确认导入 ' + (rows.length - 1) + ' 行？期初库存及往来将立即入账。')
      )
        await run('master', input);
    } catch (e) {
      fault(e);
    }
  }
  const operate = data?.grants.includes(app);
  const columns = fields.filter((f) => data?.items.some((i) => i.extAttrs?.[f]));
  const g = data?.items.find((i) => i.id === draft.itemId);
  let result: ReturnType<typeof preview> | undefined;
  if (app === sales && g && data?.cost && draft.qty && draft.price && draft.taxPct !== null) {
    try {
      result = preview(data.items, data.rules, draft);
    } catch {
      result = undefined;
    }
  }
  const tabs: Tab[] =
    app === sales
      ? general
        ? ['报价试算', '客户报价单', '单据']
        : ['报价试算', '备料核对', '客户报价单', '单据']
      : app === inventory
        ? ['库存台账', '出入库流水', '单据']
        : ['采购比价', '单据'];
  if (space.profile.manager) tabs.push('报价规则');
  const manifest = applications.find((a) => a.id === app)!;
  const attach = app !== finance && (app !== inventory || (data?.manager && data.cost && operate));
  const importButton = attach && (
    <label className="psi-upload">
      导入表格
      <input
        hidden
        type="file"
        accept=".xlsx,.csv"
        onChange={(e) => {
          const file = e.currentTarget.files?.[0];
          if (file) void importFile(file);
          e.currentTarget.value = '';
        }}
      />
    </label>
  );
  return (
    <main className="psi" data-view={manifest.workbenchViewId}>
      <header>
        <strong>{pack.name}</strong>
        {applications
          .filter((a) => space.profile.grantedApps.some((g) => g.appId === a.id))
          .map((a) => (
            <button
              disabled={busy}
              key={a.id}
              aria-current={app === a.id}
              onClick={() => select(a.id)}
            >
              {general && a.id === inventory ? '商品库存' : a.name}
            </button>
          ))}
        <span />
        <button
          onClick={() => {
            setError('');
            void reload();
          }}
        >
          刷新
        </button>
        {app !== finance && (
          <button onClick={() => setTab('单据')}>{app === sales ? '询价列表' : '单据列表'}</button>
        )}
        {operate && app !== inventory && (
          <button
            className="primary"
            onClick={() => edit(blank(app === sales ? 'quote' : 'purchase'))}
          >
            ＋ {app === sales ? '新询价' : '新采购'}
          </button>
        )}
        <button onClick={exit}>返回工作台</button>
      </header>
      <div className="psi-body">
        <section className="psi-left">
          {reply?.calculation?.canSubmit && data?.cost && (
            <div className="psi-note">
              本机核价 · 单位成本 {money(reply.calculation.unitCost)} · 差额率{' '}
              {Number(reply.calculation.marginRatePct).toFixed(2)}% · 20% 毛利报价{' '}
              {reply.calculation.target && money(reply.calculation.target)}
            </div>
          )}
          {!active && (
            <div className="psi-feed">
              <strong>EvoWork</strong>
              <h2>{g ? g.id + ' · ' + manifest.name : manifest.name}</h2>
              <p>
                {app === finance
                  ? '按往来单位核对原单、退货抵减和收付款。核销前先确认流水与单据。'
                  : app === sales
                    ? result?.canSubmit && g
                      ? draft.partner +
                        ' · ' +
                        draft.qty +
                        ' ' +
                        g.unit +
                        ' · 每' +
                        g.unit +
                        ' ' +
                        draft.price +
                        ' 元'
                      : '填写询价条件，或将询价表拖到右侧。'
                    : app === inventory
                      ? '查看库存和订单缺口，核对备料后办理出入库。'
                      : '导入供应商报价，对照上次采购价核对涨幅。'}
              </p>
              {result?.canSubmit && (
                <>
                  <div className="psi-local">
                    <b>本机试算 · 不消耗积分</b>
                    {general ? (
                      <p>
                        可用库存 · {g?.available} {g?.unit}
                      </p>
                    ) : (
                      <>
                        <p>物料核对 · {result.rows.length} 项</p>
                        <p>
                          库存核对 · {result.rows.filter((r) => Number(r.gap) > 0).length} 项缺料
                        </p>
                      </>
                    )}
                    <p>报价核对 · {result.needsApproval ? '低于审批线' : '已达审批线'}</p>
                  </div>
                  <p>
                    单位成本 {money(result.unitCost)}，预计差额 {money(result.difference)}。保持 20%
                    毛利至少报 {result.target && money(result.target)}。
                  </p>
                </>
              )}
              <div className="psi-actions">
                {(app === finance
                  ? ['核对本月应收账款', '查看逾期单据']
                  : app === sales
                    ? [general ? '查询可用库存' : '核对材料缺口', '保持 20% 要报多少？']
                    : app === purchase
                      ? ['查最近采购价', '核对涨幅']
                      : ['查询可用库存', '查看待发货订单']
                ).map((q) => (
                  <button
                    key={q}
                    onClick={() =>
                      suggest(
                        [g?.id, draft.qty && draft.qty + g?.unit, q].filter(Boolean).join(' '),
                      )
                    }
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="psi-chat">{children}</div>
          <div className="psi-privacy">对话附件会发送给所选模型。右侧导入的表格在本机解析。</div>
        </section>
        {app === finance ? (
          <FinanceView
            focus={reply?.recordId}
            bridge={bridge}
            revision={revision}
            download={download}
          />
        ) : (
          <section
            className="psi-pane"
            onDragOver={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const file = e.dataTransfer.files[0];
              if (file && attach) void importFile(file);
            }}
          >
            <nav>
              {tabs.map((t) => (
                <button key={t} aria-current={t === tab} onClick={() => setTab(t)}>
                  {t}
                </button>
              ))}
            </nav>
            {error && (
              <div className="psi-note" role="alert">
                {error}
              </div>
            )}
            {!data ? (
              !error && <p>正在读取企业台账…</p>
            ) : (
              <>
                {data.readonly && <div className="psi-note">企业当前只读</div>}
                {app === purchase && operate && data.demand.length > 0 && (
                  <div className="psi-actions">
                    待采购补料{' '}
                    {data.demand.map((r) => (
                      <button
                        key={r.orderId + r.itemId}
                        onClick={() =>
                          edit({
                            ...blank('purchase'),
                            itemId: r.itemId,
                            qty: r.buyQty,
                            orderId: r.orderId,
                          })
                        }
                      >
                        {r.itemId} · {r.buyQty} · {r.orderId.slice(0, 8)}
                      </button>
                    ))}
                  </div>
                )}
                {tab === '单据' ? (
                  <Documents
                    focus={reply?.recordId}
                    data={data}
                    run={run}
                    busy={busy}
                    edit={edit}
                    buy={(orderId, itemId, qty) => {
                      seed.current = { ...blank('purchase'), itemId, qty, orderId };
                      select(purchase);
                    }}
                  />
                ) : tab === '报价规则' ? (
                  <RuleEditor
                    bridge={bridge}
                    key={data.rules.version}
                    data={data}
                    publish={(input) => run('rules', input)}
                    busy={busy}
                    consoleLink={() => space.act(() => bridge.openEnterpriseConsole!())}
                  />
                ) : tab === '客户报价单' ? (
                  <article>
                    {customer ? (
                      <>
                        <h2>产品报价单</h2>
                        {customerRows(customer).map((row, i) => (
                          <p key={i}>{row.join(' · ')}</p>
                        ))}
                        <button
                          className="primary"
                          onClick={() => download('产品报价单', customerRows(customer))}
                        >
                          导出客户版 Excel
                        </button>
                      </>
                    ) : (
                      <>
                        <p>请先保存询价并提交，审批通过后可在单据中生成客户报价单。</p>
                        <button onClick={() => setTab('单据')}>查看单据</button>
                      </>
                    )}
                  </article>
                ) : tab === '出入库流水' ? (
                  <article>
                    <Grid heads={['日期', '类型', '编码', '数量', '关联单号']}>
                      {data.movements.map((r, i) => (
                        <tr key={i}>
                          <td>{r.date.slice(0, 10)}</td>
                          <td>{moves[r.kind]}</td>
                          <td>{r.itemId}</td>
                          <td>{Number(r.qty)}</td>
                          <td title={r.orderId}>{r.orderId.slice(0, 8)}</td>
                        </tr>
                      ))}
                    </Grid>
                  </article>
                ) : tab === '库存台账' ? (
                  <article>
                    <h2>库存台账</h2>
                    <div className="psi-actions">
                      {attach && (
                        <>
                          <select value={sheet} onChange={(e) => setSheet(e.target.value as Sheet)}>
                            <option value="items">商品与期初库存</option>
                            {!general && <option value="boms">单层 BOM</option>}
                            <option value="balances">期初应收应付</option>
                          </select>
                          <button
                            onClick={() =>
                              download('导入模板', [
                                sheet === 'items'
                                  ? [...templates.items.slice(0, 10), ...fields]
                                  : templates[sheet],
                              ])
                            }
                          >
                            下载模板
                          </button>
                          {importButton}
                        </>
                      )}
                      <button
                        onClick={() =>
                          download('库存台账', [
                            ['编码', '名称', '现存', '已占', '可用', '安全库存', ...fields],
                            ...data.items.map((i) => [
                              i.id,
                              i.itemName,
                              i.onHand,
                              i.reserved,
                              i.available,
                              i.safetyStock,
                              ...fields.map((f) => String(i.extAttrs?.[f] ?? '')),
                            ]),
                          ])
                        }
                      >
                        导出台账
                      </button>
                    </div>
                    <Grid
                      heads={[
                        general ? '商品' : '商品 / 物料',
                        '现存',
                        '已占',
                        '可用',
                        '安全库存',
                        ...columns,
                        '',
                      ]}
                    >
                      {data.items.map((i) => (
                        <tr key={i.id}>
                          <td>
                            {i.id} · {i.itemName}
                            <small>
                              {i.unit} · {i.category}
                            </small>
                          </td>
                          <td>{i.onHand}</td>
                          <td>{i.reserved}</td>
                          <td className={i.belowSafety ? 'warn' : ''}>
                            {i.available}
                            {i.belowSafety ? ' · 偏低' : ''}
                          </td>
                          <td>{i.safetyStock}</td>
                          {columns.map((f) => (
                            <td key={f}>{String(i.extAttrs?.[f] ?? '')}</td>
                          ))}
                          <td>
                            {operate && (
                              <Posting
                                op="count"
                                batches={data.batches?.filter((b) => b.item === i.id)}
                                input={{ itemId: i.id }}
                                initial={i.onHand}
                                run={run}
                                disabled={busy}
                              />
                            )}
                          </td>
                        </tr>
                      ))}
                    </Grid>
                    {!data.items.length && (
                      <p>
                        {general
                          ? '暂无库存档案，请管理员导入商品与期初库存。'
                          : '暂无库存档案，请管理员先导入商品和物料，再导入 BOM。'}
                      </p>
                    )}
                  </article>
                ) : (
                  <article>
                    <div className={general ? 'psi-hero psi-general' : 'psi-hero'}>
                      <div>
                        <small>{editing?.id.slice(0, 8) ?? manifest.name} · 内部试算</small>
                        <h1>
                          {g ? g.id + ' ' + g.itemName : app === sales ? '新建询价' : '供应商报价'}
                        </h1>
                        <small>
                          {draft.partner || '待填写'} · {draft.qty || '—'} {g?.unit} ·{' '}
                          {draft.price || '—'} 元
                        </small>
                      </div>
                    </div>
                    {result?.canSubmit && (
                      <KpiStatGrid
                        items={[
                          { label: '报价总额', value: money(result.grossSales) },
                          { label: '直接成本', value: money(result.totalCost) },
                          {
                            label: '预计差额',
                            value: money(result.difference),
                            warning: Number(result.difference) < 0,
                          },
                          {
                            label: '差额率',
                            value: Number(result.marginRatePct).toFixed(2) + '%',
                            warning: result.needsApproval,
                          },
                        ]}
                      />
                    )}
                    <div className="psi-actions">
                      {app === sales ? (
                        <button onClick={() => setExpanded(!expanded)}>
                          {expanded ? '收起条件' : '调整条件'}
                        </button>
                      ) : (
                        <b>询价条件</b>
                      )}
                      <span />
                      <button
                        onClick={() =>
                          download('询价模板', [
                            general
                              ? templates[mode].map((v) =>
                                  ['型号', '物料编码'].includes(v) ? '商品编码' : v,
                                )
                              : templates[mode],
                          ])
                        }
                      >
                        下载模板
                      </button>
                      {importButton}
                    </div>
                    <div hidden={!expanded && !!result?.canSubmit}>
                      <div className="psi-form" onChange={() => setComparison(undefined)}>
                        {app === sales && (
                          <label>
                            单据类型
                            <select
                              value={draft.kind}
                              onChange={(e) =>
                                edit({ ...draft, kind: e.target.value as Draft['kind'] })
                              }
                            >
                              <option value="quote">报价单</option>
                              <option value="sale">直接销售订单</option>
                            </select>
                          </label>
                        )}
                        <label>
                          {app === sales ? '客户' : '供应商'}
                          <input
                            value={draft.partner}
                            onChange={(e) => setDraft({ ...draft, partner: e.target.value })}
                          />
                        </label>
                        <label>
                          {app === sales
                            ? pack.glossary.itemLabel
                            : general
                              ? '商品编码'
                              : '物料编码'}
                          <select
                            value={draft.itemId}
                            onChange={(e) => {
                              const { orderId: _, ...rest } = draft;
                              setDraft({ ...rest, itemId: e.target.value });
                            }}
                          >
                            <option value="">请选择</option>
                            {data.items
                              .filter((i) => app === purchase || i.itemType === 'sku')
                              .map((i) => (
                                <option value={i.id} key={i.id}>
                                  {i.id} · {i.itemName}{' '}
                                  {general && Object.values(i.extAttrs ?? {}).join(' ')}
                                </option>
                              ))}
                          </select>
                        </label>
                        {(
                          [
                            'qty',
                            'price',
                            'taxPct',
                            ...(g?.hasBom && app === sales ? ['loss' as const] : []),
                          ] as const
                        ).map((k) => (
                          <label key={k}>
                            {
                              {
                                qty: '数量',
                                price: '含税单价（元）',
                                taxPct: '税率（%）',
                                loss: '镜片损耗（%）',
                              }[k]
                            }
                            <input
                              inputMode="decimal"
                              placeholder={
                                k === 'loss' ? '按 BOM 或企业规则' : k === 'taxPct' ? '待确认' : ''
                              }
                              value={draft[k] ?? ''}
                              onChange={(e) => {
                                const value = e.target.value;
                                setDraft({
                                  ...draft,
                                  [k]:
                                    k === 'taxPct' && !value
                                      ? null
                                      : k === 'loss' && !value
                                        ? undefined
                                        : value,
                                });
                              }}
                            />
                          </label>
                        ))}
                      </div>
                    </div>
                    {!data.items.length && <p>请先在库存台账导入商品与期初库存。</p>}
                    {tab === '备料核对' && result ? (
                      <LedgerDataTable rows={result.rows} />
                    ) : result?.canSubmit && g ? (
                      <Cost
                        data={data}
                        g={g}
                        result={result}
                        draft={draft}
                        stock={() => setTab('备料核对')}
                      />
                    ) : result?.status === 'missing_cost' ? (
                      <div className="psi-note warn">缺少成本，请先补齐物料价格。</div>
                    ) : null}
                    {comparison && (
                      <div className={'psi-note ' + (comparison.needsApproval ? 'warn' : '')}>
                        {comparison.status === 'tax_pending'
                          ? '税率待确认'
                          : comparison.status === 'missing_reference'
                            ? '缺少原价参考，需人工复核'
                            : '同口径涨幅 ' +
                              Number(comparison.priceIncreasePct).toFixed(2) +
                              '% · ' +
                              (comparison.needsApproval
                                ? '超过预警线，请议价并提交审批'
                                : '未超过预警线')}
                      </div>
                    )}
                    <footer>
                      <small>规则 V{data.rules.version}</small>
                      <span />
                      {app === purchase && (
                        <button disabled={busy} onClick={() => void run('preview', { ...draft })}>
                          比价试算
                        </button>
                      )}
                      {operate && (app !== purchase || data.cost) && (
                        <button
                          className="primary"
                          disabled={
                            busy ||
                            !draft.partner ||
                            !draft.price ||
                            !draft.qty ||
                            !g ||
                            (app === sales && draft.taxPct === null)
                          }
                          onClick={() =>
                            void run('draft', {
                              draft,
                              ...(editing
                                ? { revision: { id: editing.id, rowVersion: editing.rowVersion } }
                                : {}),
                            })
                          }
                        >
                          {editing ? '保存新版本' : app === sales ? '保存试算' : '保存采购草稿'}
                        </button>
                      )}
                    </footer>
                  </article>
                )}
              </>
            )}
          </section>
        )}
      </div>
    </main>
  );
}
function Cost({
  data,
  result,
  draft,
  g,
  stock,
}: {
  data: Snapshot;
  g: Snapshot['items'][number];
  draft: Draft;
  result: Extract<ReturnType<typeof preview>, { canSubmit: true }>;
  stock: () => void;
}) {
  const lines = breakdown(result, g, data.items, draft.qty);
  const gaps = result.rows.filter((r) => Number(r.gap) > 0);
  return (
    <>
      <h3>成本构成</h3>
      <div className="psi-strip">
        {lines.map((l, i) => (
          <i key={i} style={{ flexGrow: Number(l.total) }} />
        ))}
      </div>
      <Grid heads={['成本项', '计算依据', '单位成本', '小计']}>
        {lines.map((l, i) => (
          <tr key={i}>
            <td>{l.name}</td>
            <td>{l.basis}</td>
            <td>{money(l.unit)}</td>
            <td>{money(l.total)}</td>
          </tr>
        ))}
        <tr>
          <th>合计</th>
          <td />
          <th>{money(result.unitCost)}</th>
          <th>{money(result.totalCost)}</th>
        </tr>
      </Grid>
      <div className={'psi-note ' + (result.needsApproval ? 'warn' : '')}>
        {result.needsApproval
          ? '低于审批线 ' +
            data.rules.floor +
            '%，需负责人确认。' +
            (result.minimum ? '建议至少报 ' + result.minimum + ' 元。' : '')
          : '差额率达到 ' + data.rules.floor + '% 审批线。'}
      </div>
      {!!gaps.length && (
        <button className="warn" onClick={stock}>
          {gaps.length} 项缺料，查看采购建议 〉
        </button>
      )}
    </>
  );
}
function Documents({
  focus,
  data,
  busy,
  run,
  edit,
  buy,
}: {
  data: Snapshot;
  busy: boolean;
  run: Run;
  focus?: string | undefined;
  edit: (d: Draft, r: RecordView) => void;
  buy: (order: string, item: string, n: string) => void;
}) {
  const [filter, setFilter] = useState('');
  const docs = data.docs
    .filter((d) => !filter || d.status === filter)
    .sort((a, b) => Number(b.id === focus) - Number(a.id === focus));
  return (
    <>
      <div className="psi-actions">
        <b>单据列表</b>
        <span />
        <select value={filter} onChange={(e) => setFilter(e.target.value)}>
          <option value="">全部状态</option>
          {[...new Set(data.docs.map((d) => d.status))].map((s) => (
            <option value={s} key={s}>
              {states[s]}
            </option>
          ))}
        </select>
      </div>
      {!docs.length && <article>暂无单据</article>}
      {docs.map((d) => {
        const { id, rowVersion, kind, status } = d;
        const ref = { id, rowVersion },
          can = data.grants.includes(
            kind === 'purchase'
              ? purchase
              : kind === 'sale' || kind === 'quote'
                ? sales
                : inventory,
          );
        const stock = data.grants.includes(inventory),
          g = data.items.find((i) => i.id === d.itemId);

        const act = (op: string, name: string) => (
          <button
            disabled={busy}
            className={op === 'reject' || op === 'cancel' ? '' : 'primary'}
            onClick={() => {
              if (
                ['approve', 'reject', 'confirm', 'convert', 'cancel', 'adjust'].includes(op) &&
                !window.confirm('确认' + name + '？')
              )
                return;
              void run(op, ref);
            }}
          >
            {name}
          </button>
        );
        const gap = d.shortages.find((r) => r.itemId === d.itemId)?.gap;
        const total = d.result;
        return (
          <article key={id}>
            <div className="psi-actions">
              <b>
                {kinds[d.kind]} · {id.slice(0, 8)} · V{d.contentVersion}
              </b>
              <span />
              {d.source === 'agent' && <small>AI 草稿来源</small>}
              <strong>{states[status]}</strong>
            </div>
            <p>
              {d.partner} · {d.itemId} {g?.itemName} · {d.qty} {g?.unit}{' '}
              {d.price !== undefined && kind !== 'stocktake' ? ' × ' + money(d.price) : ''}
              {Number(d.fulfilled) > 0 ? ' · 已完成 ' + d.fulfilled : ''}
            </p>
            {total?.canSubmit && (
              <div className={'psi-note ' + (total.needsApproval ? 'warn' : '')}>
                总成本 {money(total.totalCost)} · 差额率 {Number(total.marginRatePct).toFixed(2)}% ·
                {total.needsApproval ? '低于审批线' : '达到审批线'}
              </div>
            )}
            {d.comparison?.needsApproval && (
              <div className="psi-note warn">
                {d.comparison.status === 'tax_pending'
                  ? '税率待确认'
                  : d.comparison.status === 'missing_reference'
                    ? '缺少原价参考，需人工复核'
                    : '涨幅 ' +
                      Number(d.comparison.priceIncreasePct).toFixed(2) +
                      '%，需负责人确认'}
              </div>
            )}
            {d.shortages.map((r) => (
              <div key={r.itemId} className="psi-actions">
                <span>
                  {r.itemId} · 已占 {r.held} · {Number(r.gap) > 0 ? '缺 ' + r.gap : '齐套'}
                </span>
                {Number(r.gap) > 0 &&
                  (r.itemId !== d.itemId || !d.canAssemble) &&
                  (data.grants.includes(purchase) ? (
                    <button onClick={() => buy(id, r.itemId, r.buyQty)}>采购补料 {r.buyQty}</button>
                  ) : (
                    (can || stock) && (
                      <button
                        disabled={busy || r.requested}
                        onClick={() => void run('handoff', { ...ref, itemId: r.itemId })}
                      >
                        {r.requested ? '已交办采购' : '交办采购补料'}
                      </button>
                    )
                  ))}
              </div>
            ))}
            <footer>
              {can &&
                ['draft', 'pending_approval', 'approved', 'rejected'].includes(status) &&
                kind !== 'stocktake' &&
                kind !== 'stock' &&
                d.price !== undefined && (
                  <button
                    disabled={busy}
                    onClick={() =>
                      edit(
                        {
                          kind: kind as Draft['kind'],
                          partner: d.partner,
                          itemId: d.itemId,
                          price: d.price!,
                          taxPct: d.taxPct,
                          qty: d.qty,
                          ...(d.loss !== undefined ? { loss: d.loss } : {}),
                          ...(d.orderId ? { orderId: d.orderId } : {}),
                        },
                        d,
                      )
                    }
                  >
                    调整条件
                  </button>
                )}
              {can &&
                status === 'draft' &&
                act('submit', d.needsApproval ? '提交审批' : '提交确认')}
              {can && d.canReview && (
                <>
                  {act('reject', '驳回')}
                  {act('approve', '批准')}
                </>
              )}
              {kind === 'quote' &&
                ['approved', 'converted'].includes(status) &&
                act('export', '生成客户报价单')}
              {can &&
                status === 'approved' &&
                (kind === 'quote'
                  ? act('convert', '转销售订单')
                  : kind === 'stocktake'
                    ? act('adjust', '盘点过账')
                    : act('confirm', kind === 'sale' ? '确认接单' : '下达采购'))}
              {stock && ['confirmed', 'partial_shipped'].includes(status) && (
                <>
                  {d.canAssemble && gap && Number(gap) > 0 && (
                    <Posting
                      op="assemble"
                      batches={data.batches?.filter(
                        (b) => b.item !== d.itemId && d.shortages.some((r) => r.itemId === b.item),
                      )}
                      input={ref}
                      initial={gap}
                      run={run}
                      disabled={busy}
                      materials={d.shortages
                        .filter((r) => r.itemId !== d.itemId)
                        .map((r) => r.itemId)}
                    />
                  )}
                  <Posting
                    op="ship"
                    batches={data.batches?.filter((b) => b.item === d.itemId)}
                    input={ref}
                    initial={d.remaining}
                    run={run}
                    disabled={busy}
                  />
                </>
              )}
              {stock && ['ordered', 'partial_received'].includes(status) && (
                <Posting op="receive" input={ref} initial={d.remaining} run={run} disabled={busy} />
              )}
              {can &&
                ['confirmed', 'partial_shipped', 'ordered', 'partial_received'].includes(status) &&
                act('cancel', '取消剩余订单')}
            </footer>
          </article>
        );
      })}
    </>
  );
}
function Posting({
  op,
  input,
  initial,
  materials = [],
  batches = [],
  run,
  disabled,
}: {
  op: 'assemble' | 'ship' | 'receive' | 'count';
  input: Record<string, string | number>;
  initial: string;
  materials?: string[];
  batches?: Snapshot['batches'];
  run: Run;
  disabled: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const name = { assemble: '组装入库', ship: '发货出库', receive: '收货入库', count: '盘点' }[op];
  return (
    <>
      <button
        disabled={disabled}
        className={op === 'count' ? '' : 'primary'}
        onClick={() => dialog.current?.showModal()}
      >
        {name}
      </button>
      <dialog ref={dialog} aria-label={name}>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const qty = String(f.get('qty'));
            const actual = Object.fromEntries(
              materials.map((id, i) => [id, f.get('material' + i)]).filter(([, n]) => n),
            );
            const extra =
              op === 'assemble'
                ? {
                    actual,
                    ...(f.get('processor') ? { processor: f.get('processor') } : {}),
                    ...(f.get('reason') ? { reason: f.get('reason') } : {}),
                  }
                : {};
            dialog.current?.close();
            const selected = Object.fromEntries(
              [...new Set(batches.map((b) => b.item))]
                .map((item) => [item, f.getAll('batch-' + item)] as const)
                .filter(([, ids]) => ids.length),
            );
            void run(op, {
              ...input,
              ...(Object.keys(selected).length
                ? { batches: op === 'count' ? selected[String(input.itemId)] : selected }
                : {}),
              ...(op === 'count' ? { counted: qty } : { qty }),
              ...extra,
              ...(f.get('due') ? { due: f.get('due') } : {}),
              ...(f.get('expiry') ? { expiry: f.get('expiry') } : {}),
            });
          }}
        >
          <h2>{name}</h2>
          <div className="psi-form">
            <label>
              {op === 'count' ? '实盘数量' : '本次数量'}
              <input required name="qty" defaultValue={initial} inputMode="decimal" />
            </label>
            {batches.length > 0 && (
              <fieldset className="psi-batches">
                <legend>指定批次 / 工单{op === 'count' ? '（仅盘亏）' : ''}</legend>
                <small>按列表顺序扣减勾选批次</small>
                {batches.map((b) => (
                  <label key={b.id}>
                    <input type="checkbox" name={'batch-' + b.item} value={b.id} />
                    {b.item} · 批次 {b.id} · 余 {b.qty} · {b.day}
                    {b.stock && <small>单号 {b.stock}</small>}
                    {b.order_id && <small>订单 {b.order_id}</small>}
                  </label>
                ))}
              </fieldset>
            )}
            {op !== 'count' && (
              <label>
                约定到期日
                <input name="due" type="date" />
              </label>
            )}
            {(op === 'receive' || op === 'assemble') && (
              <label>
                批次有效期至
                <input name="expiry" type="date" />
              </label>
            )}
            {op === 'assemble' && (
              <>
                <label>
                  加工商
                  <input name="processor" placeholder="有委外时必填" />
                </label>
                {materials.map((id, i) => (
                  <label key={id}>
                    {id} 实际领料
                    <input name={'material' + i} placeholder="按 BOM 计算" inputMode="decimal" />
                  </label>
                ))}
                <label>
                  差异原因
                  <input name="reason" />
                </label>
              </>
            )}
          </div>
          <footer>
            <button type="button" onClick={() => dialog.current?.close()}>
              取消
            </button>
            <button className="primary" disabled={disabled}>
              确认{name}
            </button>
          </footer>
        </form>
      </dialog>
    </>
  );
}
