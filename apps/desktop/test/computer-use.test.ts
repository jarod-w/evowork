import { createConnection } from 'node:net';
import { once } from 'node:events';
import { encodeFrame, FrameDecoder } from '@evowork/computer-use';
import { mergeComputerUseRequirements } from '@evowork/policy';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createComputerUseHost,
  type NativeHelper,
  type ComputerUseContext,
} from '../src/main/computer-use-host.js';
import { patchComputerUseConfig } from '../src/main/computer-use-config.js';
const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});
function setup(
  verified = true,
  nestedRoot = '',
  contextCheck?: () => Promise<void>,
  app = 'com.apple.TextEdit',
  platform = 'darwin',
) {
  const temporary = mkdtempSync(join(tmpdir(), 'ew-cu-test-'));
  roots.push(temporary);
  const root = join(temporary, nestedRoot);
  let context: ComputerUseContext = {
    turnId: 'turn',
    model: 'model',
    credentialSource: 'local',
    interactive: true,
    root: true,
    imageSupported: false,
    enterpriseAllowed: true,
    persistentAllowed: true,
  };
  const window = {
    app,
    processId: 10,
    windowId: platform === 'win32' ? '123' : 'w',
    x: 0,
    y: 0,
    width: 100,
    height: 100,
    scale: 1,
  };
  let interrupt: ((code: 'USER_STOPPED' | 'SCREEN_LOCKED') => void) | undefined;
  const helper: NativeHelper = {
    securePipe: vi.fn(async () => {}),
    onInterrupt(callback) {
      interrupt = callback;
    },
    stop: vi.fn(),
    call: vi.fn(async (method: string) => {
      if (method === 'health')
        return {
          protocolVersion: 1,
          accessibility: true,
          ...(platform === 'win32'
            ? { platform: 'windows', integrity: 'medium', screenRecording: false }
            : {}),
        };
      if (method === 'list_apps')
        return [
          {
            app: window.app,
            name: app === 'com.apple.TextEdit' ? 'TextEdit' : app,
            identity: 'sig',
            kind: 'ordinary',
          },
          { app: 'com.apple.Terminal', name: 'Terminal', identity: 'sig2', kind: 'terminal' },
        ];
      if (method === 'get_app_state')
        return { window, elements: [1], text: 'PRIVATE_SCREEN', coordinateFallback: false };
      if (method === 'window_identity') return window;
      if (method === 'inspect_action')
        return {
          window,
          text: 'PRIVATE_SCREEN',
          target: { app: window.app, role: 'AXTextArea', label: '', editable: true },
        };
      return { ok: true };
    }),
  };
  const ask = vi.fn(async (approval) => ({
    decision: 'accept' as const,
    optionId: approval.params.message.includes('凭据来源')
      ? 'enable'
      : approval.params.message.includes('动作类别')
        ? 'confirm'
        : 'always',
  }));
  const audit = vi.fn();
  const host = createComputerUseHost({
    root,
    platform,
    releaseVerified: verified,
    helper,
    context: async () => {
      await contextCheck?.();
      return context;
    },
    ask,
    audit,
  });
  const call = (name: string, args: Record<string, unknown> = {}) =>
    host.call({ name, arguments: args, threadId: 'thread', sessionId: 'session' });
  return {
    host,
    call,
    helper,
    ask,
    audit,
    root,
    interrupt: (code: 'USER_STOPPED' | 'SCREEN_LOCKED') => interrupt?.(code),
    change: (patch: Partial<typeof context>) => {
      context = { ...context, ...patch };
    },
  };
}
describe.each([
  ['微信', 'com.tencent.xinWeChat', '发送'],
  ['企业微信', 'com.tencent.WeWorkMac', '发送'],
  ['印象笔记', 'com.yinxiang.Mac', '分享笔记'],
  ['WPS Office', 'com.kingsoft.wpsoffice.mac', '分享文档'],
  ['Thunderbird', 'org.mozilla.thunderbird', '发送邮件'],
])('%s 的应用准入与敏感动作', (_name, app, label) => {
  it.each([true, false])('始终允许后，发送或分享仍需独立确认；用户接受=%s', async (accepted) => {
    const s = setup(true, '', undefined, app);
    const original = s.helper.call;
    s.helper.call = vi.fn(async (method, params) =>
      method === 'inspect_action'
        ? {
            window: await original('window_identity'),
            text: 'PRIVATE_SCREEN',
            target: { app, role: 'AXButton', label, editable: false },
          }
        : original(method, params),
    );
    try {
      await s.host.setEnabled(true);
      const apps = await s.call('list_apps');
      expect(JSON.parse(apps.content[0]!.text!)).toContainEqual({ app, name: app });
      const read = await s.call('get_app_state', { app });
      expect(s.host.view().grants).toContainEqual({ appId: app, allowed: true });
      s.ask.mockImplementationOnce(async () => ({
        decision: 'accept',
        optionId: accepted ? 'confirm' : 'deny',
      }));
      const action = s.call('click', {
        app,
        state_id: JSON.parse(read.content[0]!.text!).state_id,
        element_index: 1,
      });
      if (accepted) await expect(action).resolves.toMatchObject({ content: expect.any(Array) });
      else {
        await expect(action).rejects.toThrow('APP_DENIED');
        await expect(s.call('get_app_state', { app })).rejects.toThrow('USER_STOPPED');
      }
      expect(s.ask.mock.calls.at(-1)?.[0].params.message).toContain('发送或提交内容');
      expect(s.ask.mock.calls.at(-1)?.[0].params.message).toContain(app);
      expect(
        vi.mocked(s.helper.call).mock.calls.filter(([method]) => method === 'click'),
      ).toHaveLength(accepted ? 1 : 0);
      expect(JSON.stringify(s.audit.mock.calls)).not.toContain('PRIVATE_SCREEN');
    } finally {
      await s.host.close();
    }
  });
});
describe('电脑操控宿主边界', () => {
  it('应用始终允许也不能代答发送；拒绝时原生写动作零调用', async () => {
    const s = setup();
    const original = s.helper.call;
    s.helper.call = vi.fn(async (method, params) =>
      method === 'inspect_action'
        ? {
            window: await original('window_identity'),
            text: 'PRIVATE_SCREEN',
            target: { app: 'com.apple.TextEdit', role: 'AXButton', label: '发送', editable: false },
          }
        : original(method, params),
    );
    try {
      await s.host.setEnabled(true);
      const read = await s.call('get_app_state', { app: 'com.apple.TextEdit' });
      s.ask.mockImplementationOnce(async () => ({ decision: 'decline' as never, optionId: '' }));
      await expect(
        s.call('click', {
          app: 'com.apple.TextEdit',
          state_id: JSON.parse(read.content[0]!.text!).state_id,
          element_index: 1,
        }),
      ).rejects.toThrow('APP_DENIED');
      expect(vi.mocked(s.helper.call).mock.calls.some(([method]) => method === 'click')).toBe(
        false,
      );
      expect(s.ask.mock.calls.at(-1)?.[0].params.message).toContain('发送或提交内容');
      expect(JSON.stringify(s.audit.mock.calls)).not.toContain('PRIVATE_SCREEN');
    } finally {
      await s.host.close();
    }
  });
  it('提交确认显示原生完整字段，不用截断的模型快照代替；正文不进审计', async () => {
    const s = setup(),
      original = s.helper.call;
    const full = 'x'.repeat(4096) + 'CONFIRMATION_TAIL';
    s.helper.call = vi.fn(async (method, params) =>
      method === 'inspect_action'
        ? {
            window: await original('window_identity'),
            text: 'PRIVATE_SCREEN',
            confirmationText: full,
            target: { app: 'com.apple.TextEdit', role: 'AXButton', label: '发送', editable: false },
          }
        : original(method, params),
    );
    try {
      await s.host.setEnabled(true);
      const read = await s.call('get_app_state', { app: 'com.apple.TextEdit' });
      await s.call('click', {
        app: 'com.apple.TextEdit',
        state_id: JSON.parse(read.content[0]!.text!).state_id,
        element_index: 1,
      });
      expect(s.ask.mock.calls.at(-1)?.[0].params.message).toContain(full);
      expect(JSON.stringify(s.audit.mock.calls)).not.toContain('CONFIRMATION_TAIL');
    } finally {
      await s.host.close();
    }
  });
  it('确认期间界面改变，不把许可移到新目标；必须重读', async () => {
    const s = setup();
    const original = s.helper.call;
    let text = 'PRIVATE_SCREEN';
    s.helper.call = vi.fn(async (method, params) =>
      method === 'inspect_action'
        ? {
            window: await original('window_identity'),
            text,
            target: { app: 'com.apple.TextEdit', role: 'AXButton', label: '发送', editable: false },
          }
        : original(method, params),
    );
    try {
      await s.host.setEnabled(true);
      const read = await s.call('get_app_state', { app: 'com.apple.TextEdit' });
      s.ask.mockImplementationOnce(async () => {
        text = 'CHANGED_SCREEN';
        return { decision: 'accept', optionId: 'confirm' };
      });
      await expect(
        s.call('click', {
          app: 'com.apple.TextEdit',
          state_id: JSON.parse(read.content[0]!.text!).state_id,
          element_index: 1,
        }),
      ).rejects.toThrow('STALE_STATE');
      expect(vi.mocked(s.helper.call).mock.calls.some(([method]) => method === 'click')).toBe(
        false,
      );
    } finally {
      await s.host.close();
    }
  });
  it('原生已确认目标元素稳定时，窗口无关角落文案微变不阻断常规编辑', async () => {
    const s = setup(true, '', undefined, 'com.example.EnterpriseERP');
    const original = s.helper.call;
    s.helper.call = vi.fn(async (method, params) =>
      method === 'inspect_action'
        ? {
            window: await original('window_identity'),
            text: 'PRIVATE_SCREEN 12:00:01',
            targetUnchanged: true,
            target: {
              app: 'com.example.EnterpriseERP',
              role: 'AXTextField',
              label: '单号',
              editable: true,
            },
          }
        : original(method, params),
    );
    try {
      await s.host.setEnabled(true);
      const read = await s.call('get_app_state', { app: 'com.example.EnterpriseERP' });
      const askCountBeforeWrite = s.ask.mock.calls.length;
      await expect(
        s.call('set_value', {
          app: 'com.example.EnterpriseERP',
          state_id: JSON.parse(read.content[0]!.text!).state_id,
          element_index: 1,
          value: 'SO-20261207-001',
        }),
      ).resolves.toMatchObject({ content: expect.any(Array) });
      // 免额外业务弹窗，直接完成常规单号填写
      expect(s.ask.mock.calls.length).toBe(askCountBeforeWrite);
    } finally {
      await s.host.close();
    }
  });
  it('默认关闭；未验证构建不能启用且不启动 Helper', async () => {
    const s = setup(false);
    expect((await s.host.setEnabled(true)).state).toBe('unverified');
    await expect(s.call('list_apps')).rejects.toThrow('POLICY_DENIED');
    expect(s.helper.call).not.toHaveBeenCalled();
    await s.host.close();
  });
  it('授权前不能读取，持久准入只存身份；正文不写审计', async () => {
    const s = setup();
    try {
      await s.host.setEnabled(true);
      const read = await s.call('get_app_state', { app: 'com.apple.TextEdit' });
      expect(s.ask).toHaveBeenCalledTimes(2);
      const state = JSON.parse(read.content[0]!.text!);
      expect(state.text).toBe('PRIVATE_SCREEN');
      expect(readFileSync(join(s.root, 'computer-use-grants.json'), 'utf8')).not.toContain(
        'PRIVATE_SCREEN',
      );
      expect(JSON.stringify(s.audit.mock.calls)).not.toContain('PRIVATE_SCREEN');
      await s.call('click', {
        app: 'com.apple.TextEdit',
        state_id: state.state_id,
        element_index: 1,
      });
      await expect(
        s.call('click', { app: 'com.apple.TextEdit', state_id: state.state_id, element_index: 1 }),
      ).rejects.toThrow('STALE_STATE');
      expect(JSON.stringify(s.host.view())).not.toContain(
        s.host.environment.EVOWORK_CUA_SESSION_TOKEN,
      );
    } finally {
      await s.host.close();
    }
  });
  it('自动化、子任务、禁止 App 与停用回合都在读取前拒绝', async () => {
    const s = setup();
    try {
      await s.host.setEnabled(true);
      s.change({ interactive: false });
      await expect(s.call('list_apps')).rejects.toThrow('POLICY_DENIED');
      s.change({ interactive: true, root: false });
      await expect(s.call('list_apps')).rejects.toThrow('POLICY_DENIED');
      s.change({ root: true });
      await expect(s.call('get_app_state', { app: 'com.apple.Terminal' })).rejects.toThrow(
        'POLICY_DENIED',
      );
      await s.call('get_app_state', { app: 'com.apple.TextEdit' });
      s.host.stop();
      await expect(s.call('get_app_state', { app: 'com.apple.TextEdit' })).rejects.toThrow(
        'USER_STOPPED',
      );
      s.host.revoke();
      expect(s.host.view().grants).toEqual([]);
    } finally {
      await s.host.close();
    }
  });
  it('认不出的应用 id 回 APP_NOT_FOUND（能改正），硬禁止的仍是 POLICY_DENIED（该停下）', async () => {
    const s = setup();
    try {
      await s.host.setEnabled(true);
      // 2026-10-05 MiMo flash：把 list_apps 的显示名当 id 传进来
      await expect(s.call('get_app_state', { app: 'TextEdit' })).rejects.toThrow('APP_NOT_FOUND');
      await expect(s.call('get_app_state', { app: 'com.apple.Terminal' })).rejects.toThrow(
        'POLICY_DENIED',
      );
      expect(
        vi.mocked(s.helper.call).mock.calls.some(([method]) => method === 'get_app_state'),
      ).toBe(false);
    } finally {
      await s.host.close();
    }
  });
  it('用户点「停止控制」进审计，之后被挡下的调用也进；回合正常结束不算用户停止', async () => {
    const s = setup();
    try {
      await s.host.setEnabled(true);
      await s.call('get_app_state', { app: 'com.apple.TextEdit' });
      s.host.stop('user');
      await expect(s.call('get_app_state', { app: 'com.apple.TextEdit' })).rejects.toThrow(
        'USER_STOPPED',
      );
      const records = s.audit.mock.calls.map(([record]) => record);
      expect(records).toContainEqual(
        expect.objectContaining({ toolName: 'stop_control', resultCode: 'USER_STOPPED' }),
      );
      expect(records.filter((record) => record.resultCode === 'USER_STOPPED')).toHaveLength(2);
      expect(JSON.stringify(records)).not.toContain('PRIVATE_SCREEN');
    } finally {
      await s.host.close();
    }
    const quiet = setup();
    try {
      await quiet.host.setEnabled(true);
      await quiet.call('get_app_state', { app: 'com.apple.TextEdit' });
      quiet.host.endTurn('thread');
      expect(quiet.audit.mock.calls.some(([record]) => record.toolName === 'stop_control')).toBe(
        false,
      );
    } finally {
      await quiet.host.close();
    }
  });
  it('等待同意期间回合切换，不能继续读取 App', async () => {
    const s = setup();
    s.ask.mockImplementationOnce(async () => {
      s.change({ turnId: 'new-turn' });
      return { decision: 'accept', optionId: 'enable' };
    });
    try {
      await s.host.setEnabled(true);
      await expect(s.call('get_app_state', { app: 'com.apple.TextEdit' })).rejects.toThrow(
        'USER_STOPPED',
      );
      expect(s.helper.call).not.toHaveBeenCalledWith('list_apps');
    } finally {
      await s.host.close();
    }
  });
  it('连续十次动作后画面未变化，停止后续读取和操作', async () => {
    const s = setup();
    try {
      await s.host.setEnabled(true);
      for (let i = 0; i < 10; i++) {
        const read = await s.call('get_app_state', { app: 'com.apple.TextEdit' });
        const state = JSON.parse(read.content[0]!.text!);
        await s.call('click', {
          app: 'com.apple.TextEdit',
          state_id: state.state_id,
          element_index: 1,
        });
      }
      await expect(s.call('get_app_state', { app: 'com.apple.TextEdit' })).rejects.toThrow(
        'USER_STOPPED',
      );
      expect(
        vi.mocked(s.helper.call).mock.calls.filter(([method]) => method === 'click'),
      ).toHaveLength(10);
    } finally {
      await s.host.close();
    }
  });
  it('非完全访问模式（requireWriteApproval=true）下本地编辑确认一次，导航免确认，敏感动作仍只确认一次', async () => {
    const s = setup();
    s.change({ requireWriteApproval: true });
    try {
      await s.host.setEnabled(true);
      const read1 = await s.call('get_app_state', { app: 'com.apple.TextEdit' });
      const asksAfterGrant = s.ask.mock.calls.length;
      // 导航类动作（scroll）即使在请求批准档也免确认
      await s.call('scroll', {
        app: 'com.apple.TextEdit',
        state_id: JSON.parse(read1.content[0]!.text!).state_id,
        element_index: 1,
        direction: 'down',
        pages: 1,
      });
      expect(s.ask.mock.calls.length).toBe(asksAfterGrant);
      // 本地编辑（set_value）由宿主统一确认一次
      const read2 = await s.call('get_app_state', { app: 'com.apple.TextEdit' });
      await s.call('set_value', {
        app: 'com.apple.TextEdit',
        state_id: JSON.parse(read2.content[0]!.text!).state_id,
        element_index: 1,
        value: '周报正文',
      });
      expect(s.ask.mock.calls.length).toBe(asksAfterGrant + 1);
      expect(s.ask.mock.calls.at(-1)?.[0].params.message).toContain('本地文本或表单编辑');
      expect(s.ask.mock.calls.at(-1)?.[0].params.message).toContain('周报正文');
      // 敏感动作（Enter 提交）同样仅由宿主确认一次，不会双重弹窗
      const read3 = await s.call('get_app_state', { app: 'com.apple.TextEdit' });
      await s.call('press_key', {
        app: 'com.apple.TextEdit',
        state_id: JSON.parse(read3.content[0]!.text!).state_id,
        key: 'Enter',
      });
      expect(s.ask.mock.calls.length).toBe(asksAfterGrant + 2);
      expect(s.ask.mock.calls.at(-1)?.[0].params.message).toContain('可能提交内容');
    } finally {
      await s.host.close();
    }
  });
  it('配置只写变量名、保留其它 MCP，重复写幂等，且由宿主统一审批避免双重弹窗', () => {
    const config = patchComputerUseConfig(
      '[mcp_servers.browser]\nenabled = true\n',
      '/App/EvoWork',
      '/App/server.mjs',
      false,
    );
    expect(config).toContain('EVOWORK_CUA_SESSION_TOKEN');
    expect(config).toContain('[mcp_servers.browser]');
    expect(config).toContain('default_tools_approval_mode = "approve"');
    expect(config).toContain('enabled = false');
    expect(patchComputerUseConfig(config, '/App/EvoWork', '/App/server.mjs', false)).toBe(config);
  });
  it('私有 socket 或命名管道拒绝伪造令牌和跨连接重放，关闭后无法再连接', async () => {
    const s = setup();
    await s.host.setEnabled(true);
    const socket = s.host.environment.EVOWORK_CUA_SOCKET;
    const token = s.host.environment.EVOWORK_CUA_SESSION_TOKEN;
    const exchange = async (candidate: string, sequence: number) => {
      const client = createConnection(socket);
      try {
        await once(client, 'connect');
        client.write(
          encodeFrame({
            token: candidate,
            sequence,
            payload: { name: 'list_apps', arguments: {}, threadId: 'thread', sessionId: 'session' },
          }),
        );
        const decoder = new FrameDecoder();
        for await (const chunk of client) {
          const [reply] = decoder.push(chunk);
          if (reply) return reply;
        }
        throw new Error('Missing response');
      } finally {
        client.destroy();
      }
    };
    try {
      await expect(exchange('x'.repeat(token.length), 1)).resolves.toEqual({ ok: false });
      expect(s.ask).not.toHaveBeenCalled();
      await expect(exchange(token, 1)).resolves.toMatchObject({
        ok: true,
        result: { content: expect.any(Array) },
      });
      await expect(exchange(token, 1)).resolves.toEqual({ ok: false });
      expect(
        vi.mocked(s.helper.call).mock.calls.filter(([method]) => method === 'list_apps'),
      ).toHaveLength(1);
    } finally {
      await s.host.close();
    }
    await expect(exchange(token, 2)).rejects.toMatchObject({
      code: expect.stringMatching(/ENOENT|ECONNREFUSED/),
    });
    if (process.platform !== 'win32') expect(existsSync(socket)).toBe(false);
  });
  it('用户数据路径过长时仍能启动短路径私有 socket', async () => {
    const s = setup(true, 'long-user-profile-'.repeat(5));
    try {
      expect(s.host.environment.EVOWORK_CUA_SOCKET).toMatch(
        process.platform === 'win32' ? /^\\\\\.\\pipe\\ew-cua-/ : /^\/tmp\/ew-cua-/,
      );
      expect((await s.host.setEnabled(true)).state).toBe('ready');
      if (process.platform !== 'win32')
        expect(existsSync(s.host.environment.EVOWORK_CUA_SOCKET)).toBe(true);
    } finally {
      await s.host.close();
    }
    if (process.platform !== 'win32')
      expect(existsSync(s.host.environment.EVOWORK_CUA_SOCKET)).toBe(false);
  });
});

