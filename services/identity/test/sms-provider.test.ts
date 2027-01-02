import { describe, expect, it, vi } from 'vitest';
import { aliyunSms } from '../src/enterprise/sms-provider.js';

const test = {
  EVOWORK_SMS_ENABLED: '1',
  EVOWORK_SMS_INVITE_ENABLED: '1',
  EVOWORK_SMS_ACCESS_KEY_ID: 'qa',
  EVOWORK_SMS_ACCESS_KEY_SECRET: 'isolated',
  EVOWORK_SMS_INVITE_TEMPLATE: 'SMS_11',
  EVOWORK_SMS_CODE_TEMPLATE: 'SMS_12',
  EVOWORK_SMS_SIGN_NAME: '测试',
};
const phone = '+8613900000001';
describe('阿里云短信服务边界', () => {
  it('默认关闭；测试进程禁止真实投递，拒绝复用通知模板', () => {
    expect(aliyunSms({})).toBeUndefined();
    expect(() => aliyunSms({ ...test, CI: 'true' })).toThrow(/禁止/);
    expect(() => aliyunSms({ ...test, EVOWORK_SMS_CODE_TEMPLATE: 'SMS_11' }, vi.fn())).toThrow();
  });
  it('单次调用、签名与模板隔离，不向外返回供应商原文', async () => {
    const transport = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ Code: 'OK', BizId: 'hello' }))
      .mockResolvedValueOnce(Response.json({ Code: 'Rejected', Message: phone }))
      .mockRejectedValueOnce(Error('timeout ' + phone));
    const sender = aliyunSms(test, transport)!;
    expect(await sender.send(phone, 'a')).toEqual({ state: 'accepted', bizId: 'hello' });
    expect(await sender.send(phone, 'b', '012345')).toEqual({ state: 'failed' });
    expect(await sender.send(phone, 'c')).toEqual({ state: 'unknown' });
    expect(transport).toHaveBeenCalledTimes(3);
    for (const [url, init] of transport.mock.calls) {
      expect(url).toBe('https://dysmsapi.aliyuncs.com/');
      expect(init?.redirect).toBe('error');
      expect(new Headers(init?.headers).get('authorization')).toMatch(
        /^ACS3-HMAC-SHA256 Credential=qa,.*Signature=[a-f0-9]{64}$/,
      );
      const fields = new URLSearchParams(String(init?.body));
      const code = fields.get('OutId') === 'b';
      expect(fields.get('TemplateCode')).toBe(code ? 'SMS_12' : 'SMS_11');
      expect(fields.get('TemplateParam')).toBe(code ? '{"code":"012345"}' : null);
    }
  });
  it.each([
    [1, 'accepted'],
    [2, 'failed'],
    [3, 'delivered'],
  ] as const)('回执 %i 按请求号核对，不采信其他流水', async (status, state) => {
    const sender = aliyunSms(test, async (_url, init) => {
      const form = new URLSearchParams(String(init?.body));
      expect(form.get('BizId')).toBe('biz');
      expect(form.get('SendDate')).toBe('20270102');
      return Response.json({
        Code: 'OK',
        SmsSendDetailDTOs: { SmsSendDetailDTO: [{ OutId: 'a', SendStatus: status }] },
      });
    })!;
    const d = new Date('2027-01-01T16:00:00Z');
    expect(await sender.query(phone, 'biz', d, 'b')).toBe('unknown');
    expect(await sender.query(phone, 'biz', d, 'a')).toBe(state);
  });
});

it('仅验证码模式不需要通知模板，遗留模板也不会开启通知', async () => {
  const transport = vi.fn<typeof fetch>(async () => Response.json({ Code: 'OK', BizId: 'qa' }));
  const env: NodeJS.ProcessEnv = { ...test };
  delete env.EVOWORK_SMS_INVITE_ENABLED;
  for (const params of [
    env,
    { ...env, EVOWORK_SMS_INVITE_ENABLED: '0', EVOWORK_SMS_INVITE_TEMPLATE: '' },
  ]) {
    const provider = aliyunSms(params, transport)!;
    expect(provider.invites).toBe(false);
    expect(await provider.send(phone, 'invite')).toEqual({ state: 'failed' });
    expect(await provider.send(phone, 'bad', '')).toEqual({ state: 'failed' });
    expect((await provider.send(phone, 'code', '000001')).state).toBe('accepted');
  }
  expect(transport).toHaveBeenCalledTimes(2);
  for (const [, init] of transport.mock.calls) {
    const form = new URLSearchParams(String(init?.body));
    expect(form.get('TemplateCode')).toBe(test.EVOWORK_SMS_CODE_TEMPLATE);
    expect(form.get('TemplateParam')).toBe('{"code":"000001"}');
  }
});
it('通知缺少验证码能力、独立模板或合法代码时拒绝启动', () => {
  for (const invalid of [
    { EVOWORK_SMS_ENABLED: '0' },
    { EVOWORK_SMS_INVITE_TEMPLATE: '' },
    { EVOWORK_SMS_INVITE_TEMPLATE: 'bad' },
    { EVOWORK_SMS_CODE_TEMPLATE: '' },
  ])
    expect(() => aliyunSms({ ...test, ...invalid }, vi.fn())).toThrow();
});
