import { useContext, useState, type FormEvent } from 'react';
import { formatTime, who, type AdminMember, type PublicModel } from '../api.js';
import { Badge, Banner, Button, Field } from '../components.js';
import { useAction, useAsync } from '../use-async.js';
import { ConversationHistory } from './conversation-history.js';
import { ConversationSkill } from './conversation-skill.js';

import {
  ConversationContext,
  type Cursor,
  type Entry,
  type Filters,
  type Submission,
} from './conversation-source.js';

interface Directory {
  members: AdminMember[];
  models: PublicModel[];
}
const label = { submitted: '用户输入', model: '模型输出', finalized: '应用最终答复' };
const states: Record<string, string> = {
  completed: '完成',
  failed: '失败',
  cancelled: '已取消',
  unknown: '结果未知',
};

function ArchiveBadge({ item }: { item: Submission }) {
  const status = item.expired ? 'expired' : item.status;
  if (!status) return null;
  const text = {
    archived: '已归档',
    archiving: '归档中',
    unknown: '结果未知',
    expired: '输入已过期',
  };
  return <Badge tone={status === 'archived' ? 'success' : 'warning'}>{text[status]}</Badge>;
}

function localDate(day: string, next = false) {
  const date = new Date(day + 'T00:00:00');
  if (next) date.setDate(date.getDate() + 1);
  return date.getTime();
}

export function AdminConversations({ members, models }: Directory) {
  const { demo } = useContext(ConversationContext);
  const [history, setHistory] = useState(false);
  const [filters, setFilters] = useState<Filters>({});
  const [pages, setPages] = useState<Cursor[]>([]);
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState('');
  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (key: string) => String(data.get(key) ?? '').trim();
    const member = value('member');
    const lowered = member.toLowerCase();
    const actor =
      members.find(
        (m) =>
          m.id === member ||
          m.email?.toLowerCase() === lowered ||
          m.phone === member ||
          m.name?.toLowerCase() === lowered ||
          `${m.name ?? ''}（${m.email ?? m.phone ?? m.id}）`.toLowerCase() === lowered,
      )?.id ?? member;
    const thread = value('thread');
    const from = value('from'),
      to = value('to');
    if (from && to && from > to) {
      setError('开始日期不能晚于结束日期。');
      return;
    }
    if (member.includes('@') && member === actor) {
      setError('找不到这个邮箱，请选择成员或输入用户 ID。');
      return;
    }
    setError('');
    setFilters({
      ...(actor ? { actor } : {}),
      ...(thread ? { thread } : {}),
      ...(from ? { from: localDate(from) } : {}),
      ...(to ? { until: localDate(to, true) } : {}),
    });
    setPages([]);
    setRevision((n) => n + 1);
  }
  return (
    <div className="ew-conversations">
      {!demo ? (
        <div className="ew-actions">
          <span className="ew-muted ew-grow">填写事由后可查看正文。完整答复可用于提取 Skill。</span>
          <Button size="sm" icon="policy" onClick={() => setHistory(true)}>
            操作记录
          </Button>
        </div>
      ) : null}
      {history ? <ConversationHistory close={() => setHistory(false)} /> : null}
      <form
        className="ew-card"
        onSubmit={search}
        autoComplete="off"
        onReset={() => {
          setError('');
          setFilters({});
          setPages([]);
          setRevision((n) => n + 1);
        }}
      >
        <div className="ew-audit-filters">
          <label className="ew-field">
            <span className="ew-label">成员</span>
            <input
              className="ew-input"
              name="member"
              list="audit-members"
              placeholder="姓名、邮箱、手机号或用户 ID"
            />
          </label>
          <datalist id="audit-members">
            {members.map((m) => {
              const contact = m.email ?? m.phone ?? m.id;
              const value = m.name ? `${m.name}（${contact}）` : contact;
              return (
                <option key={m.id} value={value}>
                  {m.id}
                </option>
              );
            })}
          </datalist>
          <Field label="会话号" name="thread" placeholder="全部会话" />
          <Field label="开始日期" name="from" type="date" />
          <Field label="结束日期" name="to" type="date" />
          <Button type="submit" variant="primary" icon="search">
            查询
          </Button>
          <button type="reset" className="ew-btn" data-variant="quiet">
            清空筛选
          </button>
        </div>
        {error ? <Banner tone="danger">{error}</Banner> : null}
        <span className="ew-muted">
          {demo
            ? '选择一轮对话，填写调查事由后查看正文。完整答复可用于提取 Skill。'
            : '仅列出已收到用户输入记录的受管对话，按本地时间排列。「已归档」表示分段齐全，模型是否成功请查看详情。'}
        </span>
      </form>
      <Results
        key={revision + '-' + pages.length}
        members={members}
        models={models}
        query={{ ...filters, cursor: pages.at(-1) }}
        page={pages.length + 1}
        previous={() => setPages(pages.slice(0, -1))}
        next={(cursor) => setPages([...pages, cursor])}
      />
    </div>
  );
}

