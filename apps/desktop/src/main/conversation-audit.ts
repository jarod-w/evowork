import { createHash } from 'node:crypto';
import type { AccountSession } from './account.js';

// This opt-in is installed by the enterprise on managed workstations. Use the same
// authenticated origin as the hosted gateway, never an address from renderer input.
export function desktopConversationAudit(
  tenant: string | undefined,
  account: Pick<AccountSession, 'origins' | 'accessToken'>,
  fetchImpl: typeof fetch = fetch,
) {
  if (!tenant) return undefined;
  const origin = account.origins.identityOrigin;
  if (!origin || new URL(origin).protocol !== 'https:')
    throw new Error('企业审计需要 HTTPS 企业网关地址。');
  const url = new URL('/enterprise/v1/audit/events', origin);
  const pending = new Map<string, Set<Promise<void>>>();
  const receipts = new Map<string, string>();
  const key = (thread: string, kernelTurn: string) => JSON.stringify([thread, kernelTurn]);
  async function post(event: Record<string, string>) {
    const token = account.accessToken();
    if (!token) throw new Error('请先登录企业账号再使用审计工作区。');
    const encoded = token.split('.')[1];
    const claims = JSON.parse(Buffer.from(encoded ?? '', 'base64url').toString()) as {
      tenant_id?: unknown;
      aud?: unknown;
    };
    if (claims.aud !== 'evowork-enterprise' || claims.tenant_id !== tenant)
      throw new Error('当前账号不属于这个受管工作区。');
    const res = await fetchImpl(url, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(15000),
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: JSON.stringify(event),
    });
    if (res.status !== 202) throw new Error('企业审计服务未确认，请稍后重试。');
    return (await res.json()) as { receipt?: string };
  }
  return {
    async submit(thread: string, submission: string, text: string) {
      // The kernel accepts at most 128 characters for the signed metadata value.
      const turn = /^[a-zA-Z0-9_.:-]{1,64}$/.test(submission)
        ? submission
        : createHash('sha256').update(submission).digest('base64url');
      const { receipt } = await post({ thread, turn, event: turn, type: 'user.submitted', text });
      if (!receipt) throw new Error('企业审计服务没有返回回执。');
      return receipt;
    },
    bind(thread: string, turn: Promise<string>, receipt: string) {
      const inFlight = pending.get(thread) ?? new Set<Promise<void>>();
      pending.set(thread, inFlight);
      const binding = turn
        .then(
          (id) => {
            receipts.set(key(thread, id), receipt);
          },
          () => {},
        )
        .finally(() => {
          inFlight.delete(binding);
          if (!inFlight.size) pending.delete(thread);
        });
      inFlight.add(binding);
    },
    forget(thread: string, turn: string) {
      receipts.delete(key(thread, turn));
    },
    async final(thread: string, kernelTurn: string, item: string, text: string) {
      if (!receipts.has(key(thread, kernelTurn))) await Promise.all(pending.get(thread) ?? []);
      const receipt = receipts.get(key(thread, kernelTurn));
      if (!receipt) throw new Error('企业审计缺少回合回执。');
      await post({
        thread,
        turn: receipt.split('~')[0]!,
        receipt,
        kernelTurn,
        event: item,
        type: 'reply.finalized',
        text,
      });
    },
  };
}
