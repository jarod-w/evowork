import { useEffect, useState, type ReactNode } from 'react';
import {
  calculateQuote,
  type AccessLevel,
  type QuoteInput,
  type Requirement,
} from '@evowork/industrial-app';

type Profile = { kind: 'personal' } | { kind: 'enterprise'; company: string };

export function ProfileModeBadge({
  profile,
  pending,
  onSwitch,
}: {
  profile: Profile;
  pending?: boolean | undefined;
  onSwitch: () => void;
}) {
  return (
    <button
      type="button"
      className="ew-ind ew-profile"
      data-mode={profile.kind}
      disabled={pending}
      onClick={() => onSwitch()}
    >
      <strong>
        {profile.kind === 'personal' ? '个人模式' : profile.company + ' · 企业工作台'}
      </strong>
      <span>{pending ? '切换中…' : '切换空间'}</span>
    </button>
  );
}

interface Metric {
  label: string;
  value: string;
  unit?: string | undefined;
  warning?: boolean | undefined;
}
export function KpiStatGrid({ items }: { items: readonly Metric[] }) {
  return (
    <dl className="ew-ind ew-stats">
      {items.map((m) => (
        <div key={m.label} data-warning={m.warning}>
          <dt>{m.label}</dt>
          <dd>
            {m.value} {m.unit && <small>{m.unit}</small>}
          </dd>
        </div>
      ))}
    </dl>
  );
}