describe('P2 权限恢复与企业准入', () => {
  it('AX-only 能启用；撤销辅助功能立即停止并注销工具，重新授权后可检查和启用', async () => {
    const s = setup();
    let accessibility = true;
    const original = s.helper.call;
    s.helper.call = vi.fn(async (method, params) =>
      method === 'health'
        ? { protocolVersion: 1, accessibility, screenRecording: false }
        : original(method, params),
    );
    try {
      expect((await s.host.setEnabled(true)).enabled).toBe(true);
      expect(s.host.view().permissions?.screenRecording).toBe(false);
      await s.call('get_app_state', { app: 'com.apple.TextEdit' });
      accessibility = false;
      await expect(s.call('get_app_state', { app: 'com.apple.TextEdit' })).rejects.toThrow(
        'PERMISSION_REQUIRED',
      );
      expect(s.host.view().enabled).toBe(false);
      expect(s.host.view().state).toBe('permission-required');
      expect(s.host.view().activeApp).toBeUndefined();
      accessibility = true;
      expect((await s.host.refresh()).state).toBe('disabled');
      expect((await s.host.setEnabled(true)).state).toBe('ready');
    } finally {
      await s.host.close();
    }
  });
  it('策略应用 deny 覆盖始终允许，不弹准入卡且原生读取零调用', async () => {
    const s = setup();
    try {
      await s.host.setEnabled(true);
      await s.call('get_app_state', { app: 'com.apple.TextEdit' });
      s.helper.call = vi.fn(s.helper.call);
      s.ask.mockClear();
      s.change({
        requirements: {
          enabled: true,
          persistentAllowed: false,
          appAccess: { 'com.apple.textedit': 'deny' },
        },
        persistentAllowed: false,
      });
      await expect(s.call('get_app_state', { app: 'com.apple.TextEdit' })).rejects.toThrow(
        'APP_DENIED',
      );
      expect(s.ask).not.toHaveBeenCalled();
      expect(
        vi.mocked(s.helper.call).mock.calls.some(([method]) => method === 'get_app_state'),
      ).toBe(false);
    } finally {
      await s.host.close();
    }
  });
  it('失败的写动作也计入尝试次数，状态条不把失败说成成功', async () => {
    const s = setup();
    try {
      await s.host.setEnabled(true);
      const read = await s.call('get_app_state', { app: 'com.apple.TextEdit' });
      const original = s.helper.call;
      s.helper.call = vi.fn(async (method, params) => {
        if (method === 'set_value') throw new Error('failure');
        return original(method, params);
      });
      await expect(
        s.call('set_value', {
          app: 'com.apple.TextEdit',
          state_id: JSON.parse(read.content[0]!.text!).state_id,
          element_index: 1,
          value: 'x',
        }),
      ).rejects.toThrow('failure');
      expect(s.host.view().actionCount).toBe(1);
    } finally {
      await s.host.close();
    }
  });
  it.each(['win32', 'linux'])(
    '平台 %s 不注册或调用原生能力，原因指明驱动缺失',
    async (platform) => {
      const s = setup();
      const host = createComputerUseHost({
        root: s.root,
        platform,
        releaseVerified: platform !== 'win32',
        helper: s.helper,
        context: () => undefined,
        ask: s.ask,
      });
      expect((await host.setEnabled(true)).state).toBe('unsupported');
      expect(host.view().message).toContain('驱动尚未提供');
      expect(s.helper.call).not.toHaveBeenCalled();
      await host.close();
      await s.host.close();
    },
  );
});

