import { gatewayHeaders, prepareSkillRequest } from '../conversation-skill.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { z } from 'zod';
import { bearer, verifyResourceToken, openAiResponsesBody } from '@evowork/account';
import {
  restriction,
  createDefaultSensitivePolicy,
  createMasterKeyProvider,
  createSensitiveStage,
  encodeSensitiveSummaryHeader,
  parseSensitivePolicyConfig,
  SENSITIVE_SUMMARY_HEADER,
} from '@evowork/sensitive';
import { decryptSecret } from '../secret-box.js';
import { assertUpstreamSafe } from '../ssrf.js';
import {
  handleHostedImageHttp,
  handleHostedVideoHttp,
  type MediaProxyContext,
} from '../media-proxy.js';
import {
  chatCompletionsTargetUrl,
  prefersChatCompletions,
  relayChatAsResponses,
  responsesTargetUrl,
  responsesToChatRequest,
} from '../chat-adapter.js';
import { relayUpstream } from '../http.js';
import { currentMember } from './auth.js';
import { authorization } from './grants.js';
import { restrictHistory } from './history-access.js';
import { check, digest, id, transaction, type Context } from './db.js';
import { videoEstimate } from './list-prices.js';
import { finish, reserve } from './credits.js';

function paused(res: ServerResponse, reason: string) {
  const message = (
    {
      balance: '公司余额不足，请联系运营充值',
      company_monthly: '请管理员调整公司月预算',
      member_monthly: '个人月上限不足，请申请追加',
      task_cap: '单任务上限不足，请申请追加',
    } as Record<string, string>
  )[reason];
  res.statusCode = 402;
  res.end(
    JSON.stringify({
      code: 'BUDGET_PAUSED',
      reason,
      error: { code: 'BUDGET_PAUSED', message, reason, outcomeUnknown: false },
    }),
  );
}

