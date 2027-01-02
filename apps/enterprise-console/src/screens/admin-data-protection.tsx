/**
 * 管理端 · 数据保护页（26 §10）。
 */
import { useEffect, useState } from 'react';
import { SlideDrawer, StatusBadge } from '@evowork/industrial-ui';
import {
  BUILTIN_LABEL_MAP,
  BUILTIN_TYPE_META,
  createDefaultSensitivePolicy,
  validateSafeRegexPattern,
  type BuiltinTypeId,
  type CustomDictRule,
  type CustomRegexRule,
  type KeepAttribute,
  type SensitiveAction,
  type SensitivePolicyConfig,
} from '@evowork/sensitive';

import {
  api,
  formatTime,
  type AdminSensitivePolicyView,
  type AdminSensitiveStats,
} from '../api.js';
import { Async } from '../../../web/src/components.js';
import { useAsync } from '../../../web/src/use-async.js';
import { SensitivePlayground } from './sensitive-playground.js';

const ACTION_OPTIONS: readonly { readonly value: SensitiveAction; readonly label: string }[] = [
  { value: 'surrogate', label: '同格式仿真（可还原）' },
  { value: 'placeholder', label: '占位符（可还原）' },
  { value: 'mask', label: '不可逆部分打码' },
  { value: 'block', label: '拦截（历史自动降级打码）' },
  { value: 'log', label: '仅记录' },
];

const STAT_ACTION_LABELS: Readonly<Record<string, string>> = {
  surrogate: '仿真',
  placeholder: '占位符',
  mask: '部分打码',
  downgraded_mask: '历史降级打码',
  block: '拦截',
  image_blocked: '图片拦截',
  log: '仅记录',
};

function ruleTypeLabel(ruleType: string): string {
  if (ruleType === 'custom_dict') return '自定义词典';
  if (ruleType === 'custom_regex') return '自定义正则';
  if (ruleType === 'input_image') return '图片输入';
  return (BUILTIN_LABEL_MAP as Readonly<Record<string, string>>)[ruleType] ?? ruleType;
}

function parseDictInput(raw: string): { terms: string[]; aliases: Record<string, string> } {
  const terms: string[] = [];
  const aliases: Record<string, string> = {};
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const sep = trimmed.includes(',') ? ',' : trimmed.includes('，') ? '，' : undefined;
    if (sep) {
      const idx = trimmed.indexOf(sep);
      const term = trimmed.slice(0, idx).trim();
      const alias = trimmed.slice(idx + 1).trim();
      if (term) {
        terms.push(term);
        if (alias) aliases[term] = alias;
      }
    } else {
      terms.push(trimmed);
    }
  }
  return { terms, aliases };
}