type LedgerRow = Pick<Requirement, 'itemId' | 'available' | 'need' | 'gap' | 'buyQty'>;
export function LedgerDataTable({ rows }: { rows: readonly LedgerRow[] }) {
  return (
    <div className="ew-ind ew-ledger ew-materials" role="region" aria-label="备料明细" tabIndex={0}>
      <table>
        <caption>备料明细</caption>
        <thead>
          <tr>
            {['物料', '需求', '可用', '缺口', '整包采购量'].map((h) => (
              <th scope="col" key={h}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.itemId} data-warning={Number(r.gap) > 0}>
              <th scope="row">{r.itemId}</th>
              <td>{r.need}</td>
              <td>{r.available}</td>
              <td>{Number(r.gap) > 0 ? '缺 ' + r.gap : '充足'}</td>
              <td>{r.buyQty}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p>暂无备料明细</p>}
    </div>
  );
}

export function InteractiveCalcPanel({
  initial,
  revision,
  unit,
}: {
  initial: QuoteInput;
  revision: string;
  unit?: string | undefined;
}) {
  // 新版本或另一张单据使用独立编辑状态，避免旧输入污染新单。
  return (
    <QuoteEditor key={revision} initial={initial} unit={unit ?? ('bom' in initial ? '副' : '件')} />
  );
}

function QuoteEditor({ initial, unit }: { initial: QuoteInput; unit: string }) {
  const [draft, setDraft] = useState(initial);
  let result: ReturnType<typeof calculateQuote> | undefined;
  let error: string | undefined;
  try {
    result = calculateQuote(draft);
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    error = e.message;
  }
  return (
    <section className="ew-ind ew-calc" aria-label="报价试算">
      <header>
        <strong>报价试算</strong>
        <button type="button" onClick={() => setDraft(initial)}>
          恢复原值
        </button>
      </header>
      <div className="ew-fields">
        <label>
          订单数量（{unit}）
          <input
            inputMode="numeric"
            value={draft.qty}
            onChange={(e) => setDraft({ ...draft, qty: e.target.value })}
          />
        </label>
        <label>
          含税单价（元）
          <input
            inputMode="decimal"
            value={draft.salePrice}
            onChange={(e) => setDraft({ ...draft, salePrice: e.target.value })}
          />
        </label>
        {'bom' in draft &&
          draft.bom.lines.map((line, i) => {
            const material = draft.bom.materials.find((m) => m.itemId === line.itemId);
            return (
              <label key={i}>
                {line.itemId} 损耗率（%）
                <input
                  inputMode="decimal"
                  value={line.overrideLossPct ?? line.lossPct ?? material?.ruleLossPct ?? ''}
                  onChange={(e) => {
                    const lines = draft.bom.lines.map((l, j) =>
                      i === j ? { ...l, overrideLossPct: e.target.value } : l,
                    );
                    setDraft({ ...draft, bom: { ...draft.bom, lines } });
                  }}
                />
              </label>
            );
          })}
      </div>
      {error && <p role="alert">{error}</p>}
      {result && (
        <>
          {result.status === 'missing_cost' ? (
            <p role="alert">缺成本，暂不能提审。请补齐物料单价。</p>
          ) : (
            <div aria-live="polite">
              <KpiStatGrid
                items={[
                  { label: '单位成本', value: result.unitCost, unit: '元' },
                  { label: '含税总价', value: result.grossSales, unit: '元' },
                  {
                    label: '差额率',
                    value: Number(result.marginRatePct).toFixed(2),
                    unit: '%',
                    warning: result.needsApproval,
                  },
                ]}
              />
              <p data-warning={result.needsApproval}>
                {result.needsApproval ? '低于审批线，需负责人审批' : '达到审批线'} · 审批线{' '}
                {draft.marginFloorPct}%
              </p>
            </div>
          )}
          {'bom' in draft && <LedgerDataTable rows={result.rows} />}
        </>
      )}
    </section>
  );
}

const approvalLabels = {
  pending: '待审批',
  approved: '已批准',
  rejected: '已驳回',
  superseded: '已失效',
};
interface Approval {
  id: string;
  contentVersion: number;
  status: keyof typeof approvalLabels;
  reason: string;
}
export function ApprovalStatusBanner({
  approval,
  onDecide,
  pending,
}: {
  approval: Approval;
  pending?: boolean | undefined;
  onDecide?:
    ((id: string, contentVersion: number, decision: 'approved' | 'rejected') => void) | undefined;
}) {
  return (
    <section className="ew-ind ew-approval" data-status={approval.status} aria-label="审批">
      <div role="status">
        <strong>
          {approvalLabels[approval.status]} · {approval.id} · V{approval.contentVersion}
        </strong>
        <div>{approval.reason}</div>
      </div>
      {approval.status === 'pending' && onDecide && (
        <div className="ew-actions">
          <button
            type="button"
            disabled={pending}
            onClick={() => onDecide(approval.id, approval.contentVersion, 'rejected')}
          >
            驳回
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={() => onDecide(approval.id, approval.contentVersion, 'approved')}
          >
            批准
          </button>
        </div>
      )}
    </section>
  );
}

interface Grant {
  level: AccessLevel;
  canViewCost: boolean;
}
interface GrantChange {
  memberId: string;
  name: string;
  department: string;
  appId: string;
  appName: string;
  before: Grant;
  after: Grant;
}
const levels = { none: '无权限', view: '查看', operate: '操作' };
function describeGrant(g: Grant) {
  return (
    <>
      {levels[g.level]}
      <span className="ew-cost-grant">{g.canViewCost ? '可看成本' : '成本隐藏'}</span>
    </>
  );
}
export function GrantPreviewDiffTable({ changes }: { changes: readonly GrantChange[] }) {
  const rows = changes.filter(
    (c) => c.before.level !== c.after.level || c.before.canViewCost !== c.after.canViewCost,
  );
  return (
    <div
      className="ew-ind ew-ledger ew-grants"
      role="region"
      aria-label="授权变更预览"
      tabIndex={0}
    >
      <table>
        <caption>授权变更预览 · {new Set(rows.map((r) => r.memberId)).size} 人受影响</caption>
        <thead>
          <tr>
            {['成员', '部门', '应用', '变更前', '变更后'].map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={JSON.stringify([r.memberId, r.appId])}>
              <th scope="row">{r.name}</th>
              <td>{r.department}</td>
              <td>{r.appName}</td>
              <td>{describeGrant(r.before)}</td>
              <td>
                <strong
                  data-warning={
                    r.after.level === 'none' ||
                    (r.before.level === 'operate' && r.after.level === 'view') ||
                    r.before.canViewCost !== r.after.canViewCost
                  }
                >
                  {describeGrant(r.after)}
                </strong>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p>没有权限变更</p>}
    </div>
  );
}

/* ─────────────────────────── V2.1 Web Shared Primitives ─────────────────────────── */

export function BrandMark({
  label = 'EvoWork',
  className,
}: {
  label?: string | undefined;
  className?: string | undefined;
}) {
  return (
    <span className={className ? `c-brand-mark ${className}` : 'c-brand-mark'}>
      <svg viewBox="0 0 32 32" fill="none" aria-hidden="true">
        <rect x="1" y="1" width="30" height="30" rx="8" fill="var(--accent)" />
        <path
          d="M10 11h12M10 16h8M10 21h12"
          stroke="var(--text-inverse)"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </svg>
      <span>{label}</span>
    </span>
  );
}

export type BadgeTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral' | 'brand';

export function StatusBadge({
  tone = 'neutral',
  dot,
  children,
}: {
  tone?: BadgeTone | undefined;
  dot?: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <span className={dot ? `c-badge c-badge-dot c-badge-${tone}` : `c-badge c-badge-${tone}`}>
      {children}
    </span>
  );
}

export function SlideDrawer({
  open,
  title,
  onClose,
  footer,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  footer?: ReactNode | undefined;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div
      className="c-scrim"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="c-drawer">
        <div className="c-drawer-hd">
          <h2>{title}</h2>
          <button
            type="button"
            className="c-btn c-btn-ghost c-btn-sm"
            onClick={onClose}
            aria-label="关闭"
          >
            ✕
          </button>
        </div>
        <div className="c-drawer-body">{children}</div>
        {footer && <div className="c-drawer-ft">{footer}</div>}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  confirmLabel = '确认',
  cancelLabel = '取消',
  tone = 'danger',
  busy,
  onConfirm,
  onCancel,
  children,
}: {
  open: boolean;
  title: string;
  confirmLabel?: string | undefined;
  cancelLabel?: string | undefined;
  tone?: 'danger' | 'primary' | undefined;
  busy?: boolean | undefined;
  onConfirm: () => void;
  onCancel: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onCancel();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, onCancel]);

  if (!open) return null;
  return (
    <div
      className="c-modal-scrim"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onCancel();
      }}
    >
      <div className="c-modal">
        <div className="c-modal-hd">
          <h3>{title}</h3>
          <button
            type="button"
            className="c-btn c-btn-ghost c-btn-sm"
            disabled={busy}
            onClick={onCancel}
            aria-label="关闭"
          >
            ✕
          </button>
        </div>
        <div className="c-modal-body">{children}</div>
        <div className="c-modal-ft">
          <button type="button" className="c-btn" disabled={busy} onClick={onCancel}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={tone === 'danger' ? 'c-btn c-btn-danger' : 'c-btn c-btn-primary'}
            disabled={busy}
            aria-busy={busy || undefined}
            onClick={onConfirm}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