function Results(
  props: Directory & {
    query: Filters & { cursor: Cursor | undefined };
    page: number;
    previous: () => void;
    next: (cursor: Cursor) => void;
  },
) {
  const [selected, setSelected] = useState('');
  const source = useContext(ConversationContext);
  const { state, reload } = useAsync(() => source.search(props.query));
  if (state.status === 'loading') return <p role="status">正在查询对话…</p>;
  if (state.status === 'error')
    return (
      <Banner tone="warning" action={<Button onClick={reload}>重试</Button>}>
        {state.message}
      </Banner>
    );
  const { items, more } = state.data;
  if (!Array.isArray(items)) {
    return <Banner tone="danger">对话查询响应无效，请检查调阅服务版本。</Banner>;
  }
  const current = items.find((item) => item.id === selected) ?? items[0];
  const last = items.at(-1);
  function member(id: string) {
    const entry = props.members.find((m) => m.id === id);
    return entry && (entry.email || entry.phone) ? who(entry) : id;
  }
  return (
    <div className="ew-audit-layout">
      <section className="ew-card" aria-label="对话列表">
        <div className="ew-card-head">
          <h2>对话记录</h2>
          <span className="ew-micro">第 {props.page} 页</span>
        </div>
        <div className="ew-audit-list">
          {items.map((item) => (
            <button
              key={item.id}
              type="button"
              className="ew-audit-item"
              aria-current={item.id === current?.id ? 'true' : undefined}
              onClick={() => setSelected(item.id)}
            >
              <span className="ew-audit-item-title">{item.sampleTitle ?? member(item.actor)}</span>
              <span className="ew-micro">
                {item.sampleTitle ? member(item.actor) + ' · ' : ''}
                {formatTime(item.at)}
              </span>
              <span className="ew-micro">{item.thread}</span>
              {!item.sampleTitle ? (
                <span className="ew-micro">回合 · {item.turn.slice(-12)}</span>
              ) : null}
              <ArchiveBadge item={item} />
            </button>
          ))}
        </div>
        <div className="ew-actions">
          {props.page > 1 ? (
            <Button size="sm" onClick={props.previous}>
              上一页
            </Button>
          ) : null}
          {more && last ? (
            <Button size="sm" onClick={() => props.next({ id: last.id, at: last.at })}>
              下一页
            </Button>
          ) : null}
        </div>
      </section>
      {current ? (
        <Detail
          key={current.id}
          item={current}
          name={member(current.actor)}
          models={props.models}
        />
      ) : (
        <section className="ew-card">
          <h2>没有符合条件的对话</h2>
          <p className="ew-muted">请检查成员、会话号和日期范围，或点击「清空筛选」查看全部记录。</p>
        </section>
      )}
    </div>
  );
}

