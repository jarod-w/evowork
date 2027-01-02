import { useState, useEffect } from 'react';
import { request } from './api.js';

export type Invite = {
  id: string;
  channel: string;
  delivery: string | null;
  state: string;
  first: boolean;
};
const business: Record<string, string> = {
  pending: '待接受',
  revoked: '已撤销',
  expired: '已过期',
  activated: '已激活',
};
const delivery: Record<string, string> = {
  pending: '待发送',
  accepted: '已受理',
  delivered: '已送达',
  failed: '失败',
  unknown: '未知',
};
export function Invitation({
  item,
  smsInvites,
  busy = false,
  act,
}: {
  item: Invite;
  smsInvites: boolean;
  busy?: boolean;
  act: (path: string, action: 'resend' | 'revoke' | 'query') => void;
}) {
  const actions: ('resend' | 'revoke' | 'query')[] = [
    ...(item.channel === 'sms' && !smsInvites ? [] : (['resend'] as const)),
    'revoke',
    ...(item.channel === 'sms' && item.delivery === 'accepted' ? (['query'] as const) : []),
  ];
  return (
    <div className="c-stack">
      <span>
        {business[item.state]}
        {item.delivery ? ' · ' + delivery[item.delivery] : ''}
      </span>
      {!item.first && item.state === 'pending' && (
        <div className="c-row" style={{ justifyContent: 'center' }}>
          {actions.map((key) => (
            <button
              className={key === 'revoke' ? 'c-btn c-btn-danger-ghost c-btn-sm' : 'c-btn c-btn-sm'}
              key={key}
              type="button"
              disabled={busy}
              onClick={() => act('invitations/' + item.id + '/' + key, key)}
            >
              {key === 'resend' ? '重发' : key === 'revoke' ? '撤销' : '查询回执'}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
export function previewRows(input: string) {
  const seen = new Set<string>();
  return input
    .trim()
    .split(/\r?\n/)
    .filter((line) => line.trim())
    .map((line) => {
      const [memberName = '', raw = '', ...extra] = line.split(/[,，\t]/).map((s) => s.trim());
      const phone = raw.replace(/[\s-]/g, '').replace(/^\+86/, '');
      const issue =
        extra.length || !memberName || memberName.length > 60 || !/^1[3-9]\d{9}$/.test(phone)
          ? '格式有误'
          : seen.has(phone)
            ? '重复，跳过'
            : '';
      if (!issue) seen.add(phone);
      return { memberName, phone, issue };
    });
}
export function InvitationFields({
  available,
  channel,
  pick,
  batch,
  change,
  results,
  smsInvites,
  busy = false,
}: {
  available: number;
  channel: string;
  pick: (c: string) => void;
  batch: string;
  change: (s: string) => void;
  results: string[];
  smsInvites: boolean;
  busy?: boolean;
}) {
  const rows = previewRows(batch);
  return (
    <>
      <div className="c-field">
        <label htmlFor="dm-channel">邀请渠道</label>
        <select
          className="c-select"
          id="dm-channel"
          value={channel}
          disabled={busy}
          onChange={(e) => pick(e.target.value)}
        >
          {smsInvites && (
            <>
              <option value="sms">手机短信</option>
              <option value="batch">批量导入手机号</option>
            </>
          )}
          <option value="email">邮箱</option>
        </select>
      </div>
      {channel === 'batch' ? (
        <div className="c-stack" style={{ gridColumn: '1 / -1' }}>
          <div className="c-field">
            <label htmlFor="dm-batch-csv">导入 CSV</label>
            <input
              id="dm-batch-csv"
              type="file"
              accept=".csv,text/csv"
              disabled={busy}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (f) change(await f.text());
              }}
            />
          </div>
          <div className="c-field">
            <label htmlFor="dm-batch-text">姓名，手机号（每行一人）</label>
            <textarea
              id="dm-batch-text"
              required
              rows={5}
              className="c-textarea"
              disabled={busy}
              value={batch}
              onChange={(e) => change(e.target.value)}
            />
          </div>
          <div className="c-stack">
            <strong>
              去重后 {rows.filter((r) => !r.issue).length} 人 · 可用席位 {available}
            </strong>
            {rows.map((r, i) => (
              <div key={i}>
                第 {i + 1} 行 · {r.memberName} {r.phone.replace(/^(\d{3})\d{4}/, '$1****')} ·{' '}
                {r.issue || results[i] || '待邀请'}
              </div>
            ))}
          </div>
        </div>
      ) : (
        <>
          {channel === 'sms' && (
            <div className="c-field">
              <label htmlFor="dm-phone">手机号</label>
              <input
                id="dm-phone"
                className="c-input"
                name="phone"
                type="tel"
                placeholder="中国内地 +86"
                required
              />
            </div>
          )}
          <div className="c-field">
            <label htmlFor="dm-email">邮箱{channel === 'sms' ? '（选填，仅作联系）' : ''}</label>
            <input
              className="c-input"
              id="dm-email"
              type="email"
              name="email"
              required={channel === 'email'}
            />
          </div>
        </>
      )}
    </>
  );
}
export async function sendRows(
  input: string,
  key: string,
  fields: Record<string, unknown>,
  update: (results: string[]) => void,
) {
  const results: string[] = [];
  for (const [index, row] of previewRows(input).entries()) {
    if (row.issue) continue;
    try {
      await request('members', {
        ...fields,
        memberName: row.memberName,
        phone: row.phone,
        requestKey: key + '.' + index,
        channel: 'sms',
      });
      results[index] = '已创建邀请';
    } catch (e) {
      results[index] = e instanceof Error ? e.message : '请稍后重试';
    }
    update([...results]);
  }
}
export function Recheck({
  action,
  allowSms,
  onCredential,
}: {
  action: string;
  allowSms: boolean;
  onCredential?: (cred: { password?: string; proof?: string }) => void;
}) {
  const [sms, choose] = useState(false),
    [wait, setWait] = useState(0),
    [challenge, setChallenge] = useState(''),
    [proof, setProof] = useState('');
  const [password, setPassword] = useState('');
  const [code, update] = useState(''),
    [busy, setBusy] = useState(false),
    [error, warn] = useState('');
  const useSms = allowSms && sms;

  useEffect(() => {
    if (!allowSms) {
      choose(false);
      setProof('');
      setChallenge('');
      update('');
      warn('');
      onCredential?.(password ? { password } : {});
    }
  }, [allowSms]);

  useEffect(() => {
    setProof('');
    setChallenge('');
    update('');
    warn('');
    onCredential?.(useSms ? {} : password ? { password } : {});
  }, [action]);

  useEffect(() => {
    if (wait) {
      const timer = setTimeout(() => setWait(wait - 1), 1000);
      return () => clearTimeout(timer);
    }
  }, [wait]);
  const submit = async (verify: boolean) => {
    setBusy(true);
    warn('');
    try {
      if (verify) {
        const r = await request<{ proof: string }>('sms/verify', { challengeId: challenge, code });
        setProof(r.proof);
        onCredential?.({ proof: r.proof });
      } else {
        const r = await request<{ challengeId: string; retryAfter: number }>('sms/send', {
          action,
        });
        setChallenge(r.challengeId);
        setWait(r.retryAfter);
      }
      update('');
    } catch (e) {
      warn(e instanceof Error ? e.message : '暂时无法验证，请使用原密码');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="c-stack">
      <strong>授予或变更管理权限时需验证本人</strong>
      {!useSms ? (
        <div className="c-field">
          <label htmlFor="recheck-pwd">当前管理员密码</label>
          <input
            id="recheck-pwd"
            name="password"
            type="password"
            autoComplete="current-password"
            className="c-input"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value);
              onCredential?.(e.target.value ? { password: e.target.value } : {});
            }}
          />
        </div>
      ) : proof ? (
        <>
          <input type="hidden" name="proof" value={proof} />
          <span role="status">已验证，请在 5 分钟内提交</span>
        </>
      ) : (
        <>
          <button
            className="c-btn"
            type="button"
            disabled={!!wait || busy}
            onClick={() => void submit(false)}
          >
            {wait ? wait + ' 秒后重发' : '发送权限变更验证码'}
          </button>
          {challenge && (
            <>
              <div className="c-field">
                <label htmlFor="recheck-otp">短信验证码</label>
                <input
                  id="recheck-otp"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  className="c-input"
                  maxLength={6}
                  value={code}
                  onChange={(e) => update(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (!busy && code.length === 6) void submit(true);
                    }
                  }}
                />
              </div>
              <button
                type="button"
                disabled={busy || code.length !== 6}
                className="c-btn"
                onClick={() => void submit(true)}
              >
                验证本人
              </button>
            </>
          )}
          {error && (
            <div className="c-banner c-banner-danger" role="alert">
              {error}
            </div>
          )}
        </>
      )}
      {allowSms && (
        <button
          className="c-btn c-btn-sm"
          type="button"
          onClick={() => {
            const nextSms = !sms;
            choose(nextSms);
            setProof('');
            setChallenge('');
            update('');
            warn('');
            onCredential?.(nextSms ? {} : password ? { password } : {});
          }}
        >
          {useSms ? '改用管理员密码' : '改用短信验证'}
        </button>
      )}
    </div>
  );
}
