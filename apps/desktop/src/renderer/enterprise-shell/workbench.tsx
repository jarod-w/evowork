import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { KpiStatGrid, LedgerDataTable } from '@evowork/industrial-ui';
import {
  applications,
  csv,
  negotiation,
  csvReport,
  quoteSummary,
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
  ambiguousRates,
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
function saveBlob(filename: string, blob: Blob) {
  const a = document.createElement('a');
  a.download = filename;
  a.href = URL.createObjectURL(blob);
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function report(name: string, rows: string[][]) {
  saveBlob(name + '.csv', new Blob([csvReport(rows)], { type: 'text/csv;charset=utf-8' }));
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
function costSource(s: string) {
  return (
    (
      { inventoryCost: '库存成本', lastBuyPrice: '最近采购价', standardCost: '标准成本' } as Record<
        string,
        string
      >
    )[s] ?? '缺成本'
  );
}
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
type ViewProps = {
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
};
const views = {
  'psi-sales-quote-view': (props: ViewProps) => <LedgerView {...props} app={sales} />,
  'psi-inventory-view': (props: ViewProps) => <LedgerView {...props} app={inventory} />,
  'psi-purchase-view': (props: ViewProps) => <LedgerView {...props} app={purchase} />,
  'psi-finance-view': (props: ViewProps) => <LedgerView {...props} app={finance} />,
} satisfies Record<
  (typeof applications)[number]['workbenchViewId'],
  (props: ViewProps) => ReactNode
>;
export function Workbench(props: ViewProps) {
  const manifest = applications.find((a) => a.id === props.app)!;
  const View = views[manifest.workbenchViewId];
  return <View {...props} />;
}
function LedgerView({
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
}: ViewProps) {
  const pack = industryPack(space.profile.industryCode),
    general = pack.id === trade.id;
  const fields =
    pack.entityExtensions.item?.filter((e) => e.includeInExcel).map((e) => e.key) ?? [];
  const [revision, refreshBooks] = useState(0);
  const [tab, setTab] = useState<Tab>(landing(app)),
    [snapshot, setSnapshot] = useState<{ app: Application; data: Snapshot }>(),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  // 切换应用的首次渲染先于重载 effect，不能让导入控件读到上一份台账。
  const data = snapshot?.app === app ? snapshot.data : undefined;
  const [draft, setDraft] = useState<Draft>(blank(app === purchase ? 'purchase' : 'quote')),
    [editing, setEditing] = useState<RecordView>(),
    [sheet, setSheet] = useState<Sheet>('items');
  const [extraLines, more] = useState<Draft[]>([]),
    [customerRefs, keepRefs] = useState<Record<string, unknown>>(),
    [notice, say] = useState('');
  const lines = [
    draft,
    ...extraLines.map((d) => ({ ...d, kind: draft.kind, partner: draft.partner })),
  ];
  const [customer, setCustomer] = useState<Reply['customer']>(),
    [comparison, setComparison] = useState<Reply['comparison']>();
  const [inventorySearch, setInventorySearch] = useState(''),
    [inventoryFilter, setInventoryFilter] = useState('');
  const [movementPages, setMovementPages] = useState<string[]>([]);
  const shortageIds = new Set(
    data?.docs.flatMap((doc) =>
      doc.kind === 'sale'
        ? doc.shortages
            .filter((r) => Number(r.gap) > 0 && !(doc.canAssemble && r.itemId === doc.itemId))
            .map((r) => r.itemId)
        : [],
    ),
  );
  const inventoryItems = (data?.items ?? []).filter(
    (i) =>
      [i.id, i.itemName, i.category]
        .join(' ')
        .toLowerCase()
        .includes(inventorySearch.trim().toLowerCase()) &&
      (inventoryFilter === 'short'
        ? shortageIds.has(i.id)
        : inventoryFilter === 'low'
          ? i.belowSafety
          : true),
  );
  const lastDraft = useRef('');
  lastDraft.current = JSON.stringify(draft);
  const seq = useRef(0),
    locked = useRef(false),
    retry = useRef<{ hash: string; key: string } | undefined>(undefined);
  const fault = (e: unknown) => setError(e instanceof Error ? e.message : '读取失败，请重试');
  const reload = useCallback(
    async (pages: string[] = []) => {
      if (app === finance) {
        refreshBooks((n) => n + 1);
        return;
      }
      const n = ++seq.current;
      try {
        const beforeMovement = pages.at(-1);
        const result = await bridge.ledgerCall!({
          op: 'snapshot',
          input: { app, ...(beforeMovement ? { beforeMovement } : {}) },
        });
        if (seq.current === n) {
          setSnapshot(result.data ? { app, data: result.data } : undefined);
          setMovementPages(pages);
        }
      } catch (e) {
        if (seq.current === n) {
          setSnapshot(undefined);
          fault(e);
        }
      }
    },
    [bridge, app],
  );
  const seed = useRef<Draft | undefined>(undefined);
  const [expanded, setExpanded] = useState(true);
  const [localCard, setLocalCard] = useState<{
    calculation?: Reply['calculation'] | undefined;
    requirements?: Reply['requirements'] | undefined;
    app?: Application | undefined;
  }>();
  function edit(d: Draft, doc?: RecordView) {
    more(
      doc?.groupId && data
        ? groupOf(data, doc)
            .slice(1)
            .map((row) => asDraft(row))
        : [],
    );
    setExpanded(!!doc || d.kind === 'purchase' || !d.itemId || d.taxPct === null);
    setDraft(d);
    setEditing(doc);
    setComparison(undefined);
    setCustomer(undefined);
    setError('');
    setTab(d.kind === 'purchase' ? '采购比价' : '报价试算');
  }
  useEffect(() => {
    more([]);
    say('');
    setSnapshot(undefined);
    setComparison(undefined);
    setCustomer(undefined);
    setError('');
    setEditing(undefined);
    setExpanded(true);
    setLocalCard(undefined);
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
    if (reply.budgetWarning) {
      setError('草稿已保存，但关联任务积分失败，请核对消费明细。');
      return;
    }
    if (reply.calculation || reply.requirements) {
      setLocalCard((prev) => ({
        app: reply.app ?? prev?.app,
        calculation: reply.calculation ?? prev?.calculation,
        requirements: reply.requirements ?? prev?.requirements,
      }));
    }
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
    say('');
    setError('');
    try {
      const hash = JSON.stringify([op, input]),
        key = retry.current?.hash === hash ? retry.current.key : crypto.randomUUID();
      retry.current = { hash, key };
      const res = await bridge.ledgerCall!({ op, input, key, taskId: taskId ?? null });
      retry.current = undefined;
      if (op === 'archive_quote') {
        say('已归档至工作成果');
        return res;
      }
      if (res.customer) {
        keepRefs(input);
        setCustomer(res.customer);
        setTab('客户报价单');
      } else if (op === 'preview') {
        if (JSON.stringify(input) === lastDraft.current) setComparison(res.comparison);
      } else {
        if (op !== 'rules' && op !== 'master' && op !== 'bom_status') {
          setTab('单据');
          more([]);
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
  async function importRows(rows: string[][]) {
    const input = imports(rows, mode, fields, pack.glossary.defaultUnit);
    const rates = ambiguousRates(rows);
    if (
      rates.length &&
      !window.confirm(
        '表中有未标明百分号的小数，将按 ' +
          rates.slice(0, 4).join('、') +
          (rates.length > 4 ? ' 等' : '') +
          ' 导入。若 0.13 表示 13%，请取消并在表中填写 13%。确认继续？',
      )
    )
      return;
    if ('draft' in input && input.draft) {
      if (
        (input.lines ?? [input.draft]).some(
          (line) => !data?.items.some((i) => i.id === line.itemId),
        )
      )
        throw new Error('未找到该编码，请先导入档案');
      edit({
        ...input.draft,
        ...(draft.orderId && draft.itemId === input.draft.itemId ? { orderId: draft.orderId } : {}),
      });
      more(input.lines?.slice(1) ?? []);
    } else if (
      window.confirm(
        '确认导入 ' +
          (rows.length - 1) +
          ' 行？期初库存及往来将立即入账。' +
          ('balances' in input
            ? '未填写往来类型时，应收归为客户，应付归为供应商。加工商须明确选择，同一单位的等额原单须填写不同来源单号。'
            : ''),
      )
    )
      await run('master', input);
  }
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
      await importRows(rows);
    } catch (e) {
      fault(e);
    }
  }
  async function importPastedText(text: string) {
    setError('');
    try {
      const normalized =
        text.includes('\t') && !text.includes(',')
          ? text
              .split(/\r?\n/)
              .map((line) =>
                line
                  .split('\t')
                  .map((cell) => '"' + cell.replaceAll('"', '""') + '"')
                  .join(','),
              )
              .join('\n')
          : text;
      const rows = csv(normalized);
      if (rows.length < 2) return;
      await importRows(rows);
    } catch (e) {
      fault(e);
    }
  }
  const operate = data?.grants.includes(app);
  const columns = fields.filter((f) => data?.items.some((i) => i.extAttrs?.[f]));
  const g = data?.items.find((i) => i.id === draft.itemId);
  const multi = lines.length > 1;
  const totals = data && app === sales ? quoteSummary(data, lines) : undefined;
  const requirements = totals?.requirements ?? [];
  const gaps = requirements.filter((r) => Number(r.gap) > 0);
  let result = totals?.results[0];
  if (
    !totals &&
    !multi &&
    app === sales &&
    data?.cost &&
    g &&
    draft.qty &&
    draft.price &&
    draft.taxPct !== null
  ) {
    try {
      result = preview(data.items, data.rules, draft);
    } catch {
      result = undefined;
    }
  }
  const proposal = () =>
    extraLines.length
      ? run('draft_lines', {
          lines,
          ...(editing ? { refs: groupOf(data!, editing).map(toRef) } : {}),
        })
      : run('draft', { draft, ...(editing ? { revision: toRef(editing) } : {}) });
  async function produce() {
    if (
      !totals ||
      !window.confirm('保存并提交当前报价？超线时需负责人审批，负责人本人提交将记录直批。')
    )
      return;
    const saved = await proposal();
    if (!saved?.recordId) return;
    const refs = (r: Reply) =>
      r.records ? { refs: r.records } : { id: r.recordId, rowVersion: r.rowVersion };
    const submitted = await run('submit', refs(saved));
    if (!submitted?.recordId) return;
    const current = (
      await bridge.ledgerCall!({ op: 'snapshot', input: { app: sales } })
    ).data?.docs.find((d) => d.id === submitted.recordId);
    if (current?.status === 'approved') await run('export', refs(submitted));
  }
  async function deliver(format: 'Excel' | 'CSV' | 'PDF') {
    if (!customerRefs || busy) return;
    setBusy(true);
    setError('');
    try {
      const res = await bridge.ledgerCall!({
        op: format === 'PDF' ? 'quote_pdf' : 'export',
        input: customerRefs,
      });
      if (res.pdf)
        saveBlob(
          '产品报价单.pdf',
          new Blob([new Uint8Array(res.pdf)], { type: 'application/pdf' }),
        );
      else if (res.customer)
        (format === 'CSV' ? report : download)('产品报价单', customerRows(res.customer));
      else throw new Error('请重新生成客户报价单');
    } catch (e) {
      setCustomer(undefined);
      fault(e);
    } finally {
      setBusy(false);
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
              {a.id === inventory ? (general ? '商品库存' : '库存管理') : a.name}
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
          {localCard?.calculation?.canSubmit && data?.cost && (
            <div className="psi-note">
              本机核价 · 单位成本 {money(localCard.calculation.unitCost)} · 差额率{' '}
              {Number(localCard.calculation.marginRatePct).toFixed(2)}%
              {localCard.calculation.minimum
                ? ' · 最低达标价 ' + money(localCard.calculation.minimum)
                : ''}
              {localCard.calculation.target
                ? ' · 20% 毛利报价 ' + money(localCard.calculation.target)
                : ''}
            </div>
          )}
          {(app === inventory || app === sales) && localCard?.requirements?.length ? (
            <div className="psi-local">
              <b>备料核对</b>
              {localCard.requirements.map((r) => (
                <p key={r.itemId} data-warning={Number(r.gap) > 0}>
                  {r.itemId} · 需 {r.need} · 可用 {r.available} · 缺 {r.gap} · 建议采购 {r.buyQty}
                </p>
              ))}
            </div>
          ) : null}
          {!active && (
            <div className="psi-feed">
              {app === sales && totals && tab !== '单据' ? (
                <p className="psi-request">
                  {draft.partner} ·{' '}
                  {multi
                    ? lines.length + ' 行询价'
                    : g?.id +
                      ' × ' +
                      draft.qty +
                      ' ' +
                      g?.unit +
                      '，每' +
                      g?.unit +
                      ' ' +
                      draft.price +
                      ' 元'}
                  ，核对成本和备料。
                </p>
              ) : null}
              <strong>EvoWork</strong>
              {!(app === sales && totals && tab !== '单据') && (
                <>
                  <h2>
                    {multi
                      ? manifest.name + ' · ' + lines.length + ' 行明细'
                      : g
                        ? g.id + ' · ' + manifest.name
                        : manifest.name}
                  </h2>
                  <p>
                    {app === finance
                      ? '按往来单位核对原单、退货抵减和收付款。核销前先确认流水与单据。'
                      : app === sales
                        ? multi
                          ? draft.partner + ' · 整单试算'
                          : result?.canSubmit && g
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
                </>
              )}
              {tab === '单据' && app === sales ? (
                <div className="psi-local">
                  <b>仓库助手 · 销售订单</b>
                  <p data-warning={shortageIds.size > 0}>
                    {shortageIds.size ? '缺料 ' + shortageIds.size + ' 种' : '暂无缺料'}
                  </p>
                  <p>已预占的物料按订单核对，待组装数量见右侧单据。</p>
                </div>
              ) : multi && totals ? (
                <div className="psi-local">
                  <b>本机试算 · 不消耗积分</b>
                  <p data-warning={gaps.length > 0}>
                    整单核对 {requirements.length} 项 · {gaps.length} 项不足
                  </p>
                  <p>
                    整单报价 {money(totals.grossSales)} · 预计差额 {money(totals.difference)}
                  </p>
                  <p data-warning={totals.needsApproval}>
                    {totals.needsApproval ? '有明细低于审批线，整单需审批' : '全部明细达到审批线'}
                  </p>
                </div>
              ) : (
                !multi &&
                result?.canSubmit && (
                  <>
                    <div className="psi-local psi-progress">
                      <div>
                        3 项核对已完成 <small>本机试算 · 不消耗积分</small>
                      </div>
                      <details>
                        <summary>
                          <b>采购助手</b>
                          <small>
                            {g?.hasBom
                              ? '已核对 ' + result.rows.length + ' 项物料成本'
                              : '已核对商品成本'}{' '}
                            · 单位成本 {money(result.unitCost)}
                          </small>
                        </summary>
                        {result.rows.map((r) => (
                          <p key={r.itemId}>
                            {r.itemId} · {money(r.unitCost!)} 元 / 单位 · {costSource(r.source)}
                          </p>
                        ))}
                        {draft.materialRef && <p>询价参考 {draft.materialRef} 元，仅供核对</p>}
                      </details>
                      <details>
                        <summary>
                          <b>仓库助手</b>
                          <small>
                            {gaps.length
                              ? '缺 ' + gaps.length + ' 项，展开查看建议采购量'
                              : '库存充足'}{' '}
                            · 已核对 {requirements.length} 项
                          </small>
                        </summary>
                        {requirements.map((r) => (
                          <p key={r.itemId} data-warning={Number(r.gap) > 0}>
                            {r.itemId} 需 {r.need} · 可用 {r.available} · 缺 {r.gap} · 建议采购{' '}
                            {r.buyQty}
                          </p>
                        ))}
                      </details>
                      <details>
                        <summary>
                          <b>报价助手</b>
                          <small>
                            差额率 {Number(result.marginRatePct).toFixed(2)}% ·{' '}
                            {result.needsApproval ? '低于审批线，需审批' : '已达审批线'}
                          </small>
                        </summary>
                        差额率 {Number(result.marginRatePct).toFixed(2)}% · 审批线{' '}
                        {data?.rules.floor}%
                      </details>
                    </div>
                    <p>
                      单位成本 {money(result.unitCost)}，预计差额 {money(result.difference)}。保持
                      20% 毛利至少报 {result.target && money(result.target)}。
                    </p>
                  </>
                )
              )}
            </div>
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
                  suggest([g?.id, draft.qty && draft.qty + g?.unit, q].filter(Boolean).join(' '))
                }
              >
                {q}
              </button>
            ))}
          </div>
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
            onPaste={(e) => {
              if (!attach) return;
              const target = e.target as HTMLElement | null;
              if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;
              const text = e.clipboardData.getData('text/plain');
              if (text.includes('\n') && (text.includes(',') || text.includes('\t'))) {
                e.preventDefault();
                void importPastedText(text);
              }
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
                    buying={app === purchase}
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
                        {(['Excel', 'CSV', 'PDF'] as const).map((f) => (
                          <button
                            className={f === 'Excel' ? 'primary' : ''}
                            key={f}
                            disabled={busy}
                            onClick={() => void deliver(f)}
                          >
                            导出客户版 {f}
                          </button>
                        ))}
                        {data.cost && operate && customerRefs && (
                          <button
                            disabled={busy}
                            onClick={() => {
                              if (confirm('将已审批的客户版 Excel 归档到企业对象存储？'))
                                void run('archive_quote', customerRefs);
                            }}
                          >
                            归档报价单
                          </button>
                        )}
                        {notice && <p role="status">{notice}</p>}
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
                    <div className="psi-actions">
                      <button
                        disabled={movementPages.length === 0}
                        onClick={() => void reload(movementPages.slice(0, -1))}
                      >
                        上一页
                      </button>
                      <span aria-live="polite">
                        第 {movementPages.length + 1} 页 · 本页 {data.movements.length} 条
                      </span>
                      <button
                        disabled={!data.movementCursor}
                        onClick={() =>
                          data.movementCursor &&
                          void reload([...movementPages, data.movementCursor])
                        }
                      >
                        下一页
                      </button>
                    </div>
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
                    {attach && !!data.bomVersions?.length && (
                      <details>
                        <summary>BOM 版本管理</summary>
                        <p>首次导入自动生效，后续版本需手动启用。原单保留核价快照。</p>
                        {data.bomVersions.map((b) => (
                          <div key={b.itemId + b.version} className="psi-actions">
                            <details>
                              <summary>
                                {b.itemId} · V{b.version} · {b.active ? '生效中' : '未生效'}
                              </summary>
                              基数 {b.formula.baseQty} · 自有 {b.formula.inhouse} · 委外{' '}
                              {b.formula.outside}
                              {b.formula.lines.map((l, i) => (
                                <p key={i}>
                                  {l.itemId} × {l.qtyPerBase} · 损耗{' '}
                                  {l.lossPct == null ? '按企业规则' : l.lossPct + '%'}
                                </p>
                              ))}
                            </details>
                            <button
                              disabled={busy}
                              onClick={() => {
                                if (
                                  confirm(
                                    '确认' +
                                      (b.active ? '停用' : '启用') +
                                      b.itemId +
                                      ' 的 V' +
                                      b.version +
                                      '？将影响后续核价。',
                                  )
                                )
                                  void run('bom_status', {
                                    itemId: b.itemId,
                                    version: b.version,
                                    current:
                                      data.items.find((m) => m.id === b.itemId)?.formula?.version ??
                                      null,
                                    active: !b.active,
                                  });
                              }}
                            >
                              {b.active ? '停用' : '启用'}
                            </button>
                          </div>
                        ))}
                      </details>
                    )}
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
                      <input
                        type="search"
                        aria-label="搜索库存"
                        placeholder="搜索编码、名称或分类"
                        value={inventorySearch}
                        onChange={(e) => setInventorySearch(e.target.value)}
                      />
                      <select
                        aria-label="库存状态"
                        value={inventoryFilter}
                        onChange={(e) => setInventoryFilter(e.target.value)}
                      >
                        <option value="">全部库存</option>
                        <option value="short">订单缺料</option>
                        <option value="low">低于安全库存</option>
                      </select>
                      <button
                        onClick={() => download('库存台账', inventoryRows(inventoryItems, fields))}
                      >
                        导出台账
                      </button>
                      <button
                        onClick={() => report('库存台账', inventoryRows(inventoryItems, fields))}
                      >
                        导出 CSV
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
                      {inventoryItems.map((i) => (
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
                                holds={data.holds?.filter((h) => h.item === i.id)}
                                reserved={i.reserved}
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
                    {data.items.length > 0 && !inventoryItems.length && (
                      <p role="status">没有符合条件的库存档案</p>
                    )}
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
                        <small>
                          {(editing?.groupId ?? editing?.id)?.slice(0, 8) ?? manifest.name}{' '}
                          <b className="psi-internal">内部试算</b>
                          {multi && ' · 明细 1 / 共 ' + lines.length + ' 行'}
                        </small>
                        <h1>
                          {g ? g.id + ' ' + g.itemName : app === sales ? '新建询价' : '供应商报价'}
                        </h1>
                        <small>
                          {draft.partner || '待填写'} · {draft.qty || '—'} {g?.unit} ·{' '}
                          {draft.price || '—'} 元
                        </small>
                      </div>
                    </div>
                    {multi && app === sales && (
                      <div className={'psi-note ' + (totals?.needsApproval ? 'warn' : '')}>
                        {!totals
                          ? '请补齐各行试算条件'
                          : totals.needsApproval
                            ? '整单汇总 · 有明细低于审批线，整单需审批'
                            : '整单汇总 · 全部明细达到审批线'}
                      </div>
                    )}
                    {totals && (
                      <KpiStatGrid
                        items={[
                          { label: '报价总额', value: money(totals.grossSales) },
                          { label: '直接成本', value: money(totals.totalCost) },
                          {
                            label: '预计差额',
                            value: money(totals.difference),
                            warning: Number(totals.difference) < 0,
                          },
                          {
                            label: '差额率',
                            value:
                              totals.marginRatePct === null
                                ? '—'
                                : Number(totals.marginRatePct).toFixed(2) + '%',
                            warning: totals.needsApproval,
                          },
                        ]}
                      />
                    )}
                    <div className="psi-actions">
                      {result?.canSubmit && tab === '报价试算' && <h3>成本构成</h3>}
                      <span />
                      {app === sales ? (
                        <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
                          {expanded ? '收起条件' : '调整条件'}
                        </button>
                      ) : (
                        <b>询价条件</b>
                      )}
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
                      <div className="psi-form">
                        {app === sales && (
                          <label>
                            单据类型
                            <select
                              disabled={!!editing}
                              value={draft.kind}
                              onChange={(e) =>
                                setDraft({ ...draft, kind: e.target.value as Draft['kind'] })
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
                            onChange={(e) => {
                              setComparison(undefined);
                              setDraft({ ...draft, partner: e.target.value });
                            }}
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
                              setComparison(undefined);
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
                                setComparison(undefined);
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
                    {extraLines.map((_, i) => (
                      <ExtraLine
                        key={i}
                        index={i + 2}
                        result={totals?.results[i + 1]}
                        bridge={bridge}
                        data={data}
                        line={lines[i + 1]!}
                        update={(v) => more(extraLines.map((r, n) => (i === n ? v : r)))}
                        remove={
                          editing ? undefined : () => more(extraLines.filter((_, n) => n !== i))
                        }
                      />
                    ))}
                    {operate && !editing && lines.length < 100 && (
                      <button onClick={() => more([...extraLines, blank(draft.kind)])}>
                        ＋ 添加明细
                      </button>
                    )}
                    {!data.items.length && <p>请先在库存台账导入商品与期初库存。</p>}
                    {tab === '备料核对' && result ? (
                      <>
                        <h3>整单备料核对 · {gaps.length} 项不足</h3>
                        <LedgerDataTable rows={requirements} />
                        {requirements.map((r) => (
                          <p key={r.itemId}>
                            {r.itemId} · 包装 {data.items.find((m) => m.id === r.itemId)?.packSize}{' '}
                            · 预计余料 {r.leftover}
                          </p>
                        ))}
                      </>
                    ) : result?.canSubmit && g ? (
                      <>
                        {multi && <h3>明细 1 · {draft.itemId}</h3>}
                        <Cost
                          gapCount={gaps.length}
                          data={data}
                          g={g}
                          result={result}
                          draft={draft}
                          stock={() => setTab('备料核对')}
                        />
                      </>
                    ) : result?.status === 'missing_cost' ? (
                      <div className="psi-note warn">缺少成本，请先补齐物料价格。</div>
                    ) : null}
                    <Negotiation draft={draft} comparison={comparison} />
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
                            lines.some(
                              (l) =>
                                !l.partner ||
                                !l.price ||
                                !l.qty ||
                                !l.itemId ||
                                (app === sales && l.taxPct === null),
                            ) ||
                            !draft.price ||
                            !draft.qty ||
                            !g ||
                            (app === sales && draft.taxPct === null)
                          }
                          onClick={() => void proposal()}
                        >
                          {editing ? '保存新版本' : app === sales ? '保存试算' : '保存采购草稿'}
                        </button>
                      )}
                      {operate && app === sales && draft.kind === 'quote' && totals && (
                        <button
                          className="primary"
                          disabled={busy || !draft.partner.trim()}
                          onClick={() => void produce().catch(fault)}
                        >
                          {totals.needsApproval ? '提交审批' : '生成报价单'}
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
  gapCount,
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
  gapCount: number;
  stock: () => void;
}) {
  const lines = breakdown(result, g, data.items, draft.qty);

  return (
    <>
      {draft.materialRef && <p>核心材料参考价 {draft.materialRef} 元 · 仅供核对，不替换台账成本</p>}
      <div className="psi-strip">
        {lines.map((l, i) => (
          <i key={i} style={{ flexGrow: Number(l.total) }} />
        ))}
      </div>
      <Grid heads={['成本项', '计算依据', '单位成本', '小计']}>
        {lines.map((l, i) => (
          <tr key={i}>
            <td>
              <details>
                <summary>{l.name}</summary>
                {result.rows[i] ? (
                  <>
                    {costSource(result.rows[i]!.source)} · {result.rows[i]!.itemId} ·{' '}
                    {result.details
                      .filter((x) => x.itemId === result.rows[i]!.itemId)
                      .map(
                        (x) =>
                          x.lossPct +
                          '% 损耗（' +
                          { override: '本单', bom: 'BOM', rule: '企业规则' }[x.lossSource] +
                          '）',
                      )
                      .join('、')}
                  </>
                ) : g.formula ? (
                  'BOM V' + (g.formula.version ?? 1) + ' · 余料预留比例 ' + data.rules.risk + '%'
                ) : g.inventoryCost != null ? (
                  '库存成本'
                ) : g.lastBuyPrice != null ? (
                  '最近采购价'
                ) : (
                  '标准成本'
                )}
              </details>
            </td>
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
      <details>
        <summary>审批依据 · 规则 V{data.rules.version}</summary>差额率 =（不含税销售额 − 总成本）÷
        不含税销售额。低于 {data.rules.floor}% 需审批。
        {result.minimum && <>达标价 {result.minimum} 元。</>}
      </details>
      {!!gapCount && (
        <button className="warn" onClick={stock}>
          整单 {gapCount} 项缺料，查看采购建议 〉
        </button>
      )}
    </>
  );
}
function Documents({
  buying,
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
  buying: boolean;
  focus?: string | undefined;
  edit: (d: Draft, r: RecordView) => void;
  buy: (order: string, item: string, n: string) => void;
}) {
  const [filter, setFilter] = useState('');
  const docs = data.docs
    .filter((d) => !filter || d.status === filter)
    .sort(
      (a, b) =>
        Number(b.id === focus) - Number(a.id === focus) ||
        (a.groupId && a.groupId === b.groupId ? (a.lineNo ?? 0) - (b.lineNo ?? 0) : 0),
    );
  const purchases = () => [
    ['采购单号', '行号', '版本', '供应商', '编码', '数量', '含税单价', '税率 (%)', '已收', '状态'],
    ...docs
      .filter((d) => d.kind === 'purchase')
      .map((d) => [
        d.groupId ?? d.id,
        String(d.lineNo ?? 1),
        String(d.contentVersion),
        d.partner,
        d.itemId,
        d.qty,
        d.price ?? '',
        d.taxPct ?? '',
        d.fulfilled,
        states[d.status] ?? d.status,
      ]),
  ];
  return (
    <>
      <div className="psi-actions">
        <b>单据列表</b>
        {buying && data.cost && data.grants.includes(purchase) && !!docs.length && (
          <>
            <button onClick={() => download('采购报表', purchases())}>导出 Excel</button>
            <button onClick={() => report('采购报表', purchases())}>导出 CSV</button>
          </>
        )}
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
        const group = groupOf(data, d),
          head = group[0]?.id === d.id;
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
                (['approve', 'reject', 'confirm', 'convert', 'cancel', 'adjust'].includes(op) ||
                  (op === 'submit' && group.some((r) => r.needsApproval && r.canDirect))) &&
                !window.confirm('确认' + name + '？')
              )
                return;
              void run(op, d.groupId && op !== 'cancel' ? { refs: group.map(toRef) } : ref);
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
                {kinds[d.kind]} · {(d.groupId ?? id).slice(0, 8)}{' '}
                {d.groupId && ' · 第 ' + d.lineNo + ' 行 · ' + id.slice(0, 8)} · V{d.contentVersion}
                {d.direct && ' · 负责人直批'}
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
            {d.requirements && (
              <details>
                <summary>报价时整单备料核对</summary>
                <LedgerDataTable rows={d.requirements} />
              </details>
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
                  {r.itemId} · 已占 {r.held} ·{' '}
                  {Number(r.gap) > 0
                    ? r.itemId === d.itemId && d.canAssemble
                      ? '待组装 ' + r.gap
                      : '缺 ' +
                        r.gap +
                        (r.merged
                          ? ' · 同单合并补料'
                          : Number(r.buyQty) === 0
                            ? ' · 已有采购覆盖'
                            : '')
                    : '齐套'}
                </span>
                {(Number(r.buyQty) > 0 || (r.merged && !data.grants.includes(purchase))) &&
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
            <Negotiation
              draft={d.kind === 'purchase' && d.price ? asDraft(d) : undefined}
              comparison={d.comparison}
            />
            {d.countBook !== undefined && (
              <p>
                账面 {d.countBook} · 实盘 {d.qty}{' '}
                {d.countValue != null && ' · 差异金额 ' + money(d.countValue)}{' '}
                {d.reason && ' · ' + d.reason}
                {Object.entries(d.reductions ?? {}).map(([order, n]) => (
                  <small key={order}>
                    {' '}
                    · 释放 {order.slice(0, 8)} 预占 {n}
                  </small>
                ))}
              </p>
            )}
            <footer>
              {head &&
                can &&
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
                          ...(d.materialRef ? { materialRef: d.materialRef } : {}),
                          ...(d.orderId ? { orderId: d.orderId } : {}),
                        },
                        d,
                      )
                    }
                  >
                    调整条件
                  </button>
                )}
              {head &&
                can &&
                status === 'draft' &&
                (group.some((r) => r.needsApproval) && group.some((r) => r.delegatedByBoss) ? (
                  <small>请由起草人提交，负责人随后审批</small>
                ) : (
                  act(
                    'submit',
                    (d.groupId ? '整单' : '') +
                      (group.some((r) => r.needsApproval)
                        ? group.every((r) => r.canDirect)
                          ? '负责人直批'
                          : '提交审批'
                        : '提交确认'),
                  )
                ))}
              {head && can && d.canReview && (
                <>
                  {act('reject', '驳回')}
                  {act('approve', '批准')}
                </>
              )}
              {head &&
                kind === 'quote' &&
                ['approved', 'converted'].includes(status) &&
                act('export', '生成客户报价单')}
              {head &&
                can &&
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
  holds = [],
  reserved = '0',
  run,
  disabled,
}: {
  op: 'assemble' | 'ship' | 'receive' | 'count';
  input: Record<string, string | number>;
  initial: string;
  materials?: string[];
  batches?: Snapshot['batches'];
  holds?: Snapshot['holds'];
  reserved?: string | undefined;
  run: Run;
  disabled: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [physical, count] = useState(initial);
  const name = { assemble: '组装入库', ship: '发货出库', receive: '收货入库', count: '盘点' }[op];
  return (
    <>
      <button
        disabled={disabled}
        className={op === 'count' ? '' : 'primary'}
        onClick={() => {
          count(initial);
          dialog.current?.querySelector('form')?.reset();
          dialog.current?.showModal();
        }}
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
              ...(op === 'count'
                ? {
                    counted: qty,
                    reductions: holds
                      .map((h) => ({ order: h.order, qty: f.get('release-' + h.order) }))
                      .filter((h) => Number(h.qty) > 0),
                    ...(f.get('reason') ? { reason: f.get('reason') } : {}),
                  }
                : { qty }),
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
              <input
                required
                name="qty"
                defaultValue={initial}
                onChange={(e) => count(e.target.value)}
                inputMode="decimal"
              />
            </label>
            {op === 'count' && (
              <label>
                盘点差异原因
                <input name="reason" maxLength={100} />
              </label>
            )}
            {op === 'count' && Number(physical) < Number(reserved) && (
              <fieldset className="psi-batches">
                <legend>选择释放预占的订单</legend>
                <p>
                  已预占 {reserved}，需释放{' '}
                  {Number((Number(reserved) - Number(physical)).toFixed(4))}
                </p>
                {holds.map((h) => (
                  <label key={h.order}>
                    订单 {(h.groupId ?? h.order).slice(0, 8)}{' '}
                    {h.lineNo ? '第 ' + h.lineNo + ' 行 · ' + h.order.slice(0, 8) : ''} · 已占{' '}
                    {h.qty}
                    <input
                      type="number"
                      min="0"
                      step="0.0001"
                      max={h.qty}
                      name={'release-' + h.order}
                    />
                  </label>
                ))}
                {!holds.length && <small>请联系可查看相关订单的负责人办理。</small>}
              </fieldset>
            )}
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

function groupOf(data: Snapshot, d: RecordView) {
  return d.groupId
    ? data.docs
        .filter((row) => row.groupId === d.groupId)
        .sort((a, b) => (a.lineNo ?? 0) - (b.lineNo ?? 0))
    : [d];
}
function toRef({ id, rowVersion }: RecordView) {
  return { id, rowVersion };
}
function asDraft(row: RecordView): Draft {
  const { kind, itemId, qty, partner, price, taxPct, loss, orderId, materialRef } = row;
  if (kind === 'stock' || kind === 'stocktake') throw new Error('请在库存台账中操作');
  return {
    kind,
    itemId,
    qty,
    partner,
    price: price ?? '',
    taxPct,
    ...(loss ? { loss } : {}),
    ...(materialRef ? { materialRef } : {}),
    ...(orderId ? { orderId } : {}),
  };
}
function Negotiation({
  draft,
  comparison,
}: {
  draft: Draft | undefined;
  comparison: Reply['comparison'];
}) {
  if (!draft || comparison?.status !== 'compared' || !comparison.targetPrice) return null;
  return (
    <Target
      key={JSON.stringify([draft, comparison])}
      draft={draft}
      comparison={comparison}
      initial={comparison.targetPrice}
    />
  );
}
function Target({
  draft,
  comparison,
  initial,
}: {
  draft: Draft;
  comparison: Extract<NonNullable<Reply['comparison']>, { status: 'compared' }>;
  initial: string;
}) {
  const [target, setTarget] = useState(initial);
  const totals = negotiation(draft, comparison, target);
  return (
    <div className="psi-note warn">
      <b>议价建议</b>
      <p>
        同口径参考价 ¥{initial} · 预警线上限 ¥{comparison.ceilingPrice}
      </p>
      <label>
        目标含税单价（元）
        <input value={target} inputMode="decimal" onChange={(e) => setTarget(e.target.value)} />
      </label>
      {totals ? (
        <>
          <p>
            原采购金额 {money(totals.before)} · 供应商报价 {money(totals.offer)} · 目标采购金额{' '}
            {money(totals.proposed)}
          </p>
          <p>
            相对报价预计节省 {money(totals.saved)} · 相对原价增支 {money(totals.increase)}
          </p>
          <b>建议话术</b>
          <p>{totals.script}</p>
          <small>仅供沟通参考，调整目标不会更改单据或发送消息。</small>
        </>
      ) : (
        <p>请输入大于零的单价，最多六位小数</p>
      )}
    </div>
  );
}
function ExtraLine({
  result,
  index,
  bridge,
  data,
  line,
  update,
  remove,
}: {
  result: ReturnType<typeof preview> | undefined;
  index: number;
  bridge: EvoworkBridge;
  data: Snapshot;
  line: Draft;
  update: (d: Draft) => void;
  remove: (() => void) | undefined;
}) {
  const [trial, setTrial] = useState<{
    key: string;
    value?: Reply['comparison'];
    error?: string;
  }>();
  const key = JSON.stringify(line),
    c = trial?.key === key ? trial.value : undefined;
  const goods = data.items.find((i) => i.id === line.itemId),
    buying = line.kind === 'purchase';
  return (
    <article>
      <div className="psi-actions">
        <b>明细 {index}</b>
        <span />
        {remove && <button onClick={remove}>删除明细</button>}
      </div>
      <div className="psi-form">
        <label>
          {buying ? '采购编码' : '商品编码'}
          <select
            value={line.itemId}
            onChange={(e) => {
              const { orderId: _, ...d } = line;
              update({ ...d, itemId: e.target.value });
            }}
          >
            <option value="">请选择</option>
            {data.items
              .filter((i) => buying || i.itemType === 'sku')
              .map((i) => (
                <option key={i.id} value={i.id}>
                  {i.id} · {i.itemName}
                </option>
              ))}
          </select>
        </label>
        {(['qty', 'price', 'taxPct', 'loss'] as const).map((k) =>
          k === 'loss' && (!goods?.hasBom || buying) ? null : (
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
                value={line[k] ?? ''}
                onChange={(e) => {
                  const v = e.target.value;
                  update({
                    ...line,
                    [k]: k === 'taxPct' && !v ? null : k === 'loss' && !v ? undefined : v,
                  });
                }}
              />
            </label>
          ),
        )}
      </div>
      {result?.canSubmit && (
        <p>
          总成本 {money(result.totalCost)} · 差额率 {Number(result.marginRatePct).toFixed(2)}% ·{' '}
          {result.needsApproval ? '低于审批线' : '达到审批线'}
        </p>
      )}
      {data.cost && line.materialRef && (
        <p>核心材料参考价 {line.materialRef} 元 · 仅供核对，不替换台账成本</p>
      )}
      {buying && data.cost && (
        <button
          onClick={() =>
            void bridge.ledgerCall!({ op: 'preview', input: { ...line } })
              .then((r) => setTrial({ key, value: r.comparison }))
              .catch(() => setTrial({ key, error: '请核对明细后重试' }))
          }
        >
          比价试算
        </button>
      )}
      {trial?.key === key && trial.error}
      {c && (
        <p>
          {c.status === 'compared'
            ? '同口径涨幅 ' + Number(c.priceIncreasePct).toFixed(2) + '%'
            : c.status === 'tax_pending'
              ? '税率待确认'
              : '缺少原价参考'}{' '}
          · {c.needsApproval ? '需审批' : '未超过预警线'}
        </p>
      )}
      <Negotiation draft={line} comparison={c} />
    </article>
  );
}

function inventoryRows(items: Snapshot['items'], fields: string[]) {
  return [
    ['编码', '名称', '现存', '已占', '可用', '安全库存', ...fields],
    ...items.map((i) => [
      i.id,
      i.itemName,
      i.onHand,
      i.reserved,
      i.available,
      i.safetyStock,
      ...fields.map((f) => String(i.extAttrs?.[f] ?? '')),
    ]),
  ];
}
