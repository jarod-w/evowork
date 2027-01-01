import { useState, useEffect } from 'react';
import {
  applications,
  type Application,
  type HistoryEntry,
  type Reply,
  type WorkEntry,
} from '@evowork/industrial-runtime';
import type { LibraryDataView, ProfileView, TaskRowView } from '../../shared/ipc.js';
import type { EvoworkBridge } from '../app.js';
import { renderIcon } from '../components/icons.js';
import './management.css';

type Activity = {
  revision?: number | undefined;
  newTask: () => void;
  profile: Extract<ProfileView, { kind: 'enterprise' }>;
  bridge: EvoworkBridge;
  tasks: readonly TaskRowView[];
  open: (id: string) => void;
  industrial: (app: Application, id?: string) => void;
};
const labels: Record<string, string> = {
  quote: '报价单',
  purchase: '采购单',
  sale: '销售单',
  stocktake: '盘点单',
  stock: '库存单',
  manual: '手动创建',
  automation: '自动化',
  auto: '自动化',
  collab: '业务协作',
  cli: '命令行',
  agent: 'AI 草稿',
  pending_approval: '待审批',
  pending: '待确认',
  planning: '规划中',
  running: '执行中',
  budget_paused: '预算暂停',
  completed: '已完成',
  failed: '失败',
  waiting_data: '待补数据',
  idle: '空闲',
  archived: '已归档',
  interrupted: '已中断',
  direct: '负责人直批',
  submitted: '提交审批',
  within_limit: '未超红线',
  approved: '已批准',
  rejected: '已驳回',
  historical: '历史版本',
  draft: '草稿',
  converted: '已转单',
  confirmed: '待发货',
  shipped: '已发货',
  partial_shipped: '部分发货',
  partial_received: '部分收货',
  ordered: '待收货',
  received: '已收货',
  posted: '已过账',
  cancelled: '已取消',
  quotation_carried: '沿用报价审批',
};
const label = (key: string) => labels[key] ?? key;
const date = (value: string | number) => new Date(value).toLocaleString('zh-CN');
function useActivity({ profile, bridge }: Activity, op: 'tasks' | 'history', revision = 0) {
  const [response, set] = useState<Reply>(),
    [error, fail] = useState(false);
  useEffect(() => {
    let current = true;
    set(undefined);
    fail(false);
    if (
      bridge.ledgerCall &&
      profile.grantedApps.some((g) => applications.some((a) => a.id === g.appId))
    )
      void bridge
        .ledgerCall({ op, input: {} })
        .then((r) => {
          if (current) set(r);
        })
        .catch(() => {
          if (current) fail(true);
        });
    else set({});
    return () => {
      current = false;
    };
  }, [bridge, profile, op, revision]);
  return {
    response,
    message: error ? '暂时无法读取企业单据，请刷新或核对授权。' : response ? '' : '正在读取…',
  };
}
function workName(t: WorkEntry) {
  const title = t.kind === 'quote' ? '询价' : label(t.kind);
  return [
    t.partner,
    t.item ? t.item + ' ' + title : title,
    t.lineNo ? '第 ' + t.lineNo + ' 行' : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
export function RecentResults(props: Activity) {
  const { response, message } = useActivity(props, 'tasks', props.revision);
  const entries = [
    ...props.tasks
      .filter((t) => t.hasArtifacts)
      .map((t) => ({
        key: 'local:' + t.id,
        time: t.updatedAt,
        title: t.title || '未命名任务',
        info: t.timeLabel,
        version: '',
        go: () => props.open(t.id),
      })),
    ...(response?.tasks ?? [])
      .filter(
        (t) =>
          t.doc &&
          t.version &&
          ['approved', 'posted', 'shipped', 'received', 'converted'].includes(
            t.documentStatus ?? '',
          ),
      )
      .map((t) => ({
        key: 'doc:' + t.id,
        time: Date.parse(t.date),
        title: workName(t),
        info: label(t.kind) + ' · ' + date(t.date),
        version: 'V' + t.version,
        go: () => props.industrial(t.app, t.doc!),
      })),
  ]
    .sort((a, b) => b.time - a.time)
    .slice(0, 5);
  return (
    <>
      {entries.map((r) => (
        <button key={r.key} className="ew-business-row" onClick={r.go}>
          {renderIcon('file-text')}
          <span>
            {r.title}
            <small>{r.info}</small>
          </span>
          <em>{r.version} 〉</em>
        </button>
      ))}
      {message && <p role="status">{message}</p>}
      {!message && !entries.length && <p>暂无工作成果</p>}
    </>
  );
}
export function TaskCenter(props: Activity & { queue: NonNullable<Reply['queue']> }) {
  const { tasks, open, profile, industrial, queue } = props;
  const { response, message } = useActivity(props, 'tasks', props.revision);
  const [tab, select] = useState('全部'),
    [status, filter] = useState(''),
    [source, from] = useState(''),
    [search, query] = useState('');
  const paused = new Set(profile.pauses.map((r) => r.localTaskId));
  const rows = [
    ...tasks.map((t) => ({
      key: 'local' + t.id,
      title: t.title || '未命名任务',
      detail: '',
      owner: '我',
      status: paused.has(t.id) ? 'budget_paused' : t.status,
      source: t.source === 'automation' ? 'auto' : (t.source ?? 'manual'),
      time: t.updatedAt,
      go: () => open(t.id),
    })),
    ...(response?.tasks ?? []).map((t) => ({
      key: t.id,
      title: workName(t),
      detail: [t.qty && t.qty + (t.unit ?? ''), (t.groupId ?? t.doc)?.slice(0, 8)]
        .filter(Boolean)
        .join(' · '),
      owner: t.owner === profile.userId ? '我' : (profile.memberNames?.[t.owner] ?? '其他成员'),
      status: t.status,
      source: t.source,
      time: Date.parse(t.date),
      go: () => industrial(t.app, t.doc ?? undefined),
    })),
    ...queue
      .filter((r) => response && !response.tasks?.some((t) => t.id === r.id))
      .map((r) => ({
        key: r.id,
        title: r.itemId + ' · ' + r.action,
        detail: '',
        owner: '我',
        status: 'pending',
        source: 'collab',
        time: 0,
        go: () => industrial(r.app, r.id),
      })),
  ].sort((a, b) => b.time - a.time);
  const candidates = rows.filter(
    (r) =>
      (!status || status === r.status) &&
      (!source || r.source === source) &&
      [
        r.title,
        r.key,
        r.detail,
        r.owner,
        r.owner === '我' ? profile.memberName : '',
        label(r.status),
        label(r.source),
      ]
        .join(' ')
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  const inTab = (r: (typeof rows)[number], tab: string) =>
    tab === '全部' ||
    (tab === '已完成'
      ? r.status === 'completed'
      : tab === '待我确认'
        ? r.status === 'pending' || queue.some((q) => q.id === r.key && q.action === '待我审批')
        : r.status === 'running' ||
          (r.source === 'collab' && r.status !== 'completed' && r.status !== 'failed'));
  const shown = candidates.filter((r) => inTab(r, tab));
  return (
    <section className="ew-business-card ew-manage">
      <div className="ew-task-filters">
        <div className="ew-business-tabs">
          {['全部', '待我确认', '协作中', '已完成'].map((t) => (
            <button
              key={t}
              aria-current={tab === t}
              onClick={() => {
                select(t);
                filter('');
              }}
            >
              {t} <small>{candidates.filter((r) => inTab(r, t)).length}</small>
            </button>
          ))}
        </div>
        <div className="ew-activity-tools">
          <input
            type="search"
            placeholder="搜索任务或负责人"
            value={search}
            onChange={(e) => query(e.target.value)}
          />
          <select
            aria-label="任务状态"
            value={status}
            onChange={(e) => {
              filter(e.target.value);
              select('全部');
            }}
          >
            <option value="">全部状态</option>
            {[
              ...new Set([
                'pending_approval',
                'running',
                'budget_paused',
                'completed',
                ...rows.map((r) => r.status),
              ]),
            ].map((s) => (
              <option key={s} value={s}>
                {label(s)}
              </option>
            ))}
          </select>
          <select aria-label="任务来源" value={source} onChange={(e) => from(e.target.value)}>
            <option value="">全部来源</option>
            {[...new Set(rows.map((r) => r.source))].map((s) => (
              <option key={s} value={s}>
                {label(s)}
              </option>
            ))}
          </select>
        </div>
      </div>
      {message && <p role="status">{message}</p>}
      {!shown.length && !message && <p>暂无符合条件的任务</p>}
      {shown.map((r) => (
        <button key={r.key} className="ew-business-row" onClick={r.go}>
          {renderIcon('file-text')}
          <span>
            <b>{r.title}</b>
            <small>
              负责人{' '}
              {r.owner === '我'
                ? profile.memberName
                  ? profile.memberName + '（我）'
                  : '我'
                : r.owner}{' '}
              · {label(r.source)}
              {r.detail && ' · ' + r.detail} {r.time ? date(r.time) : ''}
            </small>
          </span>
          <em data-status={r.status}>{label(r.status)}</em> 〉
        </button>
      ))}
    </section>
  );
}
export function Results(props: Activity & { library: () => void }) {
  const { bridge, industrial, library, open } = props;
  const [local, tab] = useState(true),
    [category, categorize] = useState(''),
    [search, query] = useState(''),
    [selected, select] = useState(''),
    [revision, reload] = useState(0);
  const [files, list] = useState<LibraryDataView['rows']>([]),
    [error, fail] = useState(''),
    [busy, lock] = useState(false);
  const { response, message } = useActivity(props, 'history', revision);
  const history = response?.history ?? [];
  const matches = (s: string) => s.toLowerCase().includes(search.trim().toLowerCase());
  const docs = history.filter((r) =>
    matches(
      [r.item, r.id, r.groupId, r.partner, label(r.kind), ...r.files.map((f) => f.name)].join(' '),
    ),
  );
  const key = (r: HistoryEntry) => r.id + ':' + r.version;
  const current = docs.find((r) => key(r) === selected) ?? docs[0];
  useEffect(() => {
    let active = true;
    if (local)
      void bridge
        .getLibrary()
        .then((r) => {
          if (active) list(r.rows.filter((f) => f.source === 'artifact'));
        })
        .catch(() => {
          if (active) fail('无法读取本机资料库');
        });
    return () => {
      active = false;
    };
  }, [local, bridge, revision]);
  async function act(fn: () => Promise<void>) {
    if (busy) return;
    lock(true);
    fail('');
    try {
      await fn();
    } catch (e) {
      fail(e instanceof Error ? e.message : '操作失败，请重试');
    } finally {
      lock(false);
    }
  }
  async function attach(d: HistoryEntry, file: File) {
    if (
      !file.size ||
      file.size > 16 * 1024 * 1024 ||
      !/[.](pdf|xlsx|csv|png|jpe?g)$/i.test(file.name)
    )
      throw new Error('请选择 16 MB 以内的 PDF、Excel、CSV 或图片');
    if (
      !window.confirm(
        '将「' +
          file.name +
          '」上传至企业对象存储，关联单据 ' +
          d.id.slice(0, 8) +
          ' V' +
          d.version +
          '？',
      )
    )
      return;
    await bridge.ledgerCall!({
      op: 'archive_upload',
      input: {
        doc: d.id,
        version: d.version,
        name: file.name,
        bytes: new Uint8Array(await file.arrayBuffer()),
      },
    });
    reload((n) => n + 1);
  }
  async function download(id: string, name: string) {
    const r = await bridge.ledgerCall!({ op: 'archive_download', input: { id } });
    if (!r.bytes) throw new Error('无法下载附件');
    const a = document.createElement('a');
    a.download = name;
    a.href = URL.createObjectURL(new Blob([new Uint8Array(r.bytes)]));
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }
  const fileType = (name: string) =>
    /\.(jpe?g|png|gif|webp|svg|bmp|avif|heic)$/i.test(name)
      ? '图片'
      : /\.(mp4|mov|avi|webm|mkv|m4v)$/i.test(name)
        ? '视频'
        : /\.(pdf|docx?|xlsx?|pptx?|csv|txt|md|rtf|html)$/i.test(name)
          ? '文档'
          : '其他';
  const shown = files.filter(
    (r) => matches(r.name) && (!category || category === fileType(r.name)),
  );
  return (
    <main className="ew-business ew-manage">
      <header>
        <b>工作成果</b>
        <span>打开成果查看依据、复用方法或跟进业务。</span>
        <button
          onClick={() => {
            reload((n) => n + 1);
            fail('');
          }}
        >
          刷新
        </button>
        <button className="ew-business-enter" onClick={props.newTask}>
          ＋ 新建任务
        </button>
      </header>
      <div className="ew-business-body">
        <section className="ew-business-card">
          <div className="ew-business-tabs">
            {['本机交付文件', '业务台账'].map((t, i) => (
              <button
                key={t}
                aria-current={local === (i === 0)}
                onClick={() => {
                  tab(i === 0);
                  query('');
                  fail('');
                }}
              >
                {t}
              </button>
            ))}
          </div>
          <div className="ew-activity-tools">
            <input
              type="search"
              placeholder={local ? '搜索文件' : '搜索单据、编码或往来单位'}
              value={search}
              onChange={(e) => query(e.target.value)}
            />
            {local && (
              <select
                aria-label="文件类型"
                value={category}
                onChange={(e) => categorize(e.target.value)}
              >
                <option value="">全部类型</option>
                {['图片', '视频', '文档', '其他'].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            )}
            {local && <button onClick={library}>打开资料库 〉</button>}
          </div>
          {error && <p role="alert">{error}</p>}
          {local ? (
            <>
              {!shown.length && <p>暂无匹配的本机交付文件</p>}
              {shown.map((f) => (
                <div key={f.id} className="ew-business-row">
                  <button
                    onClick={() => void act(() => bridge.openResultFile({ artifactId: f.id }))}
                  >
                    {renderIcon('file-text')} {f.name}
                  </button>
                  <small>{date(f.accessedAt)}</small>
                  {f.threadId && <button onClick={() => open(f.threadId!)}>查看任务</button>}
                </div>
              ))}
            </>
          ) : message ? (
            <p role="status">{message}</p>
          ) : !current ? (
            <p>暂无匹配的单据</p>
          ) : (
            <div className="ew-business-grid">
              <div>
                {docs.map((r) => (
                  <button
                    key={key(r)}
                    className="ew-business-row"
                    aria-current={key(r) === key(current)}
                    onClick={() => select(key(r))}
                  >
                    <span>
                      {label(r.kind)} · {(r.groupId ?? r.id).slice(0, 8)}{' '}
                      {r.lineNo ? '第 ' + r.lineNo + ' 行' : ''} · V{r.version}
                      <small>
                        {r.partner} · {r.item} · {date(r.date)}
                      </small>
                    </span>
                    <em>{label(r.status)}</em>
                  </button>
                ))}
              </div>
              <div className="ew-trace">
                <h2>
                  {label(current.kind)} · {(current.groupId ?? current.id).slice(0, 8)}{' '}
                  {current.lineNo ? '第 ' + current.lineNo + ' 行' : ''} · V{current.version}
                </h2>
                <p>
                  {current.partner} · {current.item} × {current.qty}
                </p>
                {current.price != null && (
                  <p>
                    含税单价 ¥{current.price} · 税率{' '}
                    {current.taxPct == null ? '待确认' : current.taxPct + '%'}
                  </p>
                )}
                {current.cost && (
                  <p>
                    总成本 ¥{current.cost} · 差额率 {current.margin}%
                  </p>
                )}
                {current.loss != null && <p>损耗率 {current.loss}%</p>}
                {current.increase != null && <p>同口径涨幅 {current.increase}%</p>}
                {current.book != null && (
                  <p>
                    账面 {current.book} · 实盘 {current.qty}
                    {current.countValue != null && ' · 差异金额 ¥' + current.countValue}
                  </p>
                )}
                {current.reason && <p>原因 · {current.reason}</p>}
                {Object.entries(current.released ?? {}).map(([id, n]) => (
                  <p key={id}>
                    释放预占 · {id.slice(0, 8)} × {n}
                  </p>
                ))}
                <p>{current.decisions.map(label).join(' → ') || label(current.status)}</p>
                <div className="ew-business-tabs">
                  {history
                    .filter((r) => r.id === current.id)
                    .map((r) => (
                      <button
                        aria-current={r.version === current.version}
                        key={r.version}
                        onClick={() => {
                          query('');
                          select(key(r));
                        }}
                      >
                        V{r.version}
                      </button>
                    ))}
                </div>
                <button onClick={() => industrial(current.app, current.id)}>查看当前单据 〉</button>
                {current.parent && (
                  <button
                    onClick={() => {
                      const parent = history.find(
                        (r) => r.id === current.parent && r.status !== 'historical',
                      );
                      if (parent) {
                        query('');
                        select(key(parent));
                      }
                    }}
                  >
                    追溯原单 〉
                  </button>
                )}
                <h3>业务附件</h3>
                {current.files.map((f) => (
                  <button
                    className="ew-business-row"
                    disabled={busy}
                    key={f.id}
                    onClick={() => void act(() => download(f.id, f.name))}
                  >
                    {f.delivered ? '客户交付版 · ' : ''}
                    {f.name}
                    <small>下载</small>
                  </button>
                ))}
                {current.canUpload && (
                  <label>
                    上传附件
                    <input
                      type="file"
                      disabled={busy}
                      accept=".pdf,.xlsx,.csv,.png,.jpg,.jpeg"
                      onChange={(e) => {
                        const file = e.currentTarget.files?.[0];
                        e.currentTarget.value = '';
                        if (file) void act(() => attach(current, file));
                      }}
                    />
                  </label>
                )}
              </div>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}
