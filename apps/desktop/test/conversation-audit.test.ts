import { expect, it, vi } from 'vitest';
import { desktopConversationAudit } from '../src/main/conversation-audit.js';

it('将原文和最终文本绑定到同一回执，等待内核回合绑定后才发最终事件', async () => {
  const accessToken = () =>
    'header.' +
    Buffer.from('{"aud":"evowork-enterprise","tenant_id":"org"}').toString('base64url') +
    '.sig';
  const events: Record<string, string>[] = [];
  const send: typeof fetch = async (url, init) => {
    expect(String(url)).toBe('https://identity.example/enterprise/v1/audit/events');
    expect(init?.redirect).toBe('error');
    const body = JSON.parse(String(init?.body)) as Record<string, string>;
    events.push(body);
    return Response.json({ receipt: body.turn + '~signed' }, { status: 202 });
  };
  const audit = desktopConversationAudit(
    'org',
    { origins: { identityOrigin: 'https://identity.example' }, accessToken },
    send,
  )!;
  const receipt = await audit.submit('thread', 'a'.repeat(128), '用户原文');
  expect(receipt.length).toBeLessThanOrEqual(128);
  let bind!: (id: string) => void;
  audit.bind(
    'thread',
    new Promise((resolve) => {
      bind = resolve;
    }),
    receipt,
  );
  const final = audit.final('thread', 'kernel', 'item', '最终答复');
  expect(events).toHaveLength(1);
  bind('kernel');
  await final;
  expect(events[1]).toMatchObject({
    turn: events[0]?.turn,
    receipt,
    kernelTurn: 'kernel',
    text: '最终答复',
    type: 'reply.finalized',
  });
  audit.forget('thread', 'kernel');
  await expect(audit.final('thread', 'kernel', 'item', '最终答复')).rejects.toThrow('回执');
});

it('关闭审计或身份不匹配时不发送内容', async () => {
  const account = {
    origins: { identityOrigin: 'https://identity.example' },
    accessToken: () =>
      'h.' +
      Buffer.from('{"aud":"evowork-enterprise","tenant_id":"other"}').toString('base64url') +
      '.s',
  };
  const send = vi.fn<typeof fetch>();
  expect(desktopConversationAudit(undefined, account, send)).toBeUndefined();
  const audit = desktopConversationAudit('org', account, send)!;
  await expect(audit.submit('thread', 'turn', 'text')).rejects.toThrow('受管工作区');
  expect(send).not.toHaveBeenCalled();
});