describe('控制停止状态', () => {
  it('打开设置重新检查健康状态，不覆盖用户已经停止的说明', async () => {
    const s = setup();
    try {
      await s.host.setEnabled(true);
      await s.call('get_app_state', { app: 'com.apple.TextEdit' });
      s.host.stop('user');
      expect((await s.host.refresh()).message).toBe('控制已停止；需要重新发起回合才能继续。');
    } finally {
      await s.host.close();
    }
  });
});

describe('异步策略读取不扩大控制生命周期', () => {
  it('等待可信上下文时点停止，返回后不得继续告知或读取', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const s = setup(true, '', () => gate);
    try {
      await s.host.setEnabled(true);
      s.helper.call = vi.fn(s.helper.call);
      const result = s.call('list_apps');
      s.host.stop('user');
      release();
      await expect(result).rejects.toThrow('USER_STOPPED');
      await expect(s.call('list_apps')).rejects.toThrow('USER_STOPPED');
      expect(s.ask).not.toHaveBeenCalled();
      expect(s.helper.call).not.toHaveBeenCalled();
    } finally {
      release();
      await s.host.close();
    }
  });
  it('动作执行期间打开设置不与 Helper 争用，不能误报组件损坏或停止动作', async () => {
    const s = setup();
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const started = new Promise<void>((r) => {
      entered = r;
    });
    try {
      await s.host.setEnabled(true);
      const read = await s.call('get_app_state', { app: 'com.apple.TextEdit' });
      const original = s.helper.call;
      s.helper.call = vi.fn(async (method, params) => {
        if (method === 'set_value') {
          entered();
          await gate;
        }
        return original(method, params);
      });
      const write = s.call('set_value', {
        app: 'com.apple.TextEdit',
        state_id: JSON.parse(read.content[0]!.text!).state_id,
        element_index: 1,
        value: 'x',
      });
      await started;
      const before = vi.mocked(s.helper.call).mock.calls.length;
      expect((await s.host.refresh()).state).toBe('active');
      expect(vi.mocked(s.helper.call).mock.calls.length).toBe(before);
      release();
      await write;
      expect(s.host.view().enabled).toBe(true);
    } finally {
      release();
      await s.host.close();
    }
  });
});

