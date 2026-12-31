import { useState, useEffect, useRef, type ReactNode } from 'react';
import {
  applications,
  inspectionLabels,
  trade,
  type Application,
  type Inspection,
  type InspectionKind,
  type Management,
  type Reply,
  type Comparison,
} from '@evowork/industrial-runtime';
import type { EvoworkBridge } from '../app.js';
import type { CompanySpace } from './index.js';
import './management.css';

function Modal({
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog className="ew-review-modal" ref={ref} aria-label={title} onCancel={close}>
      <h2>
        {title}
        <button type="button" aria-label="关闭" onClick={close}>
          ×
        </button>
      </h2>
      {children}
    </dialog>
  );
}
const fields = [
  ['margin', '差额率审批线', 'floor'],
  ['increase', '采购涨幅预警线', 'warn'],
  ['loss', '镜片损耗率', 'loss'],
  ['risk', '余料风险预留', 'risk'],
] as const;
export function RuleEditor({
  bridge,
  data,
  publish,
  busy,
  consoleLink,
}: {
  bridge: EvoworkBridge;
  data: Pick<Management, 'rules' | 'readonly'>;
  publish: (v: Record<string, number>) => Promise<unknown>;
  busy: boolean;
  consoleLink?: () => void;
}) {
  const [preview, show] = useState<{ input: Record<string, number>; result: Comparison }>();
  const [checking, check] = useState(false),
    [error, fault] = useState('');
  const rules = data.rules;
  const visible = fields.filter(
    ([k]) => rules.industry !== trade.id || k === 'margin' || k === 'increase',
  );
  async function verify(form: FormData) {
    check(true);
    fault('');
    try {
      const input: Record<string, number> = {
        version: rules.version,
        loss: Number(rules.loss),
        risk: Number(rules.risk),
        ...Object.fromEntries(Array.from(form, ([k, v]) => [k, Number(v)])),
      };
      const result = await bridge.ledgerCall!({ op: 'backtest', input });
      if (result.backtest) show({ input, result: result.backtest });
    } catch (e) {
      fault((e as Error).message);
    } finally {
      check(false);
    }
  }
  return (
    <article className="ew-business-card ew-rules">
      <h2>
        企业业务红线{consoleLink && <button onClick={consoleLink}>进入企业管理控制台 〉</button>}
      </h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void verify(new FormData(e.currentTarget));
        }}
      >
        <div className="psi-form">
          {visible.map(([k, name, key]) => (
            <label key={k}>
              {name}（%）
              <input
                type="number"
                name={k}
                min="0"
                max="100"
                step="0.000001"
                required
                defaultValue={rules[key]}
              />
            </label>
          ))}
        </div>
        <label>
          盘点差异审批起点（元）
          <input
            type="number"
            name="countLimit"
            min="0"
            max="10000000000"
            step="0.01"
            required
            defaultValue={rules.countLimit ?? 0}
          />
          <small>按差异数量 × 账面单位成本计算，填 0 表示全部差异提审。</small>
        </label>
        {error && <p role="alert">{error}</p>}
        <footer>
          规则 V{rules.version}
          <span />
          <button className="primary" disabled={busy || data.readonly || checking}>
            {checking ? '验证中…' : '预览影响'}
          </button>
        </footer>
      </form>
      {preview && (
        <Modal title="发布前验证" close={() => show(undefined)}>
          {preview.input.countLimit !== (rules.countLimit ?? 0) && (
            <p>
              盘点差异审批起点 {rules.countLimit ?? 0} 元 → {preview.input.countLimit} 元
            </p>
          )}
          {visible.map(
            ([k, name, key]) =>
              Number(rules[key]) !== preview.input[k] && (
                <p key={k}>
                  {name} {rules[key]}% → {preview.input[k]}%
                </p>
              ),
          )}
          <p>
            可对比的历史成果 {preview.result.count} 份，结果变化 {preview.result.changed}{' '}
            份。以下最多展示五份。
          </p>
          {preview.result.examples.map((r) => (
            <section key={r.label}>
              <b>{r.label}</b>
              <p>
                {r.before} → {r.after}
              </p>
            </section>
          ))}
          {!!preview.result.skipped && (
            <p>
              已跳过 {preview.result.skipped} 份，{preview.result.reasons.join('、')}。
            </p>
          )}
          <p>仅影响后续工作，已有成果保持原样。</p>
          <footer>
            <button onClick={() => show(undefined)}>取消</button>
            <button
              className="primary"
              disabled={busy}
              onClick={() => {
                show(undefined);
                void publish(preview.input);
              }}
            >
              确认发布
            </button>
          </footer>
        </Modal>
      )}
    </article>
  );
}
const modes = { manual: '手动检查', day: '每天首次打开后台', week: '每周首次打开后台' };
const sources = {
  ledger: '合同台账',
  purchase: '采购比价成果',
  audit: '成本台账',
  receivable: '应收台账',
};
const time = (s: string) => new Date(s).toLocaleString('zh-CN', { hour12: false });
const tabs = ['管理概览', '应用管理', '企业知识与数据', '规则与经验'];
export function BusinessManageView({
  bridge,
  space,
  queue,
  industrial,
}: {
  bridge: EvoworkBridge;
  space: CompanySpace;
  queue: NonNullable<Reply['queue']>;
  industrial: (app: Application, id?: string) => void;
}) {
  const [tab, select] = useState(0),
    [job, setJob] = useState<InspectionKind>(),
    [logs, history] = useState<InspectionKind | 'all'>(),
    [data, set] = useState<Management>(),
    [tick, reload] = useState(0),
    [busy, lock] = useState(false),
    [error, fault] = useState('');
  const consoleLink = () => space.act(() => bridge.openEnterpriseConsole!());
  useEffect(() => {
    let active = true;
    async function load() {
      const read = async () =>
        (await bridge.ledgerCall!({ op: 'management', input: {} })).management!;
      let m = await read();
      if (active && !tick && !m.readonly && m.jobs.some((j) => !j.paused && j.mode !== 'manual')) {
        await bridge.ledgerCall!({ op: 'inspection_open', input: {}, key: crypto.randomUUID() });
        m = await read();
      }
      if (active) set(m);
    }
    void load().catch((e) => {
      if (active) fault(e.message);
    });
    return () => {
      active = false;
    };
  }, [bridge, tick]);
  async function write(op: string, input: Record<string, unknown>) {
    lock(true);
    fault('');
    try {
      await bridge.ledgerCall!({ op, input, key: crypto.randomUUID() });
      setJob(undefined);
      reload((n) => n + 1);
      if (op === 'inspection_run') history(input.kind as InspectionKind);
    } catch (e) {
      fault((e as Error).message);
      setJob(undefined);
    } finally {
      lock(false);
    }
  }
  const current = data?.jobs.find((j) => j.kind === job);
  const disabled = busy || data?.readonly;
  const jobs = (short: boolean) => (
    <section className="ew-business-card">
      <h2>
        {short ? '应用运行情况' : '自动执行'}
        <button onClick={() => (short ? select(1) : history('all'))}>
          {short ? '应用管理' : '运行记录'} 〉
        </button>
      </h2>
      {!data?.jobs.length && <p>暂无可检查的应用，请核对应用权限及数据范围。</p>}
      {data?.jobs.map((j) => {
        const last = data.runs.find((r) => r.kind === j.kind);
        return (
          <button className="ew-business-row" key={j.kind} onClick={() => setJob(j.kind)}>
            <span>
              <b>{inspectionLabels[j.kind]}</b>
              <small>
                {j.owner === space.profile.userId ? '我' : j.owner} ·{' '}
                {short && last ? last.result.summary : modes[j.mode]}
                {!short && last ? ' · 上次 ' + time(last.checked_at) : ''}
              </small>
            </span>
            <em>{j.paused ? '已暂停' : (last?.result.state ?? '未运行')}</em>
            {short ? '详情' : '设置'}
          </button>
        );
      })}
      {!short && (
        <p>仅在负责人打开企业管理时检查到期任务。关闭页面后不会执行，也不会向外发送通知。</p>
      )}
    </section>
  );
  const appList = (
    <section className="ew-business-card">
      <h2>应用管理</h2>
      {applications.map((a) => {
        const grant = space.profile.grantedApps.find((g) => g.appId === a.id);
        return (
          <button
            className="ew-business-row"
            key={a.id}
            onClick={() => (grant ? industrial(a.id) : consoleLink())}
          >
            {a.name}
            <small>{grant ? (grant.level === 'operate' ? '可操作' : '可查看') : '未授权'} 〉</small>
          </button>
        );
      })}
    </section>
  );
  const records = data?.runs.filter((r) => logs === 'all' || r.kind === logs);
  return (
    <main className="ew-business ew-manage">
      <header>
        <b>企业管理</b>
        <span>{space.profile.company}</span>
        <button onClick={consoleLink}>进入企业管理控制台 〉</button>
      </header>
      <div className="ew-business-body">
        <nav className="ew-business-tabs">
          {tabs.map((v, i) => (
            <button key={v} aria-current={tab === i} onClick={() => select(i)}>
              {v}
            </button>
          ))}
        </nav>
        {error && (
          <p role="alert">
            {error}{' '}
            <button
              onClick={() => {
                fault('');
                reload((n) => n + 1);
              }}
            >
              刷新
            </button>
          </p>
        )}
        {data && (
          <>
            {tab === 0 && (
              <div className="ew-business-grid">
                <section className="ew-business-card">
                  <h2>待我处理</h2>
                  {!queue.length && <p>暂无待处理工作</p>}
                  {queue.map((r) => (
                    <button
                      key={r.id}
                      className="ew-business-row"
                      onClick={() => industrial(r.app, r.id)}
                    >
                      {r.action}
                      <small>{r.itemId} 〉</small>
                    </button>
                  ))}
                </section>
                {jobs(true)}
              </div>
            )}
            {tab === 1 && (
              <div className="ew-business-grid">
                {jobs(false)}
                {appList}
              </div>
            )}
            {tab === 2 && (
              <section className="ew-business-card">
                <h2>业务数据来源</h2>
                {data.jobs.map((j) => (
                  <button key={j.kind} className="ew-business-row" onClick={() => setJob(j.kind)}>
                    {sources[j.kind]}
                    <small>
                      {data.sources[j.kind]} 条 · {inspectionLabels[j.kind]} 〉
                    </small>
                  </button>
                ))}
              </section>
            )}
            {tab === 3 && (
              <RuleEditor
                key={data.rules.version}
                bridge={bridge}
                data={data}
                busy={busy}
                publish={(v) => write('rules', v)}
              />
            )}
          </>
        )}
        {current && data && (
          <Settings
            owner={current.owner === space.profile.userId ? '我' : current.owner}
            job={current}
            data={data}
            disabled={!!disabled}
            close={() => setJob(undefined)}
            logs={() => {
              setJob(undefined);
              history(current.kind);
            }}
            write={write}
          />
        )}
        {logs && (
          <Modal title="运行记录" close={() => history(undefined)}>
            {!records?.length && <p>暂无运行记录</p>}
            {records?.map((r) => (
              <section key={r.id}>
                <b>
                  {inspectionLabels[r.kind]} · {r.result.state}
                </b>
                <p>
                  {time(r.checked_at)} · {r.automatic ? '打开后台补检' : '手动检查'} · {r.actor}
                </p>
                <p>{r.result.summary}</p>
                {r.result.items.map((v, i) => (
                  <p key={i}>{v}</p>
                ))}
              </section>
            ))}
          </Modal>
        )}
      </div>
    </main>
  );
}
function Settings({
  owner,
  job: j,
  data,
  disabled,
  write,
  close,
  logs,
}: {
  job: Inspection;
  owner: string;
  data: Management;
  disabled: boolean;
  write: (op: string, p: Record<string, unknown>) => Promise<void>;
  close: () => void;
  logs: () => void;
}) {
  const last = data.runs.find((r) => r.kind === j.kind);
  const settings = {
    mode: j.mode,
    days: j.days,
    kind: j.kind,
    version: j.version,
    paused: j.paused,
  };
  const description = {
    ledger: '检查未归档且已到期或即将到期的合同',
    purchase: `原价缺失或涨幅超过 ${data.rules.warn}%`,
    audit: '检查尚未验收归档的成本核算单',
    receivable: '检查超过约定到期日且仍有余额的应收单',
  };
  return (
    <Modal title={inspectionLabels[j.kind]} close={close}>
      <p>
        数据来源 {sources[j.kind]} · {data.sources[j.kind]} 条
      </p>
      <p>负责人 {owner}</p>
      <p>{description[j.kind]}</p>
      <p>上次检查 {last ? time(last.checked_at) + ' · ' + last.result.summary : '未运行'}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const form = new FormData(e.currentTarget);
          void write('inspection_save', {
            ...settings,
            mode: form.get('mode'),
            days: Number(form.get('days') ?? j.days),
          });
        }}
      >
        <label>
          执行频率
          <select name="mode" defaultValue={j.mode}>
            {Object.entries(modes).map(([k, v]) => (
              <option value={k} key={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        {j.kind === 'ledger' && (
          <label>
            提前天数
            <input name="days" type="number" min="0" max="365" required defaultValue={j.days} />
          </label>
        )}
        <footer>
          <button type="button" onClick={logs}>
            运行记录
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => void write('inspection_save', { ...settings, paused: !j.paused })}
          >
            {j.paused ? '恢复运行' : '暂停运行'}
          </button>
          <button
            type="button"
            disabled={disabled || j.paused}
            onClick={() => void write('inspection_run', { kind: j.kind })}
          >
            立即检查
          </button>
          <button className="primary" disabled={disabled}>
            保存设置
          </button>
        </footer>
      </form>
    </Modal>
  );
}