function Detail({ item, name, models }: { item: Submission; name: string; models: PublicModel[] }) {
  const source = useContext(ConversationContext);
  const [reason, setReason] = useState('');
  const [events, setEvents] = useState<Entry[]>();
  const action = useAction();
  const prompts = events?.filter((e) => e.kind === 'submitted' && e.text?.trim()) ?? [];
  const answers =
    events?.filter(
      (e) =>
        e.text?.trim() &&
        (e.kind === 'finalized' ||
          (e.kind === 'model' && e.state === 'completed' && !e.incomplete)),
    ) ?? [];
  return (
    <section className="ew-card" aria-label="对话详情">
      <div className="ew-card-head">
        <h2>{item.sampleTitle ?? name}</h2>
        <ArchiveBadge item={item} />
        {events ? (
          <Button
            size="sm"
            onClick={() => {
              setEvents(undefined);
              setReason('');
            }}
          >
            收起正文
          </Button>
        ) : null}
      </div>
      <div className="ew-muted">
        {item.sampleTitle ? name + ' · ' : ''}
        {formatTime(item.at)}
        {name !== item.actor ? ' · ' + item.actor : ''}
        <br />
        会话号 {item.thread}
        <br />
        回合 {item.turn}
      </div>
      {events ? (
        <>
          <p className="ew-muted">事由「{reason}」</p>
          <div className="ew-transcript">
            {events.length === 0 ? <Banner tone="warning">记录已清理或当前不可用。</Banner> : null}
            {events.map((e, index) => (
              <article key={index} className="ew-transcript-block" data-kind={e.kind}>
                <header>
                  <span className="ew-strong">
                    {label[e.kind]} {e.model}
                  </span>
                  <span className="ew-micro">{formatTime(e.at)}</span>
                </header>
                {e.request ? (
                  <div className="ew-micro">
                    {states[e.state ?? 'unknown'] ?? '结果未知'} · 请求 {e.request}
                    {e.input != null && e.output != null
                      ? ' · 输入 ' + e.input + ' / 输出 ' + e.output + ' tokens'
                      : ''}
                    {e.tools?.length ? ' · 工具 ' + e.tools.join('、') : ''}
                  </div>
                ) : null}
                {e.incomplete ? (
                  <span className="ew-muted">记录不完整，部分内容可能已过期或尚未归档。</span>
                ) : null}
                {e.text === null ? (
                  <span className="ew-muted">正文已过期或不可用</span>
                ) : e.text ? (
                  <p>{e.text}</p>
                ) : null}
              </article>
            ))}
          </div>
          {!item.expired && prompts.length && answers.length ? (
            <ConversationSkill
              id={item.id}
              reason={reason}
              models={models}
              source={[...prompts, ...new Map(answers.map((e) => [e.text?.trim(), e])).values()]
                .map((e) => label[e.kind] + '\n' + e.text)
                .join('\n\n')}
            />
          ) : (
            <span className="ew-muted">有可用的用户输入和完整答复后才能提取 Skill。</span>
          )}
        </>
      ) : (
        <form
          className="ew-audit-gate"
          autoComplete="off"
          onSubmit={(event) => {
            event.preventDefault();
            const why = reason.trim();
            if (!why || why.length > 500 || action.busy) return;
            void action.run(
              () => source.read(item.id, why),
              (data) => {
                setReason(why);
                setEvents(data.events);
              },
            );
          }}
        >
          <div className="ew-actions ew-reasons" aria-label="快捷调查事由">
            {['提炼团队技能', '核对客户反馈', '复查回复质量'].map((why) => (
              <Button key={why} size="sm" onClick={() => setReason(why)}>
                {why}
              </Button>
            ))}
          </div>
          <Field
            label="调查事由"
            name="reason"
            required
            value={reason}
            onChange={setReason}
            placeholder="工单号或调阅原因"
            hint={
              source.demo
                ? '可点击上方事由快速填写。样例记录仅在本页保留。'
                : '调阅前将记录你的身份、事由和本轮编号。请勿在事由中填写对话原文。'
            }
          />
          {reason.trim().length > 500 ? <Banner tone="danger">事由最多 500 字。</Banner> : null}
          {action.error ? <Banner tone="danger">{action.error}</Banner> : null}
          <div className="ew-actions">
            <Button
              type="submit"
              variant="primary"
              busy={action.busy}
              disabled={!reason.trim() || reason.trim().length > 500}
              disabledReason="请填写 1 至 500 字的调查事由"
            >
              查看这轮对话
            </Button>
          </div>
        </form>
      )}
    </section>
  );
}
