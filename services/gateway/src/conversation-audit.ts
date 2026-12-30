import {
  createCipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto';
import { bearer, verifyAccessToken, type AccessClaims } from '@evowork/account';
import type { ResponsesEvent, ResponsesRequest } from './protocol.js';
import { EVENT } from './protocol.js';

export class AuditError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

type Identity = Pick<AccessClaims, 'tenant' | 'sub' | 'deviceId'>;
type EventType =
  'user.submitted' | 'model.started' | 'model.output' | 'model.ended' | 'reply.finalized';
type Envelope = {
  version: 1;
  tenant: string;
  actor: string;
  device: string;
  thread: string;
  turn: string;
  request: string | null;
  event: string;
  type: EventType;
  seq: number;
  policy: string;
  timestamp: number;
  expires: number;
  keyVersion: string;
  digest: string;
  nonce: string;
  tag: string;
  ciphertext: string;
};
export type AuditPublish = (key: string, record: Envelope) => Promise<void>;

function validId(x: unknown): x is string {
  return typeof x === 'string' && /^[a-zA-Z0-9_.:-]{1,128}$/.test(x);
}
function object(x: unknown): Record<string, unknown> {
  if (!x || typeof x !== 'object' || Array.isArray(x))
    throw new AuditError(400, 'audit_invalid_event');
  return x as Record<string, unknown>;
}
const encode = (value: unknown) => Buffer.from(JSON.stringify(value));
export interface AuditSettings {
  publicPem: string;
  tenants: ReadonlySet<string>;
  masterKey: Buffer;
  signingKey: Buffer;
  keyVersion: string;
  policy: string;
  days: number;
  publish: AuditPublish;
}

export class ConversationAudit {
  constructor(private readonly settings: AuditSettings) {}

  identity(auth: string | undefined): Identity | undefined {
    const result = verifyAccessToken(bearer(auth) ?? '', { publicPem: this.settings.publicPem });
    if (
      !result.ok ||
      result.claims.aud !== 'evowork-enterprise' ||
      !result.claims.scope.split(' ').includes('gateway')
    )
      throw new AuditError(401, 'audit_identity_required');
    return this.settings.tenants.has(result.claims.tenant) ? result.claims : undefined;
  }

  private key(tenant: string, use: string) {
    return Buffer.from(
      hkdfSync(
        'sha256',
        use === 'audit-content' ? this.settings.masterKey : this.settings.signingKey,
        tenant,
        use,
        32,
      ),
    );
  }

  private signature(id: Identity, thread: string, turn: string, expires: number) {
    return createHmac('sha256', this.key(id.tenant, 'audit-receipt'))
      .update(encode([id.tenant, id.sub, id.deviceId, thread, turn, expires, this.settings.policy]))
      .digest('base64url');
  }

  private verifyReceipt(id: Identity, thread: string, receipt: unknown) {
    if (typeof receipt !== 'string') throw new AuditError(403, 'audit_invalid_receipt');
    const [turn, rawExpiry, supplied, extra] = receipt.split('~');
    const expiry = Number(rawExpiry);
    if (
      extra !== undefined ||
      !validId(turn) ||
      !Number.isSafeInteger(expiry) ||
      Date.now() >= expiry ||
      !supplied ||
      !/^[a-zA-Z0-9_-]{43}$/.test(supplied) ||
      !timingSafeEqual(Buffer.from(supplied), Buffer.from(this.signature(id, thread, turn, expiry)))
    )
      throw new AuditError(403, 'audit_invalid_receipt');
    return turn;
  }

  async desktop(id: Identity, input: unknown) {
    const e = object(input);
    if (
      !validId(e.thread) ||
      !validId(e.turn) ||
      e.turn.length > 64 ||
      !validId(e.event) ||
      typeof e.text !== 'string' ||
      Buffer.byteLength(e.text) > 512 * 1024 ||
      (e.type !== 'user.submitted' && e.type !== 'reply.finalized')
    )
      throw new AuditError(400, 'audit_invalid_event');
    if (
      e.type === 'reply.finalized' &&
      (this.verifyReceipt(id, e.thread, e.receipt) !== e.turn || !validId(e.kernelTurn))
    )
      throw new AuditError(403, 'audit_invalid_receipt');
    await this.write(
      id,
      e.thread,
      e.turn,
      null,
      e.type,
      0,
      {
        text: e.text,
        ...(e.type === 'reply.finalized' ? { kernelTurn: e.kernelTurn } : {}),
      },
      e.event,
    );
    if (e.type === 'reply.finalized') return { accepted: true };
    const expires = Date.now() + 24 * 3600_000;
    return { receipt: [e.turn, expires, this.signature(id, e.thread, e.turn, expires)].join('~') };
  }

  async open(id: Identity, req: ResponsesRequest, request: string) {
    let meta: Record<string, unknown>;
    try {
      meta = object(JSON.parse(req.client_metadata?.['x-codex-turn-metadata'] ?? '{}'));
    } catch {
      throw new AuditError(400, 'audit_invalid_turn');
    }
    const { thread_id: thread, turn_id: nativeTurn, evowork_audit: receipt } = meta;
    if (!validId(thread) || !validId(nativeTurn) || typeof receipt !== 'string')
      throw new AuditError(403, 'audit_receipt_required');
    const turn = this.verifyReceipt(id, thread, receipt);
    let seq = 0;
    const write = (type: EventType, data: unknown) =>
      this.write(id, thread, turn, request, type, seq++, data);
    await write('model.started', { model: req.model, kernelTurn: nativeTurn });
    let ended = false;
    const end = async (state: string, usage?: unknown) => {
      if (ended) return;
      ended = true;
      await write('model.ended', { state, usage, lastSeq: seq - 1 });
    };
    return {
      end,
      before: async (event: ResponsesEvent) => {
        if (event.type === EVENT.outputTextDelta) {
          await write('model.output', { text: event.delta });
        } else if (event.type === EVENT.outputItemDone) {
          const item = object(event.item);
          if (item.type === 'function_call')
            await write('model.output', { tool: item.name, call: item.call_id });
        } else if (event.type === EVENT.completed) {
          await end('completed', object(event.response).usage);
        } else if (event.type === EVENT.failed || event.type === EVENT.incomplete) {
          await end('failed');
        }
      },
    };
  }

  private async write(
    id: Identity,
    thread: string,
    turn: string,
    request: string | null,
    type: EventType,
    seq: number,
    data: unknown,
    externalId?: string,
  ) {
    const now = Date.now();
    const event = externalId
      ? createHmac('sha256', this.key(id.tenant, 'audit-event-id'))
          .update(encode([id.sub, id.deviceId, thread, type, externalId]))
          .digest('hex')
      : randomUUID();
    const header = {
      version: 1 as const,
      tenant: id.tenant,
      actor: id.sub,
      device: id.deviceId,
      thread,
      turn,
      request,
      event,
      type,
      seq,
      policy: this.settings.policy,
      timestamp: now,
      expires: now + this.settings.days * 86400_000,
      keyVersion: this.settings.keyVersion,
    };
    const plaintext = encode(data);
    const digest = createHmac('sha256', this.key(id.tenant, 'audit-digest'))
      .update(encode([thread, turn, request, type, seq]))
      .update(plaintext)
      .digest('base64');
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key(id.tenant, 'audit-content'), nonce);
    cipher.setAAD(
      encode([Object.entries(header).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)), digest]),
    );
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    let timeout: NodeJS.Timeout | undefined;
    try {
      const deadline = new Promise<never>((_, reject) => {
        timeout = setTimeout(() => reject(new Error('audit deadline')), 10000);
      });
      await Promise.race([
        deadline,
        this.settings.publish(JSON.stringify([id.tenant, request ?? turn]), {
          ...header,
          digest,
          nonce: nonce.toString('base64'),
          tag: cipher.getAuthTag().toString('base64'),
          ciphertext: ciphertext.toString('base64'),
        }),
      ]);
    } catch {
      throw new AuditError(503, 'audit_unavailable');
    } finally {
      clearTimeout(timeout);
    }
  }
}
