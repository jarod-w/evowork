import { ConversationContext } from './conversation-source.js';
import { useContext, useState } from 'react';
import { api, formatTime } from '../api.js';
import { Banner, Button, Dialog } from '../components.js';
import { useAsync } from '../use-async.js';

interface AccessRecord {
  id: string;
  at: number;
  purpose: 'read' | 'extract';
  thread: string;
  turn: string | null;
  reason: string;
}

// Load reasons only while the dialog is open. The server scopes every page to
// the authenticated investigator, independent of the member being inspected.
function AccessPage({ before, more }: { before: string | undefined; more: (id: string) => void }) {
  const request = useContext(ConversationContext).transport ?? api;
  const { state, reload } = useAsync(() =>
    request<{ items: AccessRecord[]; more: boolean }>('/v1/admin/conversations/history', {
      method: 'POST',
      body: JSON.stringify({ before }),
    }),
  );
  if (state.status === 'loading') return <p role="status">正在读取操作记录…</p>;
  if (state.status === 'error')
    return (
      <Banner tone="warning" action={<Button onClick={reload}>重试</Button>}>
        {state.message}
      </Banner>
    );
  const { items } = state.data;
  if (!Array.isArray(items))
    return <Banner tone="danger">无法读取操作记录，请检查调阅服务版本。</Banner>;
  const last = items.at(-1);
  if (!last) return <p className="ew-muted">没有更多操作记录。</p>;
  return (
    <>
      {items.map((item) => (
        <article className="ew-transcript-block" key={item.id}>
          <header>
            <strong>{item.purpose === 'read' ? '查看对话' : '提取 Skill'}</strong>
            <span className="ew-micro">{formatTime(item.at)}</span>
          </header>
          <span className="ew-muted">
            会话号 {item.thread}
            {item.turn ? ' · 回合 ' + item.turn : ''}
          </span>
          <p>事由「{item.reason}」</p>
        </article>
      ))}
      {state.data.more ? (
        <Button size="sm" onClick={() => more(last.id)}>
          更早记录
        </Button>
      ) : null}
    </>
  );
}

export function ConversationHistory({ close }: { close: () => void }) {
  const [pages, setPages] = useState<string[]>([]);
  return (
    <Dialog
      title="我的操作记录"
      wide
      onCancel={close}
      cancelLabel="关闭"
      onConfirm={() => setPages(pages.slice(0, -1))}
      confirmLabel="上一页"
      confirmDisabled={!pages.length}
      confirmDisabledReason="已是第一页"
    >
      <p className="ew-muted">仅展示你在本租户发起的调阅和提取请求，包含未成功的请求。</p>
      <div className="ew-transcript ew-access-history" key={pages.length}>
        <AccessPage before={pages.at(-1)} more={(id) => setPages([...pages, id])} />
      </div>
    </Dialog>
  );
}
