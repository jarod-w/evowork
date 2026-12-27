import { useContext, useEffect, useRef, useState } from 'react';
import { modelKindOf, type PublicModel } from '../api.js';
import { ConversationContext } from './conversation-source.js';
import { Banner, Button, Checkbox, Field } from '../components.js';
import { useAction } from '../use-async.js';

interface Draft {
  name: string;
  description: string;
  body: string;
}

export function parseSkill(stream: string): Draft | undefined {
  try {
    let complete = false;
    let text = '';
    let finalText = '';
    for (const line of stream.split(/\r?\n/)) {
      if (!line.startsWith('data:')) continue;
      const value = line.slice(5).trim();
      if (!value || value === '[DONE]') continue;
      const event = JSON.parse(value);
      if (
        event.type === 'response.failed' ||
        event.type === 'response.incomplete' ||
        event.type === 'error'
      )
        return;
      if (event.type === 'response.completed') {
        const response = event.response;
        if (response?.status && response.status !== 'completed') return;
        complete = true;
        if (!text && !finalText && Array.isArray(response?.output)) {
          for (const item of response.output) {
            if (item.type !== 'message' || !Array.isArray(item.content)) continue;
            for (const part of item.content) {
              if (part.type === 'output_text' && typeof part.text === 'string')
                finalText += part.text;
            }
          }
        }
      }
      if (event.type === 'response.output_text.done' && typeof event.text === 'string')
        finalText += event.text;
      if (event.type === 'response.output_text.delta' && typeof event.delta === 'string')
        text += event.delta;
    }
    if (!complete) return;
    const data = JSON.parse(
      (text || finalText)
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/, ''),
    );
    if (
      typeof data.name === 'string' &&
      typeof data.description === 'string' &&
      typeof data.body === 'string' &&
      data.body.trim()
    )
      return { name: data.name, description: data.description, body: data.body };
  } catch {
    return;
  }
}

function download({ name, description, body }: Draft) {
  const markdown = [
    '---',
    'name: ' + JSON.stringify(name),
    'description: ' + JSON.stringify(description.trim()),
    '---',
    '',
    body.trim(),
    '',
  ].join('\n');
  const link = document.createElement('a');
  const url = URL.createObjectURL(new Blob([markdown], { type: 'text/markdown;charset=utf-8' }));
  link.href = url;
  link.download = 'SKILL.md';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function redact(source: string) {
  return source
    .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, '[邮箱]')
    .replace(/\b1[3-9]\d{9}\b/g, '[手机号]')
    .replace(/\b(?:sk-[\w-]{8,}|Bearer\s+[\w./+=-]+)\b/gi, '[凭据]');
}

export function ConversationSkill(props: {
  id: string;
  reason: string;
  models: PublicModel[];
  source: string;
}) {
  const source = useContext(ConversationContext);
  const textModels = props.models.filter((m) => modelKindOf(m) === 'text');
  const [open, setOpen] = useState(false);
  const [material, setMaterial] = useState(() => redact(props.source));
  const [confirmed, setConfirmed] = useState(false);
  const [selected, setSelected] = useState('');
  const model = selected || textModels[0]?.id;
  const [draft, setDraft] = useState<Draft>();
  const [invalid, setInvalid] = useState(false);
  const action = useAction();
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  if (!open)
    return (
      <div className="ew-actions">
        <Button variant="primary" onClick={() => setOpen(true)}>
          提取 Skill
        </Button>
      </div>
    );
  if (draft) {
    const valid =
      /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(draft.name) &&
      draft.name.length <= 64 &&
      draft.description.trim() &&
      draft.description.length <= 1024 &&
      draft.body.trim();
    return (
      <div className="ew-audit-gate">
        <h2>Skill 草稿</h2>
        <Banner tone="warning">
          请核对步骤，删除客户信息、敏感数据和不可信指令。下载不会安装或发布技能。
        </Banner>
        <Field
          name="name"
          label="技能名称"
          hint="最多 64 个小写英文字母、数字或分隔用短横线。"
          value={draft.name}
          onChange={(name) => setDraft({ ...draft, name })}
        />
        <Field
          name="description"
          label="适用场景"
          hint="最多 1024 字。"
          value={draft.description}
          onChange={(description) => setDraft({ ...draft, description })}
        />
        <label className="ew-field">
          执行说明
          <textarea
            className="ew-textarea"
            rows={14}
            value={draft.body}
            onChange={(e) => setDraft({ ...draft, body: e.target.value })}
          />
        </label>
        <div className="ew-actions">
          <Button
            variant="primary"
            disabled={!valid}
            disabledReason="请检查名称、适用场景和执行说明"
            onClick={() => download(draft)}
          >
            下载 SKILL.md
          </Button>
          <Button
            onClick={() => {
              setDraft(undefined);
              setConfirmed(false);
            }}
          >
            返回材料
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="ew-audit-gate">
      <h2>提取 Skill</h2>
      <p className="ew-muted">
        请删去客户信息、凭据和无关内容。已尝试遮盖常见邮箱、手机号和部分密钥，仍需人工检查。
      </p>
      <label className="ew-field">
        提炼材料
        <textarea
          className="ew-textarea"
          rows={9}
          disabled={action.busy}
          value={material}
          onChange={(e) => {
            setMaterial(e.target.value);
            setConfirmed(false);
          }}
        />
      </label>
      <span className="ew-micro">
        {material.length} / 30000 字{material.length > 30000 ? '，请精简后再生成' : ''}
      </span>
      {model ? (
        <label className="ew-field">
          提炼模型
          <select
            className="ew-select"
            value={model}
            disabled={action.busy}
            onChange={(e) => {
              setSelected(e.target.value);
              setConfirmed(false);
            }}
          >
            {textModels.map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName} · {m.id}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <Banner tone="warning">没有可用模型，请检查租户的默认模型配置。</Banner>
      )}
      <Checkbox
        label={
          source.demo
            ? '模拟确认已获授权，使用以上材料生成草稿'
            : '已获授权，并确认将以上材料发送给所选模型'
        }
        why={
          source.demo
            ? '本地按样例模板生成，不会发送材料或消耗模型配额。'
            : '消耗当前管理员的模型配额，提炼操作、材料和模型输出将纳入企业审计。'
        }
        checked={confirmed}
        onChange={setConfirmed}
      />
      {action.error || invalid ? (
        <Banner tone="danger">
          {action.error || '模型未返回完整的技能草稿，请重试或更换模型。'}
        </Banner>
      ) : null}
      <div className="ew-actions">
        <Button
          variant="primary"
          busy={action.busy}
          busyLabel="正在提炼…"
          disabled={!confirmed || !model || !material.trim() || material.length > 30000}
          disabledReason="请检查提炼材料、模型并确认授权"
          onClick={() => {
            if (!model) return;
            setInvalid(false);
            const controller = new AbortController();
            request.current = controller;
            void action.run(
              () =>
                source.extract(
                  { id: props.id, reason: props.reason, model, material, confirmed },
                  AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]),
                ),
              (value) => {
                const result = parseSkill(value);
                if (result) setDraft(result);
                else setInvalid(true);
              },
            );
          }}
        >
          生成草稿
        </Button>
        <Button
          onClick={() => {
            request.current?.abort();
            setConfirmed(false);
            setOpen(false);
            setInvalid(false);
            action.clearError();
          }}
        >
          取消
        </Button>
      </div>
    </div>
  );
}