export function AdminDataProtection(props: {
  readonly onGo: (path: string) => void;
  readonly onToast: (text: string) => void;
}) {
  const [statsWindow, setStatsWindow] = useState<'7d' | '30d'>('7d');
  const [playgroundOpen, setPlaygroundOpen] = useState(false);
  const [ruleDrawerOpen, setRuleDrawerOpen] = useState(false);
  const [ruleKind, setRuleKind] = useState<'dictionary' | 'regex'>('dictionary');
  const [ruleError, setRuleError] = useState('');

  const data = useAsync<AdminSensitivePolicyView>(
    () => api<AdminSensitivePolicyView>('/tenant/v1/data-protection'),
    [],
  );
  const stats = useAsync<AdminSensitiveStats>(
    () => api<AdminSensitiveStats>(`/tenant/v1/data-protection/stats?window=${statsWindow}`),
    [statsWindow],
  );

  const [draft, setDraft] = useState<SensitivePolicyConfig>(() => createDefaultSensitivePolicy());
  const [allowText, setAllowText] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | undefined>();

  const [dictLabel, setDictLabel] = useState('');
  const [dictTermsText, setDictTermsText] = useState('');
  const [dictAction, setDictAction] = useState<SensitiveAction>('placeholder');
  const [dictCaseInsensitive, setDictCaseInsensitive] = useState(false);

  const [regexLabel, setRegexLabel] = useState('');
  const [regexPattern, setRegexPattern] = useState('');
  const [regexAction, setRegexAction] = useState<SensitiveAction>('surrogate');

  useEffect(() => {
    if (data.state.status === 'ready') {
      setDraft(data.state.data.policy);
      setAllowText(data.state.data.policy.allow.join('\n'));
    }
  }, [data.state]);

  const regexValidation =
    regexPattern.trim() === '' ? undefined : validateSafeRegexPattern(regexPattern.trim());

  function updateBuiltinAction(id: BuiltinTypeId, action: SensitiveAction) {
    setDraft((prev) => ({
      ...prev,
      types: {
        ...prev.types,
        [id]: { ...prev.types[id], action },
      },
    }));
  }

  function toggleBuiltinKeep(id: BuiltinTypeId, attr: KeepAttribute, checked: boolean) {
    setDraft((prev) => {
      const current = prev.types[id] ?? { action: 'surrogate' as const, keep: [] };
      const existing = new Set<KeepAttribute>(current.keep ?? []);
      if (checked) existing.add(attr);
      else existing.delete(attr);
      return {
        ...prev,
        types: { ...prev.types, [id]: { ...current, keep: Array.from(existing) } },
      };
    });
  }

  function submitCustomRule() {
    setRuleError('');
    if (ruleKind === 'dictionary') {
      const label = dictLabel.trim();
      const { terms, aliases } = parseDictInput(dictTermsText);
      if (!label || terms.length === 0) {
        setRuleError('请填写规则名称并至少输入一条词条。');
        return;
      }
      const rule: CustomDictRule = {
        id: `dict_${Date.now().toString(36)}`,
        label,
        kind: 'dictionary',
        action: dictAction,
        terms,
        ...(Object.keys(aliases).length > 0 ? { aliases } : {}),
        caseInsensitive: dictCaseInsensitive,
      };
      setDraft((prev) => ({ ...prev, custom: [...prev.custom, rule] }));
      setDictLabel('');
      setDictTermsText('');
      setRuleDrawerOpen(false);
    } else {
      const label = regexLabel.trim();
      const pattern = regexPattern.trim();
      if (!label || !pattern) {
        setRuleError('请填写规则名称和正则表达式。');
        return;
      }
      const check = validateSafeRegexPattern(pattern);
      if (!check.ok) {
        setRuleError(check.reason);
        return;
      }
      const rule: CustomRegexRule = {
        id: `regex_${Date.now().toString(36)}`,
        label,
        kind: 'regex',
        action: regexAction,
        pattern,
      };
      setDraft((prev) => ({ ...prev, custom: [...prev.custom, rule] }));
      setRegexLabel('');
      setRegexPattern('');
      setRuleDrawerOpen(false);
    }
  }

  function removeCustomRule(id: string) {
    setDraft((prev) => ({ ...prev, custom: prev.custom.filter((r) => r.id !== id) }));
  }

  async function savePolicy() {
    setSaving(true);
    setSaveError(undefined);
    const allow = allowText
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    const payload: SensitivePolicyConfig = { ...draft, allow };
    const res = await api<AdminSensitivePolicyView>('/tenant/v1/data-protection', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    setSaving(false);
    if (!res.ok) {
      setSaveError(res.error.message);
      return;
    }
    setDraft(res.data.policy);
    setAllowText(res.data.policy.allow.join('\n'));
    data.reload();
    stats.reload();
    props.onToast(`敏感信息保护策略已保存（v${res.data.policy.version}）`);
  }

  return (
    <Async state={data.state} onRetry={data.reload}>
      {(view) => {
        const parsedAllow = allowText
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter((s) => s.length > 0);
        const dirty =
          JSON.stringify({ ...draft, allow: parsedAllow }) !== JSON.stringify(view.policy);
        return (
          <>
            <section className="card">
              <div className="c-card-hd">
                <div>
                  <h2>敏感信息保护</h2>
                  <p className="c-muted">
                    发往外部模型服务商前将敏感信息替换为同格式仿真值，返回流中实时还原，不持久化映射表。
                  </p>
                </div>
                <div className="c-row">
                  {dirty && <StatusBadge tone="warning">有未保存的更改</StatusBadge>}
                  <StatusBadge tone={draft.enabled ? 'success' : 'neutral'}>
                    {draft.enabled ? `已启用 · v${draft.version}` : '未启用'}
                  </StatusBadge>
                  <button
                    type="button"
                    className="c-btn c-btn-sm"
                    onClick={() => setPlaygroundOpen(true)}
                  >
                    浏览器内试跑
                  </button>
                </div>
              </div>

              {draft.enabled && view.allowCustomModels && (
                <div className="c-banner c-banner-warning">
                  <div>
                    <strong>当前仍允许员工使用自定义模型</strong>
                    ：自定义模型由终端直连服务商，不受云端敏感信息保护覆盖。
                  </div>
                  <button
                    type="button"
                    className="c-btn c-btn-sm"
                    onClick={() => props.onGo('模型与连接')}
                  >
                    检查模型连接
                  </button>
                </div>
              )}

              {saveError && (
                <div className="c-banner c-banner-danger" role="alert">
                  {saveError}
                </div>
              )}

              <label className="c-check">
                <input
                  type="checkbox"
                  checked={draft.enabled}
                  onChange={(e) => setDraft((d) => ({ ...d, enabled: e.target.checked }))}
                />
                <span>启用敏感信息保护（对租户托管与企业私有模型立即生效）</span>
              </label>

              <label className="c-check">
                <input
                  type="checkbox"
                  checked={draft.blockImages}
                  onChange={(e) => setDraft((d) => ({ ...d, blockImages: e.target.checked }))}
                />
                <span>启用保护时拦截含图片请求（不扫描图片像素内容）</span>
              </label>

              <div className="c-field" style={{ maxWidth: '22rem' }}>
                <label htmlFor="sensitive-fail-mode">检测异常或超时时的处理方式</label>
                <select
                  id="sensitive-fail-mode"
                  className="c-select"
                  value={draft.failMode}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      failMode: e.target.value === 'open' ? 'open' : 'closed',
                    }))
                  }
                >
                  <option value="closed">阻止发送（推荐）</option>
                  <option value="open">告警并放行</option>
                </select>
              </div>

              <div className="c-table-wrap">
                <table className="c-table">
                  <thead>
                    <tr>
                      <th>内置敏感类型</th>
                      <th>示例</th>
                      <th>命中动作</th>
                      <th>仿真保留属性</th>
                    </tr>
                  </thead>
                  <tbody>
                    {BUILTIN_TYPE_META.map((meta) => {
                      const cfg = draft.types[meta.id] ?? {
                        action: meta.defaultAction,
                        keep: meta.defaultKeep,
                      };
                      return (
                        <tr key={meta.id}>
                          <td>
                            <strong>{meta.label}</strong>
                          </td>
                          <td className="c-mono">{meta.example}</td>
                          <td>
                            <select
                              aria-label={`${meta.label}动作`}
                              className="c-select c-input-sm"
                              value={cfg.action}
                              onChange={(e) =>
                                updateBuiltinAction(meta.id, e.target.value as SensitiveAction)
                              }
                            >
                              {ACTION_OPTIONS.map((opt) => (
                                <option key={opt.value} value={opt.value}>
                                  {opt.label}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td>
                            {meta.availableKeep.length > 0 ? (
                              <div className="c-row">
                                {meta.availableKeep.map((k) => (
                                  <label key={k.id} className="c-check">
                                    <input
                                      type="checkbox"
                                      checked={(cfg.keep ?? []).includes(k.id)}
                                      onChange={(e) =>
                                        toggleBuiltinKeep(meta.id, k.id, e.target.checked)
                                      }
                                    />
                                    <span>{k.label}</span>
                                  </label>
                                ))}
                              </div>
                            ) : (
                              <span className="c-muted">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="c-spread">
                <strong>
                  自定义规则（词典 / 正则）与例外名单 · 已配置 {draft.custom.length} 条
                </strong>
                <button
                  type="button"
                  className="c-btn c-btn-sm"
                  onClick={() => {
                    setRuleError('');
                    setRuleDrawerOpen(true);
                  }}
                >
                  ＋ 添加自定义规则
                </button>
              </div>

              {draft.custom.length > 0 && (
                <div className="c-table-wrap">
                  <table className="c-table">
                    <thead>
                      <tr>
                        <th>规则名</th>
                        <th>类型</th>
                        <th>内容摘要</th>
                        <th>动作</th>
                        <th className="c-ta-c">操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {draft.custom.map((rule) => (
                        <tr key={rule.id}>
                          <td>
                            <strong>{rule.label}</strong>
                          </td>
                          <td>
                            <StatusBadge tone="neutral">
                              {rule.kind === 'dictionary' ? '词典' : '正则'}
                            </StatusBadge>
                          </td>
                          <td className="c-mono">
                            {rule.kind === 'dictionary'
                              ? `${rule.terms.length} 个词条`
                              : rule.pattern}
                          </td>
                          <td>{STAT_ACTION_LABELS[rule.action] ?? rule.action}</td>
                          <td className="c-ta-c">
                            <button
                              type="button"
                              className="c-btn c-btn-danger-ghost c-btn-sm"
                              onClick={() => removeCustomRule(rule.id)}
                            >
                              删除
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="c-field">
                <label htmlFor="sensitive-allowlist">
                  例外名单（每行一条，公开客服电话/邮箱等不做保护，最多 500 条）
                </label>
                <textarea
                  id="sensitive-allowlist"
                  className="c-textarea"
                  rows={2}
                  value={allowText}
                  onChange={(e) => setAllowText(e.target.value)}
                  placeholder={'400-800-8888\nsupport@company.cn'}
                />
              </div>

              <div className="c-spread">
                <span className="c-muted">
                  {view.updatedAt
                    ? `上次更新：${formatTime(view.updatedAt)}${view.updatedByEmail ? `（${view.updatedByEmail}）` : ''}`
                    : '尚未保存过自定义配置，当前展示默认建议规则。'}
                </span>
                <button
                  type="button"
                  className="c-btn c-btn-primary c-btn-sm"
                  disabled={saving}
                  aria-busy={saving || undefined}
                  onClick={() => void savePolicy()}
                >
                  {saving ? '正在保存…' : '保存敏感保护策略'}
                </button>
              </div>
            </section>

            <section className="card">
              <div className="c-card-hd">
                <div>
                  <h2>周期聚合命中统计</h2>
                  <p className="c-muted">
                    按类型与策略版本聚合的周期计数，不包含员工身份与任务明细。
                  </p>
                </div>
                <div className="c-chips">
                  <button
                    type="button"
                    className="c-chip"
                    aria-pressed={statsWindow === '7d'}
                    onClick={() => setStatsWindow('7d')}
                  >
                    近 7 天
                  </button>
                  <button
                    type="button"
                    className="c-chip"
                    aria-pressed={statsWindow === '30d'}
                    onClick={() => setStatsWindow('30d')}
                  >
                    近 30 天
                  </button>
                </div>
              </div>

              <Async state={stats.state} onRetry={stats.reload}>
                {(s) =>
                  s.items.length === 0 ? (
                    <div className="c-empty">该周期内暂无命中记录</div>
                  ) : (
                    <>
                      <div className="c-muted">
                        周期累计命中：<strong>{s.totalHits}</strong> 次
                      </div>
                      <div className="c-table-wrap">
                        <table className="c-table">
                          <thead>
                            <tr>
                              <th>敏感类型</th>
                              <th>处理动作</th>
                              <th>策略版本</th>
                              <th className="c-ta-r">累计次数</th>
                            </tr>
                          </thead>
                          <tbody>
                            {s.items.map((item) => (
                              <tr key={`${item.policyVersion}-${item.ruleType}-${item.action}`}>
                                <td>{ruleTypeLabel(item.ruleType)}</td>
                                <td>
                                  <StatusBadge tone="neutral">
                                    {STAT_ACTION_LABELS[item.action] ?? item.action}
                                  </StatusBadge>
                                </td>
                                <td className="c-mono">v{item.policyVersion}</td>
                                <td className="c-ta-r c-mono">{item.count}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </>
                  )
                }
              </Async>
            </section>

            <SlideDrawer
              open={playgroundOpen}
              title="敏感信息保护 · 浏览器内试跑"
              onClose={() => setPlaygroundOpen(false)}
              footer={
                <button
                  type="button"
                  className="c-btn c-btn-primary"
                  onClick={() => setPlaygroundOpen(false)}
                >
                  关闭
                </button>
              }
            >
              {!draft.enabled && (
                <div className="c-banner c-banner-warning">
                  当前总开关处于未启用状态，此处按开启态模拟预览。
                </div>
              )}
              <SensitivePlayground policy={draft} />
            </SlideDrawer>

            <SlideDrawer
              open={ruleDrawerOpen}
              title="添加自定义敏感规则"
              onClose={() => setRuleDrawerOpen(false)}
              footer={
                <>
                  <button type="button" className="c-btn" onClick={() => setRuleDrawerOpen(false)}>
                    取消
                  </button>
                  <button
                    type="button"
                    className="c-btn c-btn-primary"
                    disabled={
                      ruleKind === 'regex' && regexValidation !== undefined && !regexValidation.ok
                    }
                    onClick={submitCustomRule}
                  >
                    添加到草稿
                  </button>
                </>
              }
            >
              {ruleError && (
                <div className="c-banner c-banner-danger" role="alert">
                  {ruleError}
                </div>
              )}
              <div className="c-field">
                <label htmlFor="custom-rule-kind">规则类型</label>
                <select
                  id="custom-rule-kind"
                  className="c-select"
                  value={ruleKind}
                  onChange={(e) => {
                    setRuleKind(e.target.value === 'regex' ? 'regex' : 'dictionary');
                    setRuleError('');
                  }}
                >
                  <option value="dictionary">自定义词典</option>
                  <option value="regex">自定义正则</option>
                </select>
              </div>
              {ruleKind === 'dictionary' ? (
                <>
                  <div className="c-field">
                    <label htmlFor="sensitive-dict-label">规则名称</label>
                    <input
                      id="sensitive-dict-label"
                      className="c-input"
                      value={dictLabel}
                      onChange={(e) => setDictLabel(e.target.value)}
                      placeholder="如：重点客户名单"
                    />
                  </div>
                  <div className="c-field">
                    <label htmlFor="sensitive-dict-terms">
                      词条（每行一条，支持「原词,仿真别名」格式）
                    </label>
                    <textarea
                      id="sensitive-dict-terms"
                      className="c-textarea"
                      rows={4}
                      value={dictTermsText}
                      onChange={(e) => setDictTermsText(e.target.value)}
                      placeholder={'星辰科技,远航科技\n北辰集团'}
                    />
                  </div>
                  <div className="c-field">
                    <label htmlFor="sensitive-dict-action">命中动作</label>
                    <select
                      id="sensitive-dict-action"
                      className="c-select"
                      value={dictAction}
                      onChange={(e) => setDictAction(e.target.value as SensitiveAction)}
                    >
                      {ACTION_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <label className="c-check">
                    <input
                      type="checkbox"
                      checked={dictCaseInsensitive}
                      onChange={(e) => setDictCaseInsensitive(e.target.checked)}
                    />
                    <span>忽略大小写</span>
                  </label>
                </>
              ) : (
                <>
                  <div className="c-field">
                    <label htmlFor="sensitive-regex-label">规则名称</label>
                    <input
                      id="sensitive-regex-label"
                      className="c-input"
                      value={regexLabel}
                      onChange={(e) => setRegexLabel(e.target.value)}
                      placeholder="如：内部合同编号"
                    />
                  </div>
                  <div className="c-field">
                    <label htmlFor="sensitive-regex-pattern">
                      正则表达式（≤ 256 字符，禁止回溯风险语法）
                    </label>
                    <input
                      id="sensitive-regex-pattern"
                      className="c-input c-mono"
                      value={regexPattern}
                      onChange={(e) => setRegexPattern(e.target.value)}
                      placeholder="HT-\d{4}-\d{6}"
                    />
                    {regexValidation && !regexValidation.ok && (
                      <span className="ew-error">{regexValidation.reason}</span>
                    )}
                  </div>
                  <div className="c-field">
                    <label htmlFor="sensitive-regex-action">命中动作</label>
                    <select
                      id="sensitive-regex-action"
                      className="c-select"
                      value={regexAction}
                      onChange={(e) => setRegexAction(e.target.value as SensitiveAction)}
                    >
                      {ACTION_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}
              <p className="c-muted">添加后请点击页面底部「保存敏感保护策略」使其生效。</p>
            </SlideDrawer>
          </>
        );
      }}
    </Async>
  );
}
