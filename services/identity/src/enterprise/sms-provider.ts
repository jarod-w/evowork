import { createHash, createHmac, randomUUID } from 'node:crypto';
export type DeliveryState = 'accepted' | 'delivered' | 'failed' | 'unknown';
export interface SmsProvider {
  readonly invites: boolean;
  template: (kind: 'invite' | 'code') => string;
  send: (
    phone: string,
    request: string,
    code?: string,
  ) => Promise<{ state: DeliveryState; bizId?: string }>;
  query: (phone: string, bizId: string, date: Date, request: string) => Promise<DeliveryState>;
}
const sha = (s: string) => createHash('sha256').update(s).digest('hex');
// 阿里云 OpenAPI ACS3。号码和模板参数只放在 POST 表单，不拼进日志或 URL。
export function aliyunSms(
  env: NodeJS.ProcessEnv,
  transport: typeof fetch = fetch,
): SmsProvider | undefined {
  const invites = env.EVOWORK_SMS_INVITE_ENABLED === '1';
  if (env.EVOWORK_SMS_ENABLED !== '1') {
    if (invites) throw new Error('开启短信邀请前必须启用短信验证码');
    return;
  }
  if ((env.CI || env.NODE_ENV === 'test') && transport === fetch)
    throw new Error('测试环境禁止真实短信');
  function setting(name: string) {
    const v = env['EVOWORK_SMS_' + name]?.trim();
    if (!v) throw new Error('缺少短信配置 ' + name);
    return v;
  }
  const access = setting('ACCESS_KEY_ID'),
    secret = setting('ACCESS_KEY_SECRET'),
    sign = setting('SIGN_NAME');
  const templates = {
    invite: invites ? setting('INVITE_TEMPLATE') : '',
    code: setting('CODE_TEMPLATE'),
  };
  if (
    !/^SMS_\d+$/.test(templates.code) ||
    (invites && (templates.invite === templates.code || !/^SMS_\d+$/.test(templates.invite)))
  )
    throw new Error('请配置有效的验证码模板，启用短信邀请时须使用不同的通知模板');
  async function rpc(action: string, params: Record<string, string>) {
    const body = new URLSearchParams(params).toString();
    const host = 'dysmsapi.aliyuncs.com';
    const headers: Record<string, string> = {
      'content-type': 'application/x-www-form-urlencoded',
      host,
      'x-acs-action': action,
      'x-acs-content-sha256': sha(body),
      'x-acs-date': new Date().toISOString().slice(0, 19) + 'Z',
      'x-acs-signature-nonce': randomUUID(),
      'x-acs-version': '2017-05-25',
    };
    const names = Object.keys(headers).sort(),
      signed = names.join(';');
    const canonical = [
      'POST',
      '/',
      '',
      names.map((n) => n + ':' + headers[n] + '\n').join(''),
      signed,
      sha(body),
    ].join('\n');
    const algorithm = 'ACS3-HMAC-SHA256';
    const signature = createHmac('sha256', secret)
      .update(algorithm + '\n' + sha(canonical))
      .digest('hex');
    headers.authorization =
      algorithm + ' Credential=' + access + ',SignedHeaders=' + signed + ',Signature=' + signature;
    const response = await transport('https://' + host + '/', {
      method: 'POST',
      headers,
      body,
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (response.status >= 500) throw new Error('短信状态未知');
    return (await response.json()) as {
      Code?: string;
      BizId?: string;
      SmsSendDetailDTOs?: { SmsSendDetailDTO?: { SendStatus: number; OutId?: string }[] };
    };
  }
  return {
    invites,
    template: (kind) => templates[kind],
    async send(phone, request, code) {
      if (code === undefined ? !invites : !/^\d{6}$/.test(code)) return { state: 'failed' };
      try {
        const res = await rpc('SendSms', {
          PhoneNumbers: phone.slice(3),
          SignName: sign,
          TemplateCode: code ? templates.code : templates.invite,
          OutId: request,
          ...(code ? { TemplateParam: JSON.stringify({ code }) } : {}),
        });
        if (res.Code === 'OK' && res.BizId) return { state: 'accepted', bizId: res.BizId };
        return { state: res.Code && res.Code !== 'OK' ? 'failed' : 'unknown' };
      } catch {
        return { state: 'unknown' };
      }
    },
    async query(phone, bizId, date, request) {
      try {
        const res = await rpc('QuerySendDetails', {
          PhoneNumber: phone.slice(3),
          BizId: bizId,
          SendDate: new Date(date.getTime() + 28800000)
            .toISOString()
            .slice(0, 10)
            .replaceAll('-', ''),
          PageSize: '10',
          CurrentPage: '1',
        });
        const row = res.SmsSendDetailDTOs?.SmsSendDetailDTO?.find((d) => d.OutId === request);
        if (res.Code !== 'OK' || !row) return 'unknown';
        return row.SendStatus === 3 ? 'delivered' : row.SendStatus === 2 ? 'failed' : 'accepted';
      } catch {
        return 'unknown';
      }
    },
  };
}