describe('权限重新检查的并发', () => {
  it('多个状态读取共用一次健康检查，避免把组件忙误判为损坏', async () => {
    const s = setup();
    let release!: () => void, entered!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const started = new Promise<void>((r) => {
      entered = r;
    });
    let probing = false;
    s.helper.call = vi.fn(async (method) => {
      if (method !== 'health') throw new Error('unexpected');
      if (probing) throw new Error('BUSY');
      probing = true;
      entered();
      await gate;
      return { protocolVersion: 1, accessibility: true, screenRecording: false };
    });
    try {
      const first = s.host.refresh();
      await started;
      const second = s.host.refresh();
      release();
      const views = await Promise.all([first, second]);
      expect(s.helper.call).toHaveBeenCalledTimes(1);
      expect(views.every((view) => view.component === 'connected')).toBe(true);
    } finally {
      release();
      await s.host.close();
    }
  });
});

describe('第二阶段：AX 增量 Diff、多窗口/后台模式、启动应用与 PiP 状态', () => {
  it('同一窗口连续读取返回增量 diff/UNCHANGED，切窗口或 disable_diff 返回全量，并推送脱敏 PiP 预览', async () => {
    const s = setup();
    s.change({ imageSupported: true });
    let screenText =
      '[1] depth=0 AXWindow 主窗口 value=\n[2] depth=1 AXToolbar 工具栏 value=\n[3] depth=1 AXStaticText 状态 value=待处理\n[4] depth=1 AXButton 刷新 value=';
    let windowId = 'w1';
    const original = s.helper.call;
    s.helper.call = vi.fn(async (method, params) => {
      if (method === 'get_app_state')
        return {
          window: {
            app: 'com.apple.TextEdit',
            processId: 10,
            windowId: String(params?.window_id ?? windowId),
            x: 0,
            y: 0,
            width: 800,
            height: 600,
            scale: 2,
          },
          elements: [1, 2, 3, 4],
          text: screenText,
          coordinateFallback: Boolean(params?.include_screenshot),
          ...(params?.include_screenshot ? { screenshot: 'iVBORw0KGgo=' } : {}),
        };
      if (method === 'list_windows')
        return [
          { windowId: 'w1', title: '窗口一', focused: true },
          { windowId: 'w2', title: '窗口二', focused: false },
        ];
      return original(method, params);
    });
    try {
      await s.host.setEnabled(true);
      const listed = await s.call('list_windows', { app: 'com.apple.TextEdit' });
      expect(JSON.parse(listed.content[0]!.text!).windows).toHaveLength(2);

      const first = JSON.parse(
        (
          await s.call('get_app_state', {
            app: 'com.apple.TextEdit',
            window_id: 'w1',
            background: true,
            include_screenshot: true,
          })
        ).content[0]!.text!,
      );
      expect(first.full).toBe(true);
      expect(first.reason).toBe('NO_BASELINE');
      expect(first.background).toBe(true);
      expect(s.host.view().backgroundMode).toBe(true);
      expect(s.host.view().activeWindowId).toBe('w1');
      expect(s.host.view().previewDataUrl).toBe('data:image/png;base64,iVBORw0KGgo=');
      expect(s.host.view().recentSteps?.at(-1)?.summary).toContain('后台读取');

      const second = JSON.parse(
        (await s.call('get_app_state', { app: 'com.apple.TextEdit', window_id: 'w1' })).content[0]!
          .text!,
      );
      expect(second.full).toBe(false);
      expect(second.reason).toBe('UNCHANGED');
      expect(second.base_state_id).toBe(first.state_id);

      screenText = screenText.replace('value=待处理', 'value=已入库');
      const third = JSON.parse(
        (await s.call('get_app_state', { app: 'com.apple.TextEdit', window_id: 'w1' })).content[0]!
          .text!,
      );
      expect(third.full).toBe(false);
      expect(third.reason).toBe('DIFF');
      expect(third.text).toContain('+ [3] depth=1 AXStaticText 状态 value=已入库');

      windowId = 'w2';
      const switched = JSON.parse(
        (await s.call('get_app_state', { app: 'com.apple.TextEdit', window_id: 'w2' })).content[0]!
          .text!,
      );
      expect(switched.full).toBe(true);
      expect(switched.reason).toBe('WINDOW_CHANGED');
      expect(s.host.view().previewDataUrl).toBeUndefined();

      s.host.stop('user');
      expect(s.host.view().previewDataUrl).toBeUndefined();
      expect(s.host.view().recentSteps).toBeUndefined();
    } finally {
      await s.host.close();
    }
  });

  it('launch_app 允许受控启动已安装常规应用，但启动前硬拦截终端；requestPermission 主动触发 TCC 登记', async () => {
    const s = setup();
    const original = s.helper.call;
    s.helper.call = vi.fn(async (method, params) => {
      if (method === 'inspect_installed_app') {
        if (params?.app === 'com.example.EnterpriseERP')
          return {
            app: 'com.example.EnterpriseERP',
            name: '企业 ERP',
            identity: 'erp-sig',
            kind: 'ordinary',
          };
        if (params?.app === 'com.apple.Terminal')
          return {
            app: 'com.apple.Terminal',
            name: 'Terminal',
            identity: 'term-sig',
            kind: 'terminal',
          };
      }
      if (method === 'launch_app')
        return {
          app: params?.app,
          name: '企业 ERP',
          identity: 'erp-sig',
          alreadyRunning: false,
        };
      if (method === 'request_permissions') return { accessibility: true, screenRecording: false };
      return original(method, params);
    });
    try {
      await s.host.setEnabled(true);
      await expect(s.call('launch_app', { app: 'com.apple.Terminal' })).rejects.toThrow(
        'POLICY_DENIED',
      );
      expect(vi.mocked(s.helper.call).mock.calls.some(([method]) => method === 'launch_app')).toBe(
        false,
      );

      const launched = await s.call('launch_app', {
        app: 'com.example.EnterpriseERP',
        background: true,
      });
      expect(JSON.parse(launched.content[0]!.text!)).toMatchObject({
        ok: true,
        app: 'com.example.EnterpriseERP',
        already_running: false,
      });

      await s.host.requestPermission('accessibility');
      expect(s.helper.call).toHaveBeenCalledWith('request_permissions', {
        permission: 'accessibility',
      });
    } finally {
      await s.host.close();
    }
  });
});

