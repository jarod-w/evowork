/**
 * 敏感信息保护浏览器内纯前端试跑组件（26 §10.2 / §10.3）。
 *
 * **结构性隔离**：本文件禁止 import `../api.js`、禁止调用 `fetch`。
 * 管理员粘贴的测试文本完全在浏览器本地由 `@evowork/sensitive` 运行，绝不发往服务端。
 * `test/no-content.test.ts` 对此做静态扫描守卫。
 */
import { useMemo, useState, type ReactNode } from 'react';

import {
  computeCnIdCheckChar,
  computeLuhnCheckDigit,
  hexToBytes,
  restorePlainText,
  runPlaygroundMask,
  type SensitivePolicyConfig,
} from '@evowork/sensitive';

import { Badge, Banner, Button } from '../../../web/src/components.js';

const PLAYGROUND_SESSION_KEY = hexToBytes(
  '0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1f0',
);

const DEMO_SAMPLE = (() => {
  const validId = `11010119900307123${computeCnIdCheckChar('11010119900307123')}`;
  const validCard = `622202123456789${computeLuhnCheckDigit('622202123456789')}`;
  return [
    `请帮我核对星辰科技的签约信息：`,
    `联系人手机 13812345678，身份证 ${validId}，付款银行卡 ${validCard}，邮箱 zhangsan@secret-corp.cn。`,
  ].join('\n');
})();

const ACTION_LABELS: Readonly<Record<string, string>> = {
  surrogate: '仿真',
  placeholder: '占位符',
  mask: '部分打码',
  block: '拦截',
  log: '仅记录',
};

export function SensitivePlayground(props: { readonly policy: SensitivePolicyConfig }) {
  const [sample, setSample] = useState(DEMO_SAMPLE);
  const [customReply, setCustomReply] = useState('');

  // 试跑时始终按开启态预览，方便管理员在正式启用前验证规则效果
  const effectivePolicy = useMemo(() => ({ ...props.policy, enabled: true }), [props.policy]);

  const result = useMemo(
    () => runPlaygroundMask(sample, effectivePolicy, PLAYGROUND_SESSION_KEY),
    [sample, effectivePolicy],
  );

  const simulatedReply =
    customReply.trim() !== '' ? customReply : `收到，已为您核对：${result.maskedText}`;
  const restoredReply = useMemo(
    () => restorePlainText(simulatedReply, result.reverseMap),
    [simulatedReply, result.reverseMap],
  );

  const highlightedNodes = useMemo((): ReactNode[] => {
    if (result.detections.length === 0) return [sample];
    const nodes: ReactNode[] = [];
    let cursor = 0;
    for (let i = 0; i < result.detections.length; i += 1) {
      const d = result.detections[i]!;
      if (d.start > cursor) nodes.push(sample.slice(cursor, d.start));
      nodes.push(
        <mark
          key={`${d.start}-${d.end}-${i}`}
          className="ew-sensitive-mark"
          data-action={d.action}
          title={`${d.label}（${ACTION_LABELS[d.action] ?? d.action}）`}
        >
          {d.original}
        </mark>,
      );
      cursor = d.end;
    }
    if (cursor < sample.length) nodes.push(sample.slice(cursor));
    return nodes;
  }, [sample, result.detections]);

  return (
    <section className="ew-card" aria-label="规则试跑">
      <div className="ew-card-head">
        <div>
          <h2>浏览器内试跑</h2>
          <p className="ew-muted">
            直接在浏览器本地运行与云端一致的检测、仿真和还原算法，样例文本不会发送给任何服务器。
          </p>
        </div>
        <Badge tone="info">纯前端执行 · 零上传</Badge>
      </div>

      <div className="ew-field">
        <div className="ew-label-row">
          <label htmlFor="sensitive-playground-input">测试样例文本</label>
          <Button variant="ghost" onClick={() => setSample(DEMO_SAMPLE)}>
            填入示例
          </Button>
        </div>
        <textarea
          id="sensitive-playground-input"
          className="ew-textarea"
          rows={4}
          value={sample}
          onChange={(e) => setSample(e.target.value)}
          placeholder="粘贴一段包含手机号、身份证、银行卡、密钥或自定义词条的文本…"
        />
      </div>

      {result.blocked && result.blockMessage ? (
        <Banner tone="danger">
          <b>本轮输入将被拦截：</b>
          {result.blockMessage}
        </Banner>
      ) : null}

      <div className="ew-sensitive-grid">
        <div className="ew-field">
          <span className="ew-label">1. 命中高亮（共 {result.detections.length} 处）</span>
          <div className="ew-sensitive-box" data-testid="playground-highlight">
            {highlightedNodes}
          </div>
        </div>

        <div className="ew-field">
          <span className="ew-label">2. 发送给模型的内容（仿真/打码结果）</span>
          <div className="ew-sensitive-box" data-testid="playground-masked">
            {result.maskedText}
          </div>
        </div>
      </div>

      <div className="ew-sensitive-grid">
        <div className="ew-field">
          <label htmlFor="sensitive-playground-reply">
            3. 模拟模型回答（留空则自动引用上方仿真结果）
          </label>
          <textarea
            id="sensitive-playground-reply"
            className="ew-textarea"
            rows={3}
            value={customReply}
            onChange={(e) => setCustomReply(e.target.value)}
            placeholder="可留空自动模拟，或粘贴修改格式后的仿真值（如 138-xxxx-xxxx）测试还原"
          />
        </div>

        <div className="ew-field">
          <span className="ew-label">4. 返回给用户的还原结果</span>
          <div className="ew-sensitive-box" data-testid="playground-restored">
            {restoredReply}
          </div>
        </div>
      </div>

      {result.mappings.length > 0 ? (
        <div className="ew-field">
          <span className="ew-label">本次请求内存映射（仅当前试跑可见，不落盘）</span>
          <table className="ew-table">
            <thead>
              <tr>
                <th>原值</th>
                <th>仿真 / 占位值</th>
                <th>类别</th>
                <th>动作</th>
              </tr>
            </thead>
            <tbody>
              {result.mappings.map((m) => (
                <tr key={`${m.surrogate}-${m.original}`}>
                  <td className="ew-mono">{m.original}</td>
                  <td className="ew-mono">{m.surrogate}</td>
                  <td>{m.category}</td>
                  <td>
                    <Badge tone="accent">{ACTION_LABELS[m.action] ?? m.action}</Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}