// 预占与结算分别提交，网络往返期间不占连接、不持余额锁。
export async function modelProxy(
  ctx: Context,
  req: IncomingMessage,
  res: ServerResponse,
  path: string,
  read: () => Promise<unknown>,
  skill?: { origin: string; token: string; material: string },
) {
  const actor = verifyResourceToken(
    bearer(req.headers.authorization) ?? '',
    { publicPem: ctx.keys.publicPem, expectedKid: ctx.keys.kid },
    'gateway',
  );
  check(actor.ok && actor.claims.aud !== 'evowork-ops');
  const { tenant: t, sub: u, deviceId } = actor.claims;
  // 仅派生租户、成员隔离的调用号，不存储客户请求头、会话标识或正文。
  const retry = req.headers['idempotency-key'] ?? req.headers['x-client-request-id'];
  let requestId: string = id();
  if (req.method === 'POST' && !skill && retry !== undefined) {
    const hex = digest(JSON.stringify([t, u, z.string().trim().min(1).max(256).parse(retry)]));
    requestId = [
      hex.slice(0, 8),
      hex.slice(8, 12),
      '8' + hex.slice(13, 16),
      'a' + hex.slice(17, 20),
      hex.slice(20, 32),
    ].join('-');
  }
  const key = { tenantId: t, userId: u, requestId };
  const kind = path === '/v1/responses' ? 'text' : path.includes('/image-') ? 'image' : 'video';
  const budgetRef = skill
    ? id()
    : req.method === 'POST'
      ? z.uuidv4().parse(req.headers['x-evowork-budget-ref'])
      : undefined;
  const task = path.match(/^\/v1\/evowork\/video-operations\/([^/]+)/)?.[1];
  const taskDigest = (value: string) => digest([t, u, value].join(':'));
  const matrix = (
    await ctx.pool.query(
      'select settings,matrix_version from data_policy_matrix where tenant_id=$1',
      [t],
    )
  ).rows[0];
  const category = z
    .enum(['public', 'office', 'contract', 'cost', 'payroll'])
    .parse(skill ? 'office' : (req.headers['x-evowork-data-class'] ?? 'office'));
  const guard = matrix
    ? restriction(
        matrix.settings,
        ['public', 'office', 'contract', 'cost', 'payroll'].indexOf(category),
        0,
      )
    : 0;
  check(
    (!skill || guard === 0) && guard < 2 && (kind === 'text' || !guard || req.method === 'GET'),
    403,
    '企业资料策略不允许本次模型请求',
  );
  const { configs, history } = await transaction(ctx.pool, async (db) => {
    const member = await currentMember(db, t, u, req.method !== 'GET');
    check(
      (
        await db.query(
          'SELECT 1 FROM devices WHERE tenant_id=$1 AND user_id=$2 AND device_id=$3 AND challenge IS NULL AND expires_at>now() AND EXISTS (SELECT 1 FROM users WHERE id=$2 AND min_token_iat<=$4)',
          [t, u, deviceId, actor.claims.iat],
        )
      ).rowCount,
      401,
      '设备已失效',
    );
    const rows = (
      await db.query(
        `SELECT EXISTS(SELECT 1 FROM model_credit_prices WHERE model_id=p.id AND unit='token_out' AND effective_from<=now()) by_tokens,p.id,p.display_name,p.kind,p.provider,coalesce(m.endpoint,p.base_url) base_url,coalesce(m.upstream,p.upstream_model) upstream_model,coalesce(m.api_key_enc,p.api_key_enc) api_key_enc FROM platform_models p left join tenant_models m on p.id=m.model_id and m.tenant_id=$3 WHERE p.enabled AND p.kind=$1 AND ($2::text IS NULL OR p.id=(SELECT model_id FROM media_charges WHERE digest=$2 and tenant_id=$3))`,
        [kind, task ? taskDigest(task) : null, t],
      )
    ).rows;
    const history =
      member.kind === 'company' && !skill && kind === 'text' && budgetRef
        ? {
            key: (await authorization(db, t, u)).businessHistoryKey,
            previous: (
              await db.query(
                'SELECT business_history_key FROM credit_task_totals WHERE tenant_id=$1 AND budget_ref=$2',
                [t, budgetRef],
              )
            ).rows[0]?.business_history_key as string | null | undefined,
          }
        : undefined;
    return {
      history,
      configs: rows.map((r) => ({
        byTokens: r.by_tokens,
        modelId: r.id,
        displayName: r.display_name,
        baseUrl: r.base_url,
        apiKey: decryptSecret(ctx.master, r.api_key_enc),
        provider: r.provider,
        upstreamModel: r.upstream_model,
        adapter: r.provider,
        kind: r.kind,
      })),
    };
  });
  let bindHistory: string | undefined;
  let held = false;
  const hold = async (modelId: string, usage: Record<string, number>) => {
    const result = await transaction(ctx.pool, async (db) => {
      const reservation = await reserve(db, {
        ...key,
        budgetRef,
        modelId,
        usage,
        appId: skill ? undefined : req.headers['x-evowork-app-id'],
      });
      if (bindHistory !== undefined && !reservation.code && !reservation.replayed) {
        // 沿用根任务计费标识，压缩掉原始工具输出后仍能识别旧上下文。
        check(
          (await authorization(db, t, u)).businessHistoryKey === history?.key,
          403,
          '数据权限已变化，请重试',
        );
        await db.query(
          `UPDATE credit_task_totals SET business_history_key=CASE
          WHEN business_history_key IS NULL OR business_history_key=$3 THEN $3 ELSE '' END
          WHERE tenant_id=$1 AND budget_ref=$2`,
          [t, budgetRef, bindHistory],
        );
      }
      return reservation;
    });
    // 原流已交付或仍在执行时不能再次请求上游，且不能释放原调用的预占。
    check(!result.replayed, 409, '本次调用已受理，请查看原任务结果，勿重复提交');
    if (result.code) {
      paused(res, result.reason!);
      return false;
    }
    held = true;
    return true;
  };
  const settle = async (usage: Record<string, number>) => {
    await transaction(ctx.pool, (db) => finish(db, 'settle', { ...key, usage }));
    held = false;
  };
  try {
    if (kind !== 'text') {
      let modelId = '';
      const enterprise: MediaProxyContext['enterprise'] = {
        models: configs,
        ...(ctx.lookupUsage ? { requestId: key.requestId } : {}),
        reserve: (model, quantity, resolution) => {
          modelId = model;
          if (kind === 'video' && configs.find((c) => c.modelId === model)?.byTokens) {
            check(resolution === '480p' || resolution === '720p', 400, '请使用 480p 或 720p');
            return hold(model, videoEstimate(quantity, resolution));
          }
          return hold(model, kind === 'image' ? { image: quantity } : { video_second: quantity });
        },
        imageDone: (count) => settle({ image: count }),
        videoSubmitted: async (taskId, seconds) => {
          await ctx.pool.query('INSERT INTO media_charges VALUES($1,$2,$3,$4,$5,$6)', [
            taskDigest(taskId),
            t,
            u,
            modelId,
            key.requestId,
            seconds,
          ]);
          held = false;
        },
        videoFinished: async (taskId, status, tokens) => {
          if (!['succeeded', 'failed', 'expired', 'cancelled'].includes(status)) return;
          await transaction(ctx.pool, async (db) => {
            const row = (
              await db.query(
                'SELECT request_id,seconds,estimate FROM media_charges JOIN credit_reservations USING(request_id) WHERE digest=$1',
                [taskDigest(taskId)],
              )
            ).rows[0];
            check(row);
            const tokenBased = row.estimate.token_out !== undefined;
            if (status === 'succeeded' && tokenBased && !tokens) {
              await finish(db, 'unknown', { ...key, requestId: row.request_id });
              return;
            }
            await finish(db, status === 'succeeded' ? 'settle' : 'release', {
              ...key,
              requestId: row.request_id,
              usage: tokenBased && tokens ? { token_out: tokens } : { video_second: row.seconds },
            });
          });
        },
      };
      const handle = kind === 'image' ? handleHostedImageHttp : handleHostedVideoHttp;
      await handle(req, res, path, {
        enterprise,
        actor: actor.claims,
        allowPrivateUpstreams: false,
      });
      return;
    }
    const raw = z
      .object({
        model: z.string(),
        input: z.array(z.unknown()),
        max_output_tokens: z.int().min(1).max(1000000).default(4096),
      })
      .passthrough()
      .parse(await read());
    const model = configs.find((m) => m.modelId === raw.model);
    check(model, 403, '企业模型不可用');
    delete raw.client_metadata;
    delete raw.thread_id;
    delete raw.threadId;
    raw.prompt_cache_key = digest(budgetRef!);
    if (history) {
      const expired = history.previous != null && history.previous !== history.key;
      const { protectedData, restricted } = restrictHistory(raw, history.key, expired);
      if (protectedData || history.previous != null) bindHistory = restricted ? '' : history.key;
      if (restricted) raw.prompt_cache_key = digest([budgetRef, history.key, requestId].join(':'));
    }
    const stage = createSensitiveStage({
      policyProvider: {
        getPolicy: async () => {
          const encrypted = (
            await ctx.pool.query('SELECT protection_enc FROM tenants WHERE id=$1', [t])
          ).rows[0]?.protection_enc;
          const policy = encrypted
            ? parseSensitivePolicyConfig(JSON.parse(decryptSecret(ctx.master, encrypted)).policy)
            : undefined;
          if (!guard) return policy;
          return {
            ...(policy?.enabled ? policy : createDefaultSensitivePolicy()),
            enabled: true,
            executionMode: 'cloud' as const,
            failMode: 'closed' as const,
            blockImages: true,
            version: matrix.matrix_version,
          };
        },
      },
      keyProvider: createMasterKeyProvider(ctx.master),
      onStats: (_, items) => {
        for (const item of items)
          void ctx.pool
            .query(
              `INSERT INTO sensitive_counts VALUES($1,current_date,$2,$3,$4,$5) ON CONFLICT(tenant_id,day,version,category,action) DO UPDATE SET hits=sensitive_counts.hits+excluded.hits`,
              [t, item.policyVersion, item.category, item.action, item.count],
            )
            .catch(() => process.stderr.write('sensitive stats failed\n'));
      },
    });
    const masked = await stage.maskRequest(raw, { tenant: t, subject: u });
    if (masked.blocked) {
      res.statusCode = 403;
      res.end(JSON.stringify({ error: { code: masked.errorCode, message: masked.message } }));
      return;
    }
    const summary = encodeSensitiveSummaryHeader(masked.summary);
    if (summary) res.setHeader(SENSITIVE_SUMMARY_HEADER, summary);
    const restorer = masked.reverseMap.size ? stage.createRestorer(masked.reverseMap) : undefined;
    if (skill) {
      const prepared = await prepareSkillRequest(
        skill.origin,
        req.headers.authorization!,
        { model: raw.model, material: skill.material },
        skill.token,
      );
      Object.assign(raw, prepared);
    }
    const chat = !skill && prefersChatCompletions(model.baseUrl, model.adapter);
    const target = chat
      ? chatCompletionsTargetUrl(model.baseUrl)
      : responsesTargetUrl(model.baseUrl);
    const safe = skill
      ? { ok: true, url: new URL('/v1/responses', skill.origin).href }
      : await assertUpstreamSafe(target, { allowPrivate: false });
    check(safe.ok, 400, '上游地址无效');
    const deep = model.provider === 'deepseek';
    const toolNames = new Map<string, import('@evowork/account').KernelToolName>();
    const body = JSON.stringify(
      skill
        ? raw
        : chat
          ? responsesToChatRequest(masked.request, model.upstreamModel, deep, toolNames)
          : openAiResponsesBody(masked.request, model.upstreamModel),
    );
    if (
      !(await hold(model.modelId, {
        token_in: Math.ceil(Buffer.byteLength(body) / 3),
        token_out: raw.max_output_tokens,
      }))
    )
      return;
    const cancel = new AbortController();
    res.once('close', () => cancel.abort());
    const response = await (ctx.modelFetch ?? fetch)(safe.url, {
      method: 'POST',
      redirect: 'error',
      headers: {
        ...(ctx.lookupUsage ? { 'x-client-request-id': key.requestId } : {}),
        'content-type': 'application/json',
        ...(skill
          ? {
              authorization: req.headers.authorization!,
              'x-evowork-require-audit': '1',
              ...gatewayHeaders(skill.token),
            }
          : { authorization: 'Bearer ' + model.apiKey }),
      },
      body,
      signal: AbortSignal.any([cancel.signal, AbortSignal.timeout(300000)]),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status >= 400 && response.status < 500 && response.status !== 408) {
        await transaction(ctx.pool, (db) => finish(db, 'release', key));
        held = false;
      }
      res.statusCode = response.status;
      res.end(JSON.stringify({ error: { message: '模型调用失败，请检查模型配置或稍后再试' } }));
      return;
    }
    const type = chat
      ? 'text/event-stream'
      : (response.headers.get('content-type') ?? 'application/json');
    res.writeHead(200, { 'content-type': type, 'x-accel-buffering': 'no' });
    const usage = chat
      ? await relayChatAsResponses(response, res, restorer, deep, toolNames)
      : await relayUpstream(response, res, type, restorer);
    const cached = usage.cached ?? 0;
    if (usage.tokensIn || usage.tokensOut)
      await settle({
        token_in: usage.tokensIn - cached,
        token_cached: cached,
        token_out: usage.tokensOut,
      });
    res.end();
  } finally {
    if (held) await transaction(ctx.pool, (db) => finish(db, 'unknown', key));
  }
}