describe('Windows 宿主（注入驱动）', () => {
  const app = 'Microsoft.WindowsNotepad_8wekyb3d8bbwe!App';
  it('原生管道权限接口缺失时拒绝启用', async () => {
    const s = setup(true, '', undefined, app, 'win32');
    try {
      delete s.helper.securePipe;
      expect(await s.host.setEnabled(true)).toMatchObject({
        enabled: false,
        state: 'component-error',
      });
      await expect(s.call('list_apps')).rejects.toThrow('POLICY_DENIED');
    } finally {
      await s.host.close();
    }
  });
  it('管道权限设置过程中关闭，完成后仍为关闭', async () => {
    const s = setup(true, '', undefined, app, 'win32');
    let entered!: () => void, resume!: () => void;
    const started = new Promise<void>((resolve) => {
      entered = resolve;
    });
    const waiting = new Promise<void>((resolve) => {
      resume = resolve;
    });
    try {
      s.helper.securePipe = async () => {
        entered();
        await waiting;
      };
      const enabling = s.host.setEnabled(true);
      await started;
      await s.host.setEnabled(false);
      resume();
      expect(await enabling).toMatchObject({ enabled: false, state: 'disabled' });
      await expect(s.call('list_apps')).rejects.toThrow('POLICY_DENIED');
    } finally {
      resume();
      await s.host.close();
    }
  });
  it.each([{ app }, { app: 'other', identity: 'sig' }, { app, identity: 'other' }])(
    '启动回执缺失或不匹配时拒绝 %o',
    async (response) => {
      const s = setup(true, '', undefined, app, 'win32');
      const original = s.helper.call;
      s.helper.call = vi.fn(async (method, params) =>
        method === 'launch_app' ? response : original(method, params),
      );
      try {
        await s.host.setEnabled(true);
        await expect(s.call('launch_app', { app })).rejects.toThrow('POLICY_DENIED');
      } finally {
        await s.host.close();
      }
    },
  );
  it('显式请求窗口时拒绝返回另一个窗口的内容', async () => {
    const s = setup(true, '', undefined, app, 'win32');
    try {
      await s.host.setEnabled(true);
      await expect(s.call('get_app_state', { app, window_id: '999' })).rejects.toThrow(
        'STALE_STATE',
      );
      expect(JSON.stringify(s.host.view())).not.toContain('PRIVATE_SCREEN');
    } finally {
      await s.host.close();
    }
  });
  it.each([false, true])('目标变更即使正文相同也拒绝执行，审批后=%s', async (after) => {
    const s = setup(true, '', undefined, app, 'win32');
    const original = s.helper.call;
    s.helper.call = vi.fn(async (method, params) => {
      const result = await original(method, params);
      if (method === 'inspect_action' && Boolean(params?.restore_focus) === after)
        return { ...(result as object), targetUnchanged: false };
      return result;
    });
    try {
      await s.host.setEnabled(true);
      const read = await s.call('get_app_state', { app });
      const args = { app, state_id: JSON.parse(read.content[0]!.text!).state_id, key: 'Enter' };
      await expect(s.call('press_key', args)).rejects.toThrow('STALE_STATE');
      expect(vi.mocked(s.helper.call).mock.calls.some(([m]) => m === 'press_key')).toBe(false);
    } finally {
      await s.host.close();
    }
  });
  it('未签名程序只能按本次任务授权，伪造的始终允许无效', async () => {
    const id = 'unsigned:' + 'a'.repeat(64) + '/notes.exe';
    const s = setup(true, '', undefined, id, 'win32');
    try {
      await s.host.setEnabled(true);
      await expect(s.call('get_app_state', { app: id })).rejects.toThrow('APP_DENIED');
      expect(s.ask.mock.calls.at(-1)?.[0].params.requestedSchema.properties.scope.enum).toEqual([
        'task',
        'deny',
      ]);
      s.ask.mockResolvedValueOnce({ decision: 'accept', optionId: 'task' });
      await s.call('get_app_state', { app: id });
      await s.call('get_app_state', { app: id });
      expect(s.ask).toHaveBeenCalledTimes(3);
      expect(s.host.view().grants).toEqual([]);
    } finally {
      await s.host.close();
    }
  });
  it('确认前后传递同一个动作名、状态和参数，只有复查允许恢复焦点', async () => {
    const s = setup(true, '', undefined, app, 'win32');
    try {
      await s.host.setEnabled(true);
      const read = await s.call('get_app_state', { app });
      const args = { app, state_id: JSON.parse(read.content[0]!.text!).state_id, key: 'Enter' };
      await s.call('press_key', args);
      const action = { ...args, action_method: 'press_key', identity: 'sig' };
      expect(vi.mocked(s.helper.call).mock.calls.slice(-4)).toEqual([
        ['inspect_action', action],
        ['pause_for_approval', action],
        ['inspect_action', { ...action, restore_focus: true }],
        ['press_key', action],
      ]);
    } finally {
      await s.host.close();
    }
  });
  it.each(['SCREEN_LOCKED', 'USER_STOPPED'] as const)(
    '空闲时原生中断 %s 也终止当前回合',
    async (code) => {
      const s = setup(true, '', undefined, app, 'win32');
      try {
        await s.host.setEnabled(true);
        await s.call('get_app_state', { app });
        s.interrupt(code);
        await expect(s.call('list_apps')).rejects.toThrow('USER_STOPPED');
        expect(s.helper.stop).toHaveBeenCalled();
      } finally {
        await s.host.close();
      }
    },
  );
  it('原生层过滤硬禁止应用后显式请求依旧返回策略拒绝', async () => {
    const s = setup(true, '', undefined, app, 'win32');
    try {
      await s.host.setEnabled(true);
      await expect(
        s.call('get_app_state', { app: 'exe:microsoft windows/windows/cmd.exe' }),
      ).rejects.toThrow('POLICY_DENIED');
      expect(vi.mocked(s.helper.call).mock.calls.every(([method]) => method === 'health')).toBe(
        true,
      );
    } finally {
      await s.host.close();
    }
  });
  it('管道访问控制设置失败时禁止启用且不复用失败的监听器', async () => {
    const s = setup(true, '', undefined, app, 'win32');
    try {
      const secure = vi.fn().mockRejectedValueOnce(new Error('DACL')).mockResolvedValue(undefined);
      s.helper.securePipe = secure;
      expect(await s.host.setEnabled(true)).toMatchObject({
        enabled: false,
        state: 'component-error',
      });
      await expect(s.call('list_apps')).rejects.toThrow('POLICY_DENIED');
      expect(await s.host.setEnabled(true)).toMatchObject({ enabled: true, state: 'ready' });
      expect(secure).toHaveBeenCalledTimes(2);
    } finally {
      await s.host.close();
    }
  });
  it('目标窗口无法截图时返回元素和说明，不开放坐标动作', async () => {
    const s = setup(true, '', undefined, app, 'win32');
    const original = s.helper.call;
    s.helper.call = vi.fn(async (method, params) => {
      const result = await original(method, params);
      if (method === 'health') return { ...(result as object), screenRecording: true };
      if (method === 'get_app_state')
        return {
          ...(result as object),
          coordinateFallback: true,
          screenshotUnavailable: true,
          requiresScreenshot: false,
        };
      return result;
    });
    try {
      s.change({ imageSupported: true });
      await s.host.setEnabled(true);
      const read = await s.call('get_app_state', { app, include_screenshot: true });
      const state = JSON.parse(read.content[0]!.text!);
      expect(state).toMatchObject({
        requires_screenshot: false,
        screenshot_error: '此窗口内容无法截图',
      });
      expect(read.content).toHaveLength(1);
      await expect(s.call('click', { app, state_id: state.state_id, x: 2, y: 3 })).rejects.toThrow(
        'POLICY_DENIED',
      );
      expect(vi.mocked(s.helper.call).mock.calls.some(([method]) => method === 'click')).toBe(
        false,
      );
    } finally {
      await s.host.close();
    }
  });
  it.each(['high', 'unknown', undefined])(
    '拒绝完整性级别 %s，且不触发系统授权',
    async (integrity) => {
      const s = setup(true, '', undefined, app, 'win32');
      try {
        s.helper.call = vi.fn(async () => ({
          protocolVersion: 1,
          platform: 'windows',
          integrity,
          accessibility: true,
          screenRecording: true,
        }));
        const view = await s.host.setEnabled(true);
        expect(view).toMatchObject({ state: 'component-error', enabled: false });
        if (integrity === 'high') expect(view.message).toContain('普通身份');
        await s.host.requestPermission('accessibility');
        await expect(s.call('list_apps')).rejects.toThrow('POLICY_DENIED');
        expect(s.helper.call).toHaveBeenCalledTimes(1);
      } finally {
        await s.host.close();
      }
    },
  );
  it('无截图时仍能读取元素，策略变更立即覆盖持久准入', async () => {
    const s = setup(true, '', undefined, app, 'win32');
    try {
      expect(await s.host.setEnabled(true)).toMatchObject({ state: 'ready', platform: 'windows' });
      expect((await s.call('get_app_state', { app })).content[0]?.text).toContain('PRIVATE_SCREEN');
      expect(s.ask.mock.calls[0]?.[0].params.message).toContain('黄色边框');
      s.change({ imageSupported: true });
      await expect(s.call('get_app_state', { app, include_screenshot: true })).rejects.toThrow(
        'PERMISSION_REQUIRED',
      );
      s.change({
        requirements: mergeComputerUseRequirements({
          computerUse: { windows: { aumids: { [app]: 'deny' } } },
        }),
      });
      await expect(s.call('get_app_state', { app })).rejects.toThrow('APP_DENIED');
      expect(
        vi.mocked(s.helper.call).mock.calls.filter(([method]) => method === 'get_app_state'),
      ).toHaveLength(1);
    } finally {
      await s.host.close();
    }
  });
  it.each([
    'com.apple.TextEdit',
    'exe:acme/terminal/pwsh.exe',
    'exe:acme/browser/msedge.exe',
    'exe:acme/tools/power shell.exe',
    'exe:acme/Cmd.exe/notes.exe',
    'Acme.Tools_abc123!PowerShell',
  ])('错误分类或非 Windows 身份不能读取 %s', async (id) => {
    const s = setup(true, '', undefined, id, 'win32');
    try {
      await s.host.setEnabled(true);
      expect((await s.call('list_apps')).content[0]?.text).toBe('[]');
      await expect(s.call('get_app_state', { app: id })).rejects.toThrow('POLICY_DENIED');
      expect(s.ask).toHaveBeenCalledTimes(1);
    } finally {
      await s.host.close();
    }
  });
});
