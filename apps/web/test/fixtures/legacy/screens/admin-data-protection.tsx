/**
 * 管理端 · 数据保护页（/admin/data-protection，26 §10）。
 *
 * 覆盖范围：
 *   - 方案 C 云端强制仿真与拦截配置（规则与自定义词典加密存于 identity，保存即对下一请求生效）
 *   - SD-Q2 补充：BYOK 强提示与跳转策略包入口（不自动静默改写策略包）
 *   - SD-Q12=A：拦截含图片请求开关（明示不扫描图片内容）
 *   - SD-Q10=A：近 7 天 / 30 天周期聚合命中统计（无人员、无按天时间线）
 *   - 浏览器内纯前端试跑（独立组件 SensitivePlayground，零上传）
 */
import { useEffect, useState } from 'react';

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
} from '../../../../src/api.js';
import {
  Async,
  Badge,
  Banner,
  Button,
  Checkbox,
  EmptyState,
  FilterChip,
} from '../../../../src/components.js';
import { useAsync } from '../../../../src/use-async.js';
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
  const data = useAsync<AdminSensitivePolicyView>(
    () => api<AdminSensitivePolicyView>('/v1/admin/data-protection'),
    [],
  );
  const stats = useAsync<AdminSensitiveStats>(
    () => api<AdminSensitiveStats>(`/v1/admin/data-protection/stats?window=${statsWindow}`),
    [statsWindow],
  );

  const [draft, setDraft] = useState<SensitivePolicyConfig>(() => createDefaultSensitivePolicy());
  const [allowText, setAllowText] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | undefined>();

  // 新增自定义词典表单状态
  const [dictLabel, setDictLabel] = useState('');
  const [dictTermsText, setDictTermsText] = useState('');
  const [dictAction, setDictAction] = useState<SensitiveAction>('placeholder');
  const [dictCaseInsensitive, setDictCaseInsensitive] = useState(false);

  // 新增自定义正则表单状态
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
        [id]: {
          ...prev.types[id],
          action,
        },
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
        types: {
          ...prev.types,
          [id]: { ...current, keep: Array.from(existing) },
        },
      };
    });
  }

  function addDictRule() {
    const label = dictLabel.trim();
    const { terms, aliases } = parseDictInput(dictTermsText);
    if (!label || terms.length === 0) return;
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
  }

  function addRegexRule() {
    const label = regexLabel.trim();
    const pattern = regexPattern.trim();
    if (!label || !pattern) return;
    const check = validateSafeRegexPattern(pattern);
    if (!check.ok) return;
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
    const res = await api<AdminSensitivePolicyView>('/v1/admin/data-protection', {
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
    props.onToast(`数据保护策略已保存并生效（v${res.data.policy.version}）`);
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
            <section className="ew-card">
              <div className="ew-card-head">
                <div>
                  <h2>总开关与覆盖范围</h2>
                  <p className="ew-muted">
                    云端强制仿真与拦截：发往外部模型厂商前将敏感信息替换为同格式仿真值，返回流中实时还原，不持久化映射表。
                  </p>
                </div>
                <div className="ew-caps">
                  {dirty ? <Badge tone="warning">有未保存的更改</Badge> : null}
                  <Badge tone={draft.enabled ? 'success' : 'neutral'}>
                    {draft.enabled ? `已启用 · v${draft.version}` : '未启用'}
                  </Badge>
                  <Badge tone="info">云端执行（方案 C）</Badge>
                </div>
              </div>

              {draft.enabled && view.allowCustomModels ? (
                <Banner
                  tone="warning"
                  action={
                    <Button variant="ghost" onClick={() => props.onGo('/admin/policy')}>
                      前往策略包禁用自定义模型
                    </Button>
                  }
                >
                  <b>当前策略包仍允许员工使用自定义模型（BYOK）</b>
                  ：自定义模型由员工本机直连厂商，不经过云端网关，不受云端敏感信息保护覆盖。建议在策略包中关闭「允许自定义模型」以实现全流量覆盖（不会自动改写现有策略包）。
                </Banner>
              ) : null}

              {saveError ? <Banner tone="danger">{saveError}</Banner> : null}

              <Checkbox
                label="启用敏感信息保护（对租户托管与企业私有模型的 /v1/responses 立即生效）"
                checked={draft.enabled}
                onChange={(checked) => setDraft((d) => ({ ...d, enabled: checked }))}
              />

              <Checkbox
                label="启用保护时拦截含图片请求（不扫描图片像素内容，开启后含 input_image 的对话将被阻止）"
                checked={draft.blockImages}
                onChange={(checked) => setDraft((d) => ({ ...d, blockImages: checked }))}
              />

              <div className="ew-field">
                <label className="ew-label" htmlFor="sensitive-fail-mode">
                  检测异常或正则超时时的故障策略
                </label>
                <select
                  id="sensitive-fail-mode"
                  className="ew-select"
                  value={draft.failMode}
                  onChange={(e) =>
                    setDraft((d) => ({
                      ...d,
                      failMode: e.target.value === 'open' ? 'open' : 'closed',
                    }))
                  }
                >
                  <option value="closed">阻止发送（fail-closed，推荐）</option>
                  <option value="open">告警并放行（fail-open）</option>
                </select>
                <span className="ew-micro">
                  默认阻止发送（fail-closed），避免保护在异常时静默失效。
                </span>
              </div>

              <div className="ew-card-head">
                <span className="ew-micro">
                  {view.updatedAt
                    ? `上次更新：${formatTime(view.updatedAt)}${view.updatedByEmail ? `（${view.updatedByEmail}）` : ''}`
                    : '尚未保存过自定义配置，当前展示默认建议规则。'}
                </span>
                <Button
                  variant="primary"
                  busy={saving}
                  busyLabel="正在保存…"
                  onClick={() => void savePolicy()}
                >
                  保存并立即生效
                </Button>
              </div>
            </section>

            <section className="ew-card">
              <div className="ew-card-head">
                <div>
                  <h2>内置敏感类型（中国大陆与通用凭据）</h2>
                  <p className="ew-muted">
                    身份证、银行卡与统一社会信用代码均校验校验位并重算仿真校验位；金额、日期与未加词典的人名不在内置范围。
                  </p>
                </div>
              </div>

              <table className="ew-table">
                <thead>
                  <tr>
                    <th>敏感类型</th>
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
                          <span className="ew-strong">{meta.label}</span>
                        </td>
                        <td className="ew-mono">{meta.example}</td>
                        <td>
                          <select
                            aria-label={`${meta.label}动作`}
                            className="ew-select"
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
                            <div className="ew-sensitive-keep">
                              {meta.availableKeep.map((k) => (
                                <Checkbox
                                  key={k.id}
                                  label={k.label}
                                  checked={(cfg.keep ?? []).includes(k.id)}
                                  onChange={(checked) => toggleBuiltinKeep(meta.id, k.id, checked)}
                                />
                              ))}
                            </div>
                          ) : (
                            <span className="ew-micro">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>

            <section className="ew-card">
              <div className="ew-card-head">
                <div>
                  <h2>自定义规则与例外名单</h2>
                  <p className="ew-muted">
                    自定义词典（重点客户、项目代号、高管姓名）加密存于服务端、仅云端内存解密，不下发至员工终端。
                  </p>
                </div>
                <Badge tone="neutral">已配置 {draft.custom.length} 条自定义规则</Badge>
              </div>

              {draft.custom.length > 0 ? (
                <table className="ew-table">
                  <thead>
                    <tr>
                      <th>规则名</th>
                      <th>类型</th>
                      <th>内容摘要</th>
                      <th>动作</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {draft.custom.map((rule) => (
                      <tr key={rule.id}>
                        <td className="ew-strong">{rule.label}</td>
                        <td>
                          <Badge tone="neutral">
                            {rule.kind === 'dictionary' ? '词典' : '正则'}
                          </Badge>
                        </td>
                        <td className="ew-mono">
                          {rule.kind === 'dictionary'
                            ? `${rule.terms.length} 个词条`
                            : rule.pattern}
                        </td>
                        <td>{STAT_ACTION_LABELS[rule.action] ?? rule.action}</td>
                        <td>
                          <Button variant="danger-ghost" onClick={() => removeCustomRule(rule.id)}>
                            删除
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : null}

              <div className="ew-sensitive-grid">
                <div className="ew-field">
                  <h3>添加自定义词典</h3>
                  <div className="ew-field">
                    <label className="ew-label" htmlFor="sensitive-dict-label">
                      规则名称
                    </label>
                    <input
                      id="sensitive-dict-label"
                      className="ew-input"
                      value={dictLabel}
                      onChange={(e) => setDictLabel(e.target.value)}
                      placeholder="如：重点客户名单"
                    />
                  </div>
                  <div className="ew-field">
                    <label className="ew-label" htmlFor="sensitive-dict-terms">
                      词条（每行一条，支持「原词,仿真别名」格式）
                    </label>
                    <textarea
                      id="sensitive-dict-terms"
                      className="ew-textarea"
                      rows={3}
                      value={dictTermsText}
                      onChange={(e) => setDictTermsText(e.target.value)}
                      placeholder={'星辰科技,远航科技\n北辰集团'}
                    />
                    <span className="ew-micro">未指定别名时使用占位符，如〔重点客户名单1〕。</span>
                  </div>
                  <div className="ew-caps">
                    <select
                      aria-label="词典动作"
                      className="ew-select"
                      value={dictAction}
                      onChange={(e) => setDictAction(e.target.value as SensitiveAction)}
                    >
                      {ACTION_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    <Checkbox
                      label="忽略大小写"
                      checked={dictCaseInsensitive}
                      onChange={setDictCaseInsensitive}
                    />
                  </div>
                  <Button variant="ghost" onClick={addDictRule}>
                    添加词典规则
                  </Button>
                </div>

                <div className="ew-field">
                  <h3>添加自定义正则</h3>
                  <div className="ew-field">
                    <label className="ew-label" htmlFor="sensitive-regex-label">
                      规则名称
                    </label>
                    <input
                      id="sensitive-regex-label"
                      className="ew-input"
                      value={regexLabel}
                      onChange={(e) => setRegexLabel(e.target.value)}
                      placeholder="如：内部合同编号"
                    />
                  </div>
                  <div className="ew-field">
                    <label className="ew-label" htmlFor="sensitive-regex-pattern">
                      正则表达式（禁止回溯风险语法、反向引用与环视，≤ 256 字符）
                    </label>
                    <input
                      id="sensitive-regex-pattern"
                      className="ew-input"
                      data-mono="true"
                      value={regexPattern}
                      onChange={(e) => setRegexPattern(e.target.value)}
                      placeholder="HT-\d{4}-\d{6}"
                    />
                    {regexValidation && !regexValidation.ok ? (
                      <span className="ew-error">{regexValidation.reason}</span>
                    ) : null}
                  </div>
                  <select
                    aria-label="正则动作"
                    className="ew-select"
                    value={regexAction}
                    onChange={(e) => setRegexAction(e.target.value as SensitiveAction)}
                  >
                    {ACTION_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <Button
                    variant="ghost"
                    disabled={regexValidation !== undefined && !regexValidation.ok}
                    disabledReason={
                      regexValidation && !regexValidation.ok ? regexValidation.reason : undefined
                    }
                    onClick={addRegexRule}
                  >
                    添加正则规则
                  </Button>
                </div>
              </div>

              <div className="ew-field">
                <label className="ew-label" htmlFor="sensitive-allowlist">
                  例外名单（每行一条，匹配到的公开客服电话/邮箱等不做保护）
                </label>
                <textarea
                  id="sensitive-allowlist"
                  className="ew-textarea"
                  rows={2}
                  value={allowText}
                  onChange={(e) => setAllowText(e.target.value)}
                  placeholder={'400-800-8888\nsupport@company.cn'}
                />
                <span className="ew-micro">最多 500 条。</span>
              </div>

              <div className="ew-card-head">
                <span className="ew-micro">
                  {dirty
                    ? '以上规则、词典或例外名单有未保存的更改，保存后立即对下一次模型请求生效。'
                    : '当前自定义规则与例外名单已与服务端一致。'}
                </span>
                <Button
                  variant="primary"
                  busy={saving}
                  busyLabel="正在保存…"
                  onClick={() => void savePolicy()}
                >
                  保存全部更改
                </Button>
              </div>
            </section>

            <SensitivePlayground policy={draft} />

            <section className="ew-card">
              <div className="ew-card-head">
                <div>
                  <h2>周期聚合命中统计</h2>
                  <p className="ew-muted">
                    按类型与策略版本聚合的周期计数，不包含员工身份、任务标识或按天时间线（Q43）。
                  </p>
                </div>
                <div className="ew-caps">
                  <FilterChip selected={statsWindow === '7d'} onClick={() => setStatsWindow('7d')}>
                    近 7 天
                  </FilterChip>
                  <FilterChip
                    selected={statsWindow === '30d'}
                    onClick={() => setStatsWindow('30d')}
                  >
                    近 30 天
                  </FilterChip>
                </div>
              </div>

              <Async state={stats.state} onRetry={stats.reload}>
                {(s) =>
                  s.items.length === 0 ? (
                    <EmptyState
                      title="该周期内暂无命中记录"
                      description="启用保护并产生模型对话命中后，这里会展示按类型和策略版本聚合的累计计数。"
                    />
                  ) : (
                    <>
                      <div className="ew-stats">
                        <div className="ew-stat">
                          <span className="ew-micro">周期累计命中</span>
                          <span className="ew-stat-value">{s.totalHits}</span>
                        </div>
                      </div>
                      <table className="ew-table">
                        <thead>
                          <tr>
                            <th>敏感类型</th>
                            <th>处理动作</th>
                            <th>策略版本</th>
                            <th>累计次数</th>
                          </tr>
                        </thead>
                        <tbody>
                          {s.items.map((item) => (
                            <tr key={`${item.policyVersion}-${item.ruleType}-${item.action}`}>
                              <td>{ruleTypeLabel(item.ruleType)}</td>
                              <td>
                                <Badge tone="neutral">
                                  {STAT_ACTION_LABELS[item.action] ?? item.action}
                                </Badge>
                              </td>
                              <td className="ew-mono">v{item.policyVersion}</td>
                              <td className="ew-mono">{item.count}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </>
                  )
                }
              </Async>
            </section>
          </>
        );
      }}
    </Async>
  );
}
