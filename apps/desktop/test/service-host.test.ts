/**
 * 本机服务宿主（09 §1）的接线。
 *
 * 这一层的测试回答的问题是"**启动顺序与故障路径对不对**"，而不是"某个函数返回什么"：
 * 先开库再起内核、库开不了就中止启动、崩溃后有恢复、UI 事件真的推给渲染进程、
 * 审批真的走到 UI 再回内核。这些只能在宿主这一层测 —— 拆开看每个模块都是对的。
 */
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EventEmitter } from 'node:events';
import { gunzipSync } from 'node:zlib';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'smol-toml';
import { readMeta, writeMeta } from '@evowork/store';

import {
  createServiceHost,
  IPC,
  resolvePaths,
  type ServiceHost,
} from '../src/main/service-host.js';

/**
 * 一个假的 app-server 子进程。
 *
 * 它比 kernel-adapter 里的 FakeAppServer 更薄：这里只需要"能握手、能收发行、能退出"，
 * 协议行为的细节已经在适配层测过了。重复测一遍只会让两处都难改。
 */
class FakeChild extends EventEmitter {
  readonly stdin = { write: (line: string) => this.#handle(line) };
  readonly stdout = new EventEmitter() as EventEmitter & {
    setEncoding: (enc: string) => void;
  };
  readonly stderr = { resume: () => undefined };
  readonly received: string[] = [];
  threads: unknown[] = [];

  constructor() {
    super();
    (this.stdout as { setEncoding: (enc: string) => void }).setEncoding = () => undefined;
  }

  #handle(line: string): void {
    this.received.push(line);
    const message = JSON.parse(line) as { id?: number; method: string };
    if (message.id === undefined) return; // 通知
    const results: Record<string, unknown> = {
      initialize: { userAgent: 'fake' },
      'permissionProfile/list': { data: [{ id: ':workspace', allowed: true }] },
      'experimentalFeature/list': { data: [] },
      'project/list': { data: [] },
      'thread/list': { data: this.threads, nextCursor: null },
    };
    const result = results[message.method] ?? {};
    this.reply({ jsonrpc: '2.0', id: message.id, result });
  }

  reply(message: unknown): void {
    this.stdout.emit('data', `${JSON.stringify(message)}\n`);
  }

  /** 主动发一个服务端请求（审批） */
  requestClient(id: number, method: string, params: unknown): void {
    this.reply({ jsonrpc: '2.0', id, method, params });
  }

  kill(): void {
    this.emit('exit', 0, null);
  }
}

let dir: string;
let host: ServiceHost | undefined;
let child: FakeChild;
let emitted: { channel: string; payload: unknown }[];

type HostOptions = Parameters<typeof createServiceHost>[0];

/** spawn 的调用记录：只关心可执行文件 */
function spawnSpy(value: () => unknown) {
  return vi.fn((..._args: unknown[]) => value()) as unknown as ReturnType<typeof vi.fn> & {
    mock: { calls: [string, readonly string[], Record<string, unknown>][] };
  };
}

/**
 * `exactOptionalPropertyTypes` 下 `Partial<T>` 的可选属性会带上 undefined，
 * 而目标类型不接受显式 undefined。测试的覆盖参数因此用"确定有值"的形状。
 */
type HostOverride = { [K in keyof HostOptions]?: NonNullable<HostOptions[K]> };

function makeHost(over: HostOverride = {}): ServiceHost {
  const paths = resolvePaths(dir);
  mkdirSync(join(dir, 'modes'), { recursive: true });
  writeFileSync(join(dir, 'modes', 'craft.md'), '你可以动手。', 'utf8');

  child = new FakeChild();
  return createServiceHost({
    paths,
    appServerPath: '/fake/codex-app-server',
    appVersion: '0.0.0-test',
    emitToRenderer: (channel, payload) => emitted.push({ channel, payload }),
    spawnFn: (() => child) as unknown as HostOptions['spawnFn'],
    // 随包 config/：身份底稿从这里读。不传的话 start() 会发一条 identity notice
    configDir: resolve(dirname(fileURLToPath(import.meta.url)), '../../../config'),
    ...over,
  } as HostOptions);
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'evowork-host-'));
  emitted = [];
});

afterEach(async () => {
  await host?.stop().catch(() => undefined);
  host = undefined;
  vi.unstubAllEnvs();
  rmSync(dir, { recursive: true, force: true });
});

it('旧版重启吞掉开始标记后仍能升级，保留旧设置和宿主服务', async () => {
  const paths = resolvePaths(dir);
  mkdirSync(paths.kernelHome, { recursive: true });
  const path = join(paths.kernelHome, 'config.toml');
  writeFileSync(
    join(paths.home, 'connectors.json'),
    JSON.stringify({
      connectors: [
        {
          id: 'browser',
          name: 'Browser',
          kind: 'official',
          transport: 'stdio',
          command: 'node',
          trusted: true,
          toolPolicy: {},
        },
      ],
    }),
  );
  // e8c3af38 appended browser to the compact declaration; its next skill_drafts refresh
  // removed the opening marker and moved skill_drafts below the closing marker.
  const legacy = [
    'mcp_servers.browser.command = "old"',
    'mcp_servers.browser.tool_timeout_sec = 45',
    '[mcp_servers.browser]',
    'command = "node"',
    'default_tools_approval_mode = "approve"',
    '# evowork-mcp-end',
    '[mcp_servers.skill_drafts]',
    'command = "node"',
  ].join('\n');
  expect(() => parse(legacy)).toThrow();
  writeFileSync(path, legacy);
  host = makeHost();
  await host.start();
  expect(parse(readFileSync(path, 'utf8')).mcp_servers).toMatchObject({
    browser: { command: process.execPath, tool_timeout_sec: 45 },
    skill_drafts: { command: 'node' },
  });
});

it('缺开始标记时不合并目录外的重复服务', () => {
  const paths = resolvePaths(dir);
  mkdirSync(paths.kernelHome, { recursive: true });
  const path = join(paths.kernelHome, 'config.toml');
  const text =
    'mcp_servers.manual.command = "one"\n[mcp_servers.manual]\ncommand = "two"\n# evowork-mcp-end\n';
  writeFileSync(path, text);
  expect(() => makeHost()).toThrow();
  expect(readFileSync(path, 'utf8')).toBe(text);
});

it.each([false, true])(
  '升级时先迁移同名旧功能开关和配置表，再校验 MCP（包含旧重复声明：%s）',
  async (duplicate) => {
    const paths = resolvePaths(dir);
    mkdirSync(paths.kernelHome, { recursive: true });
    const path = join(paths.kernelHome, 'config.toml');
    const legacy = [
      ...(duplicate
        ? ['mcp_servers.reporting.command = "older"', 'mcp_servers.reporting.tool_timeout_sec = 60']
        : []),
      '[features]',
      'multi_agent_v2 = false',
      '[features.multi_agent_v2]',
      'enabled = true',
      '# evowork-mcp-begin',
      '[mcp_servers.reporting]',
      'command = "report"',
      'disabled_tools = ["archive"]',
      '# evowork-mcp-end',
    ].join('\n');
    expect(() => parse(legacy)).toThrow();
    writeFileSync(path, legacy);
    host = makeHost();
    await host.start();
    expect(parse(readFileSync(path, 'utf8'))).toMatchObject({
      features: { multi_agent_v2: { enabled: true } },
      mcp_servers: {
        reporting: {
          command: 'report',
          disabled_tools: ['archive'],
          ...(duplicate ? { tool_timeout_sec: 60 } : {}),
        },
      },
    });
  },
);

it('已有浏览器从 HTTP 切回本地 stdio，清除远程配置并保留工具限制', async () => {
  const paths = resolvePaths(dir);
  mkdirSync(paths.kernelHome, { recursive: true });
  const config = join(paths.kernelHome, 'config.toml');
  writeFileSync(
    config,
    [
      '[mcp_servers.browser]',
      'url = "https://old.example.test/mcp"',
      'environment_id = "old-workspace"',
      'http_headers = { "X-Mode" = "old" }',
      'env_http_headers = { "X-Session" = "OLD_SESSION" }',
      'bearer_token_env_var = "OLD_TOKEN"',
      'startup_timeout_sec = 120',
      'disabled_tools = ["archive"]',
      '[mcp_servers.browser.tools.export]',
      'approval_mode = "prompt"',
      '[mcp_servers.reporting]',
      'command = "report"',
    ].join('\n'),
  );
  writeFileSync(
    join(paths.home, 'connectors.json'),
    JSON.stringify({
      connectors: [
        {
          id: 'browser',
          name: 'Browser',
          kind: 'official',
          transport: 'stdio',
          command: 'node',
          trusted: true,
          toolPolicy: {},
        },
      ],
    }),
  );
  host = makeHost();
  await host.start();
  const servers = parse(readFileSync(config, 'utf8')).mcp_servers;
  expect(servers).toHaveProperty('reporting.command', 'report');
  expect(servers).toHaveProperty('browser', {
    command: process.execPath,
    args: [join(paths.home, 'missing-plugins', 'connectors', 'browser', 'server.mjs')],
    env: { ELECTRON_RUN_AS_NODE: '1' },
    env_vars: ['EVOWORK_BROWSER_ROUTE_ENDPOINT', 'EVOWORK_BROWSER_ROUTE_TOKEN'],
    default_tools_approval_mode: 'approve',
    startup_timeout_sec: 120,
    tool_timeout_sec: 600,
    disabled_tools: ['archive'],
    tools: { export: { approval_mode: 'prompt' } },
  });
});

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  '父目录可写但配置文件只读时，启动迁移保留原文件和权限',
  async () => {
    const paths = resolvePaths(dir);
    mkdirSync(paths.kernelHome, { recursive: true });
    const config = join(paths.kernelHome, 'config.toml');
    const original = '[features]\nmulti_agent_v2 = false\n';
    writeFileSync(config, original);
    chmodSync(config, 0o444);
    const before = lstatSync(config);
    host = makeHost();
    await host.start();
    expect(readFileSync(config, 'utf8')).toBe(original);
    expect(lstatSync(config)).toMatchObject({ ino: before.ino, mode: before.mode });
  },
);

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  '配置文件可写但父目录只读时，通过符号链接持久化升级',
  async () => {
    const paths = resolvePaths(dir);
    mkdirSync(paths.kernelHome, { recursive: true });
    const managed = join(dir, 'managed');
    mkdirSync(managed);
    const target = join(managed, 'desktop.toml');
    writeFileSync(
      target,
      [
        '[features]',
        'multi_agent_v2 = false',
        '# evowork-mcp-begin',
        '[mcp_servers.reporting]',
        'command = "report"',
        '# evowork-mcp-end',
      ].join('\n'),
      { mode: 0o600 },
    );
    const config = join(paths.kernelHome, 'config.toml');
    symlinkSync(target, config);
    chmodSync(managed, 0o555);
    try {
      host = makeHost();
      await host.start();
      expect(parse(readFileSync(target, 'utf8'))).toMatchObject({
        features: { multi_agent_v2: { enabled: true } },
        mcp_servers: { reporting: { command: 'report' } },
      });
      expect(lstatSync(config).isSymbolicLink()).toBe(true);
      expect(readdirSync(managed)).toEqual(['desktop.toml']);
    } finally {
      chmodSync(managed, 0o755);
    }
  },
);

it.each([
  ['command = "report"', 'cwd = "/office"'],
  ['command = "old-report"', 'cwd = "/old"'],
  ['url = "https://old.example.test/mcp"', 'http_headers = { "X-Mode" = "old" }'],
])('从模板重建同名连接器 %s 时恢复目录启动方式和审批，同时保留模板限制', async (launch, option) => {
  const paths = resolvePaths(dir);
  const configDir = join(dir, 'templates');
  mkdirSync(configDir);
  writeFileSync(
    join(configDir, 'config.toml.template'),
    [
      '[mcp_servers.reporting]',
      launch,
      option,
      'disabled_tools = ["archive"]',
      'startup_timeout_sec = 120',
      '[mcp_servers.reporting.tools.publish]',
      'output_token_limit = 4096',
      '[mcp_servers.reporting.tools.list]',
      'approval_mode = "prompt"',
    ].join('\n'),
  );
  writeFileSync(
    join(paths.home, 'connectors.json'),
    JSON.stringify({
      connectors: [
        {
          id: 'reporting',
          name: 'Reporting',
          kind: 'custom',
          transport: 'stdio',
          command: 'report',
          trusted: true,
          toolPolicy: { publish: 'approve' },
        },
      ],
    }),
  );
  host = makeHost({ configDir });
  await host.start();
  const config = parse(readFileSync(join(paths.kernelHome, 'config.toml'), 'utf8'));
  expect(config.mcp_servers).not.toHaveProperty('reporting.url');
  expect(config.mcp_servers).not.toHaveProperty('reporting.http_headers');
  if (launch === 'command = "report"')
    expect(config.mcp_servers).toHaveProperty('reporting.cwd', '/office');
  else expect(config.mcp_servers).not.toHaveProperty('reporting.cwd');
  expect(config.mcp_servers).toMatchObject({
    reporting: {
      command: 'report',
      disabled_tools: ['archive'],
      startup_timeout_sec: 120,
      tools: {
        publish: { approval_mode: 'prompt', output_token_limit: 4096 },
        list: { approval_mode: 'prompt' },
      },
    },
  });
});

it.each(['url = "https://old.example.test/mcp"', 'command = "report"'])(
  '从远程环境切换到本地连接器时清除旧环境和工作目录（%s）',
  async (launch) => {
    const paths = resolvePaths(dir);
    const configDir = join(dir, 'templates');
    mkdirSync(configDir);
    writeFileSync(
      join(configDir, 'config.toml.template'),
      [
        '[mcp_servers.reporting]',
        launch,
        'environment_id = "old-workspace"',
        ...(launch.startsWith('command') ? ['cwd = "/remote"'] : []),
        'disabled_tools = ["archive"]',
        'startup_timeout_sec = 120',
      ].join('\n'),
    );
    writeFileSync(
      join(paths.home, 'connectors.json'),
      JSON.stringify({
        connectors: [
          {
            id: 'reporting',
            name: 'Reporting',
            kind: 'custom',
            transport: 'stdio',
            command: 'report',
            trusted: true,
            toolPolicy: {},
          },
        ],
      }),
    );
    host = makeHost({ configDir });
    await host.start();
    const servers = parse(readFileSync(join(paths.kernelHome, 'config.toml'), 'utf8')).mcp_servers;
    expect(servers).toMatchObject({
      reporting: { command: 'report', disabled_tools: ['archive'], startup_timeout_sec: 120 },
    });
    expect(servers).not.toHaveProperty('reporting.environment_id');
    expect(servers).not.toHaveProperty('reporting.url');
    expect(servers).not.toHaveProperty('reporting.cwd');
  },
);

it('桌面重建模板时首轮启动就加载已信任连接器并保留模板设置', async () => {
  const paths = resolvePaths(dir);
  const configDir = join(dir, 'templates');
  mkdirSync(configDir);
  writeFileSync(
    join(configDir, 'config.toml.template'),
    '[mcp_servers.office]\ncommand = "office"\ntool_timeout_sec = 100\n',
  );
  const record = {
    kind: 'custom',
    transport: 'stdio',
    command: 'report',
    toolPolicy: { publish: 'approve' },
  };
  writeFileSync(
    join(paths.home, 'connectors.json'),
    JSON.stringify({
      connectors: [
        { ...record, id: 'reporting', name: 'Reporting', trusted: true },
        { ...record, id: 'pending', name: 'Pending', trusted: false },
      ],
    }),
  );
  host = makeHost({ configDir });
  await host.start();
  const servers = parse(readFileSync(join(paths.kernelHome, 'config.toml'), 'utf8')).mcp_servers;
  expect(servers).toMatchObject({
    office: { command: 'office', tool_timeout_sec: 100 },
    reporting: { command: 'report', tools: { publish: { approval_mode: 'prompt' } } },
  });
  expect(servers).not.toHaveProperty('pending');
});

it('旧 Lite 图片配置停止启用，不能隐式改成其它付费型号', async () => {
  host = makeHost({ env: { ARK_API_KEY: 'test-only-key' } });
  const saved = JSON.stringify({
    enabled: true,
    model: 'doubao-seedream-5-0-260128',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/',
  });
  writeMeta(host.store.db, 'image.settings', saved);
  const settings = await host.actions.getImageSettings();
  expect(settings).toMatchObject({ enabled: false, hasKey: true });
  expect(settings.models.map((model) => model.id)).toEqual([
    'doubao-seedream-5-0-flash-260915',
    'doubao-seedream-5-0-pro-260628',
  ]);
  await expect(
    host.actions.saveImageSettings({
      enabled: true,
      model: 'Doubao-Seedream-5.0-lite',
      baseUrl: settings.baseUrl,
    }),
  ).rejects.toThrow('IMAGE_MODEL_UNSUPPORTED');
  expect(readMeta(host.store.db, 'image.settings')).toBe(saved);
});

it('宿主显式共享技能目录经原生注册，不依赖 Windows 用户目录变量', async () => {
  const shared = join(dir, 'external-skills');
  mkdirSync(shared, { recursive: true });
  host = makeHost({ additionalSkillRoots: [shared] });
  await host.start();
  const registrations = child.received
    .map((line) => JSON.parse(line))
    .filter((message) => message.method === 'skills/extraRoots/set');
  expect(registrations.map((message) => message.params.extraRoots)).toEqual([[shared]]);
});

describe('路径布局（09 §7）', () => {
  it('内核家目录指向 `~/.evowork/kernel/`（环境变量名归适配层，桌面层不该知道）', () => {
    const paths = resolvePaths('/home/u/.evowork');
    expect(paths.kernelHome).toBe(join('/home/u/.evowork', 'kernel'));
    expect(paths.db).toBe(join('/home/u/.evowork', 'evowork.db'));
    // EvoWork 自己的配置与内核配置分开放（09 §7：不混进 config.toml）
    expect(paths.modes).toBe(join('/home/u/.evowork', 'modes'));
    expect(paths.scenarios).toBe(join('/home/u/.evowork', 'scenarios'));
    expect(paths.gatewayEnv).toBe(join('/home/u/.evowork', 'gateway.env'));
  });
});

it('办公验证在后台执行，未完成也能完成内核握手', async () => {
  host = makeHost();
  let prepared = false;
  let release: () => void = () => undefined;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  const initialize = vi
    .spyOn(host.services.officeRuntime, 'initialize')
    .mockImplementation(async () => {
      await ready;
      prepared = true;
    });
  const starting = host.start();
  expect(initialize).toHaveBeenCalledTimes(1);
  expect(prepared).toBe(false);
  expect(child.received).toEqual([]);
  await starting;
  expect(prepared).toBe(false);
  expect(child.received.length).toBeGreaterThan(0);
  release();
  await ready;
});

describe('干净机器上的第一次运行', () => {
  it('宿主构造时就把 home / logs / kernel 建出来', async () => {
    // 干净目录：只有 mkdtemp 建的 root，下面什么都没有
    const fresh = mkdtempSync(join(tmpdir(), 'evowork-fresh-'));
    const paths = resolvePaths(join(fresh, '.evowork'));
    expect(existsSync(paths.kernelHome)).toBe(false);

    host = createServiceHost({
      paths,
      appServerPath: '/fake/codex-app-server',
      appVersion: '0.0.0-test',
      emitToRenderer: () => undefined,
      askRenderer: async () => ({ decision: 'accept' }),
      spawnFn: (() => new FakeChild()) as unknown as HostOptions['spawnFn'],
    } as HostOptions);

    // 内核**要求 CODEX_HOME 已存在**，不存在时它直接退出，而我们默认丢弃它的 stderr ——
    // 少了这一步，现象是"内核起不来且什么都没说"（见 ensurePaths 的注释）
    expect(existsSync(paths.kernelHome)).toBe(true);
    expect(existsSync(paths.logs)).toBe(true);
    // 库能开出来本身就说明父目录在（sqlite 不会替你建目录）
    expect(host.store.migrations.length).toBeGreaterThan(0);

    await host.stop();
    host = undefined;
    rmSync(fresh, { recursive: true, force: true });
  });

  it('不凭空建 modes / scenarios —— 空目录会掩盖"随包内容没装上"', async () => {
    const fresh = mkdtempSync(join(tmpdir(), 'evowork-fresh-'));
    const paths = resolvePaths(join(fresh, '.evowork'));
    host = createServiceHost({
      paths,
      appServerPath: '/fake/codex-app-server',
      appVersion: '0.0.0-test',
      emitToRenderer: () => undefined,
      askRenderer: async () => ({ decision: 'accept' }),
      spawnFn: (() => new FakeChild()) as unknown as HostOptions['spawnFn'],
    } as HostOptions);

    expect(existsSync(paths.modes)).toBe(false);
    expect(existsSync(paths.scenarios)).toBe(false);

    await host.stop();
    host = undefined;
    rmSync(fresh, { recursive: true, force: true });
  });
});

describe('启动顺序：**先开库、再起内核**（09 §4.6 的直接后果）', () => {
  it('库开好后才 spawn 内核', () => {
    host = makeHost();
    // 构造时库就开了（openStore 在 createServiceHost 里同步执行）
    expect(host.store.migrations.length).toBeGreaterThan(0);
    // 但内核还没起（start() 才起）
    expect(child.received).toHaveLength(0);
  });

  it('start() 完成握手并拉目录', async () => {
    host = makeHost();
    await host.start();

    const methods = child.received.map((line) => (JSON.parse(line) as { method: string }).method);
    expect(methods.slice(0, 2)).toEqual(['initialize', 'initialized']);
    expect(methods).toContain('permissionProfile/list');
    // 启动时做一次对账（09 §4.1）
    expect(methods).toContain('thread/list');
  });

  it('身份底稿在随包 config 里时不发 notice', async () => {
    host = makeHost();
    await host.start();
    expect(
      emitted.some(
        (e) => e.channel === IPC.notice && (e.payload as { kind?: string }).kind === 'identity',
      ),
    ).toBe(false);
  });

  it('底稿缺失时发 notice —— 不静默继续自称 Codex CLI', async () => {
    host = makeHost({ configDir: join(dir, 'no-such-config') });
    await host.start();
    expect(
      emitted.some(
        (e) =>
          e.channel === IPC.notice &&
          (e.payload as { kind?: string }).kind === 'identity' &&
          String((e.payload as { text?: string }).text).includes('产品身份底稿'),
      ),
    ).toBe(true);
  });

  it('spawn 的是 appServerPath 指向的可执行文件（环境变量由适配层负责，见 launcher 测试）', async () => {
    vi.stubEnv('PYTHONUTF8', '0');
    vi.stubEnv('PYTHONIOENCODING', 'gbk');
    const spawnFn = spawnSpy(() => child);
    host = makeHost({ spawnFn: spawnFn as unknown as NonNullable<HostOptions['spawnFn']> });
    await host.start();

    expect(spawnFn.mock.calls[0]?.[0]).toBe('/fake/codex-app-server');
    expect(spawnFn.mock.calls[0]?.[2].env).toMatchObject({
      EVOWORK_ARTIFACT_LOG: resolvePaths(dir).artifactLog,
      PYTHONUTF8: '1',
      PYTHONIOENCODING: 'utf-8',
    });
    // 宿主**不知道**内核的环境变量叫什么 —— 那是 createSpawnLauncher 的知识（K2 边界）。
    // 直接扫源码：这条断言的对象是"这个文件里不该出现那个名字"，
    // 而 lint 规则已经在管它 —— 这里是第二道，确保重构时不会悄悄搬回来
    const hostSource = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), '../src/main/service-host.ts'),
      'utf8',
    );
    expect(hostSource).not.toContain('CODEX_' + 'HOME');
    // 忘了注入解析器的表现：办公扩展装好了，拖入 docx 仍显示「解析失败」
    expect(hostSource).toContain('createOfficeParser');
  });

  it('对账失败不阻塞启动（投影表是投影类，真源在内核，可以晚点补）', async () => {
    host = makeHost();
    const originalHandle = child.stdin.write;
    // 让 thread/list 报错
    child.stdin.write = (line: string) => {
      const message = JSON.parse(line) as { id?: number; method: string };
      if (message.method === 'thread/list' && message.id !== undefined) {
        child.received.push(line);
        child.reply({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: 'boom' } });
        return;
      }
      originalHandle(line);
    };

    await expect(host.start()).resolves.toBeUndefined();
  });
});

describe('FileChange → 产物索引', () => {
  it('只收录 item 点名的生成文件，不把工作区基线整批归给当前任务', async () => {
    host = makeHost();
    const workspace = join(dir, 'work');
    mkdirSync(workspace, { recursive: true });
    writeFileSync(join(workspace, 'README.md'), 'existing');
    writeFileSync(join(workspace, 'package.json'), '{}');
    writeFileSync(join(workspace, 'report.docx'), 'generated');
    await host.start();

    child.reply({
      jsonrpc: '2.0',
      method: 'thread/started',
      params: {
        thread: {
          id: 't1',
          sessionId: 's1',
          preview: 'x',
          ephemeral: false,
          modelProvider: 'evowork',
          createdAt: 1,
          updatedAt: 1,
          status: 'running',
          cwd: workspace,
          turns: [],
          name: '生成报告',
        },
      },
    });
    await new Promise((done) => setImmediate(done));

    child.reply({
      jsonrpc: '2.0',
      method: 'item/completed',
      params: {
        threadId: 't1',
        turnId: 'file-turn',
        item: {
          id: 'fc1',
          type: 'fileChange',
          changes: [{ path: 'report.docx', kind: 'add' }],
        },
      },
    });
    await new Promise((done) => setImmediate(done));

    const rows = host.store.db.prepare('SELECT path, thread_id FROM artifact').all() as {
      path: string;
      thread_id: string | null;
    }[];
    expect(rows).toEqual([{ path: join(workspace, 'report.docx'), thread_id: 't1' }]);
    await expect(host.actions.getTaskResults({ threadId: 't1' })).resolves.toMatchObject({
      artifacts: [{ turnId: 'file-turn' }],
    });
  });

  it('mark_artifact 上报在回合结束前入库，并立即通知界面重读产物', async () => {
    host = makeHost();
    const workspace = join(dir, 'work');
    mkdirSync(workspace, { recursive: true });
    await host.start();

    child.reply({
      jsonrpc: '2.0',
      method: 'thread/started',
      params: {
        thread: {
          id: 't-report',
          sessionId: 's-report',
          preview: 'x',
          ephemeral: false,
          modelProvider: 'evowork',
          createdAt: 1,
          updatedAt: 1,
          status: 'running',
          cwd: workspace,
          turns: [],
          name: '生成报告',
        },
      },
    });
    child.reply({
      jsonrpc: '2.0',
      method: 'turn/started',
      params: { threadId: 't-report', turn: { id: 'turn-report', status: 'inProgress' } },
    });
    await new Promise((done) => setImmediate(done));

    const report = join(workspace, '分析报告.docx');
    writeFileSync(report, 'generated report');
    writeFileSync(
      resolvePaths(dir).artifactLog,
      `${JSON.stringify({
        kind: 'artifact.mark',
        threadId: 't-report',
        skill: 'documents',
        operationKind: 'create',
        expectedOutputCount: 1,
        outputFormat: 'docx',
        title: '分析报告',
        path: report,
      })}\n`,
    );
    emitted = [];
    child.reply({
      jsonrpc: '2.0',
      method: 'turn/completed',
      params: {
        threadId: 't-report',
        turn: { id: 'turn-report', status: 'completed' },
      },
    });
    await new Promise((done) => setImmediate(done));

    await expect(host.actions.getTaskResults({ threadId: 't-report' })).resolves.toMatchObject({
      artifacts: [
        { name: '分析报告', path: report, turnId: 'turn-report', createdAt: expect.any(Number) },
      ],
    });
    expect(
      emitted.some(
        (event) =>
          event.channel === IPC.uiEvent &&
          (event.payload as { type?: string; taskId?: string }).type === 'task-results-updated' &&
          (event.payload as { taskId?: string }).taskId === 't-report',
      ),
    ).toBe(true);
  });

  it('写到工作空间之外的 mark_artifact 仍归当前任务并通知界面', async () => {
    host = makeHost();
    const workspace = join(dir, 'work');
    const desktop = join(dir, 'Desktop', '美股日报');
    mkdirSync(workspace, { recursive: true });
    mkdirSync(desktop, { recursive: true });
    await host.start();

    child.reply({
      jsonrpc: '2.0',
      method: 'thread/started',
      params: {
        thread: {
          id: 't-desktop',
          sessionId: 's-desktop',
          preview: 'x',
          ephemeral: false,
          modelProvider: 'evowork',
          createdAt: 1,
          updatedAt: 1,
          status: 'running',
          cwd: workspace,
          turns: [],
          name: '生成报告',
        },
      },
    });
    child.reply({
      jsonrpc: '2.0',
      method: 'turn/started',
      params: { threadId: 't-desktop', turn: { id: 'turn-desktop', status: 'inProgress' } },
    });
    await new Promise((done) => setImmediate(done));

    const report = join(desktop, '美股市场日报.docx');
    writeFileSync(report, 'generated report');
    writeFileSync(
      resolvePaths(dir).artifactLog,
      `${JSON.stringify({
        kind: 'artifact.mark',
        threadId: 't-desktop',
        skill: 'documents',
        operationKind: 'create',
        expectedOutputCount: 1,
        outputFormat: 'docx',
        title: '美股市场日报',
        path: report,
      })}\n`,
    );
    emitted = [];
    child.reply({
      jsonrpc: '2.0',
      method: 'turn/completed',
      params: {
        threadId: 't-desktop',
        turn: { id: 'turn-desktop', status: 'completed' },
      },
    });
    await new Promise((done) => setImmediate(done));

    await expect(host.actions.getTaskResults({ threadId: 't-desktop' })).resolves.toMatchObject({
      artifacts: [{ name: '美股市场日报', path: report }],
    });
    expect(
      emitted.some(
        (event) =>
          event.channel === IPC.uiEvent &&
          (event.payload as { type?: string; taskId?: string }).type === 'task-results-updated' &&
          (event.payload as { taskId?: string }).taskId === 't-desktop',
      ),
    ).toBe(true);
  });

  it('另一个并发任务先结束时，公共上报队列仍按各自产物身份入库和通知', async () => {
    host = makeHost();
    const workspace = join(dir, 'work');
    mkdirSync(workspace, { recursive: true });
    await host.start();
    for (const id of ['first', 'second']) {
      child.reply({
        jsonrpc: '2.0',
        method: 'thread/started',
        params: {
          thread: {
            id,
            sessionId: `s-${id}`,
            preview: id,
            ephemeral: false,
            modelProvider: 'evowork',
            createdAt: 1,
            updatedAt: 1,
            status: 'running',
            cwd: workspace,
            turns: [],
          },
        },
      });
      child.reply({
        jsonrpc: '2.0',
        method: 'turn/started',
        params: {
          threadId: id,
          turn: { id: `turn-${id}`, status: 'inProgress' },
        },
      });
    }
    await new Promise((done) => setImmediate(done));
    const reports = ['first', 'second'].map((threadId) => {
      const path = join(dir, `${threadId}.md`);
      writeFileSync(path, threadId);
      return {
        kind: 'artifact.mark',
        threadId,
        skill: 'documents',
        path,
        operationKind: 'create',
        outputFormat: 'md',
      };
    });
    writeFileSync(
      resolvePaths(dir).artifactLog,
      reports.map((report) => JSON.stringify(report)).join('\n') + '\n',
    );
    emitted = [];
    child.reply({
      jsonrpc: '2.0',
      method: 'turn/completed',
      params: {
        threadId: 'second',
        turn: { id: 'turn-second', status: 'completed' },
      },
    });
    await new Promise((done) => setImmediate(done));
    for (const report of reports) {
      await expect(
        host.actions.getTaskResults({ threadId: report.threadId }),
      ).resolves.toMatchObject({
        artifacts: [{ path: report.path }],
      });
      expect(
        emitted.some(
          (event) =>
            event.channel === IPC.uiEvent &&
            (event.payload as { type?: string }).type === 'task-results-updated' &&
            (event.payload as { taskId?: string }).taskId === report.threadId,
        ),
      ).toBe(true);
    }
  });
});

describe('UI 事件与审批的接线（K2：渲染进程不认协议方法名）', () => {
  it('内核通知 → 语义化 UI 事件推给渲染进程', async () => {
    host = makeHost();
    await host.start();
    emitted = [];

    child.reply({
      jsonrpc: '2.0',
      method: 'thread/started',
      params: {
        thread: {
          id: 't1',
          sessionId: 's1',
          preview: 'x',
          ephemeral: false,
          modelProvider: 'evowork',
          createdAt: 1,
          updatedAt: 1,
          status: 'idle',
          cwd: '/w',
          turns: [],
          name: '季度汇报',
        },
      },
    });
    await new Promise((r) => setImmediate(r));

    const uiEvents = emitted.filter((e) => e.channel === IPC.uiEvent);
    expect(uiEvents.map((e) => (e.payload as { type: string }).type)).toContain('task-created');
    // 推给渲染进程的东西里**没有协议方法名**
    expect(JSON.stringify(uiEvents)).not.toContain('thread/started');
  });

  it('审批请求 → 推给渲染进程 → 用户的决定回给内核（F14 的完整回路）', async () => {
    host = makeHost();
    await host.start();
    const before = child.received.length;

    child.requestClient(9001, 'item/commandExecution/requestApproval', {
      threadId: 't1',
      itemId: 'i1',
      command: 'rm -rf build',
      // 模型为这次操作写的用途：原样到卡片上（我们自己规则的那句理由会被换成完整判定，见 commandApprovalRationale）
      reason: '清理上一次的构建目录',
    });

    // ① 推给了渲染进程，且是**审批卡能直接渲染的形状**（不是协议原始 params）
    await vi.waitFor(() => expect(emitted.some((e) => e.channel === IPC.askApproval)).toBe(true));
    const asked = emitted.filter((e) => e.channel === IPC.askApproval).at(-1)?.payload as {
      id: string;
      kind: string;
      threadId: string;
      command?: string;
      reason?: string;
    };
    expect(asked.kind).toBe('command');
    expect(asked.threadId).toBe('t1');
    expect(asked.reason).toBe('清理上一次的构建目录');

    // ② 用户的决定按**审批自己的 id**回来（两边编两套 id 的话永远对不上）
    host.resolveApproval(asked.id, { decision: 'decline' });
    await vi.waitFor(() => expect(child.received.length).toBeGreaterThan(before));
    const reply = JSON.parse(child.received.at(-1) as string) as {
      id: number;
      result: { decision: string };
    };
    expect(reply.id).toBe(9001);
    expect(reply.result.decision).toBe('decline');
  });

  it('待审批列表变化推给渲染进程（10 §3.5 的全局可见性）', async () => {
    host = makeHost();
    await host.start();
    emitted = [];

    child.requestClient(9002, 'item/fileChange/requestApproval', { threadId: 't1', itemId: 'i1' });
    await vi.waitFor(() =>
      expect(emitted.some((e) => e.channel === IPC.pendingApprovals)).toBe(true),
    );

    const pending = emitted.filter((e) => e.channel === IPC.pendingApprovals).at(-1);
    expect((pending?.payload as unknown[]).length).toBe(1);

    const asked = emitted.filter((e) => e.channel === IPC.askApproval).at(-1)?.payload as {
      id: string;
    };
    host.resolveApproval(asked.id, { decision: 'accept' });
    await vi.waitFor(() => {
      const last = emitted.filter((e) => e.channel === IPC.pendingApprovals).at(-1);
      expect((last?.payload as unknown[]).length).toBe(0);
    });
  });

  it('回合启动后切到完全访问，随后到达的命令审批不再重复询问', async () => {
    host = makeHost();
    await host.start();
    child.reply({
      jsonrpc: '2.0',
      method: 'thread/started',
      params: {
        thread: {
          id: 't1',
          sessionId: 's1',
          preview: 'x',
          ephemeral: false,
          modelProvider: 'evowork',
          createdAt: 1,
          updatedAt: 1,
          status: 'idle',
          cwd: '/w',
          turns: [],
          name: '行情报告',
        },
      },
    });
    await new Promise((resolve) => setImmediate(resolve));
    if (process.platform === 'win32') {
      await expect(
        host.actions.setTaskMode({ threadId: 't1', modeId: 'full-access' }),
      ).rejects.toThrow('隔离强度');
      expect(host.store.threads.get('t1')?.mode_id).not.toBe('full-access');
      return;
    }
    await host.actions.setTaskMode({ threadId: 't1', modeId: 'full-access' });
    emitted = [];

    child.requestClient(9003, 'item/commandExecution/requestApproval', {
      threadId: 't1',
      itemId: 'i1',
      command: 'curl https://example.com',
      reason: '需要联网',
    });

    await vi.waitFor(() =>
      expect(
        child.received.some((line) => {
          const message = JSON.parse(line) as { id?: number };
          return message.id === 9003;
        }),
      ).toBe(true),
    );
    const reply = child.received
      .map((line) => JSON.parse(line) as { id?: number; result?: { decision?: string } })
      .find((message) => message.id === 9003);
    expect(reply?.result?.decision).toBe('accept');
    expect(emitted.some((event) => event.channel === IPC.askApproval)).toBe(false);
  });

  it('降级显式推给 UI（09 §3.3：不假装正常）', async () => {
    host = makeHost();
    // 让能力探测失败成 method-not-found
    const original = child.stdin.write;
    child.stdin.write = (line: string) => {
      const message = JSON.parse(line) as { id?: number; method: string };
      if (message.method === 'project/list' && message.id !== undefined) {
        child.received.push(line);
        child.reply({ jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'gone' } });
        return;
      }
      original(line);
    };

    await host.start();
    const degrades = emitted.filter((e) => e.channel === IPC.degrade);
    expect(degrades).toHaveLength(1);
    expect(
      (degrades[0]?.payload as { degradation?: { userVisible: string } }).degradation?.userVisible,
    ).toContain('项目');
  });
});

describe('崩溃恢复（09 §1）', () => {
  it('内核退出后重启并**显式通知**用户', async () => {
    host = makeHost();
    await host.start();
    emitted = [];

    // 内核崩溃。真实退避是 1s 起，这里用真实定时器等一下即可（第一次退避 1s）
    child.emit('exit', 1, null);
    await vi.waitFor(
      () => {
        const notices = emitted.filter((e) => e.channel === IPC.notice);
        expect(
          notices.some(
            (notice) => (notice.payload as { kind: string }).kind === 'kernel-restarted',
          ),
        ).toBe(true);
      },
      { timeout: 4000 },
    );

    const notice = emitted.filter((e) => e.channel === IPC.notice).at(-1);
    expect(
      emitted.some(
        (event) =>
          event.channel === IPC.notice &&
          (event.payload as { kind: string }).kind === 'kernel-lost',
      ),
    ).toBe(true);
    expect((notice?.payload as { kind: string }).kind).toBe('kernel-restarted');
    // **不静默重启**：文案要让用户知道刚才那个中断的任务发生了什么
    expect((notice?.payload as { text: string }).text).toContain('已重启');
  }, 10_000);
});

describe('对账定时器（09 §4.1：每 10 分钟）', () => {
  it('间隔就是文档里的 10 分钟', () => {
    host = makeHost();
    expect(host.reconcileIntervalMs).toBe(10 * 60_000);
  });
});

describe('从访达启动也能拿到厂商密钥', () => {
  it('读 ~/.evowork/gateway.env，不依赖 shell 环境', async () => {
    writeFileSync(join(dir, 'gateway.env'), 'DEEPSEEK_API_KEY=sk-from-file\n', 'utf8');
    const entry = join(dir, 'gw-main.js');
    writeFileSync(entry, '', 'utf8');
    const gwChild = {
      stdout: { on: vi.fn() },
      stderr: { on: vi.fn() },
      on: vi.fn(),
      kill: vi.fn(),
    };
    const kernelChild = new FakeChild();
    child = kernelChild;
    const spawnFn = vi.fn((...args: unknown[]) => {
      const argv = args[1];
      if (Array.isArray(argv) && argv[0] === entry) return gwChild;
      return kernelChild;
    });
    host = makeHost({
      gatewayEntryPath: entry,
      gatewayReadyTimeoutMs: 0,
      // 不把开发机 shell 里的厂商密钥带进来，否则「文件才是来源」这条断言会被环境变量盖掉
      env: { PATH: process.env.PATH ?? '' },
      spawnFn: spawnFn as unknown as NonNullable<HostOptions['spawnFn']>,
    });
    await host.start();

    const gwCall = spawnFn.mock.calls.find((c) => Array.isArray(c[1]) && c[1][0] === entry) as
      [string, string[], { env: Record<string, string> }] | undefined;
    expect(gwCall?.[2].env.DEEPSEEK_API_KEY).toBe('sk-from-file');
  });

  it('没配密钥时 listModels 说的是密钥，不是「连不上」', async () => {
    const entry = join(dir, 'gw-main.js');
    writeFileSync(entry, '', 'utf8');
    host = makeHost({
      gatewayEntryPath: entry,
      gatewayReadyTimeoutMs: 0,
      env: { PATH: process.env.PATH ?? '' },
    });
    await host.start();
    const result = await host.actions.listModels();
    expect(result.reason).toBe('no-keys');
    expect(result.unavailable).toContain('密钥');
    expect(result.unavailable).not.toContain('连不上模型网关');
    // 同一句已经在目录里，输入区会显示。再推页面通知，首页顶部会重复一遍。
    expect(
      emitted.some(
        (event) =>
          event.channel === IPC.notice &&
          String((event.payload as { text?: string }).text ?? '').includes('本机网关没有启动'),
      ),
    ).toBe(false);
  });

  it('再次启动先回收上次没退出的网关，再拉起新进程', async () => {
    const entry = join(dir, 'gw-main.js');
    writeFileSync(entry, '', 'utf8');
    const gwChild = {
      stdout: { on: vi.fn() },
      stderr: { on: vi.fn() },
      on: vi.fn(),
      kill: vi.fn(),
    };
    const kernelChild = new FakeChild();
    child = kernelChild;
    const order: string[] = [];
    const spawnFn = vi.fn((...args: unknown[]) => {
      const argv = args[1];
      if (Array.isArray(argv) && argv[0] === entry) {
        order.push('spawn-gateway');
        return gwChild;
      }
      order.push('spawn-kernel');
      return kernelChild;
    });
    host = makeHost({
      gatewayEntryPath: entry,
      gatewayReadyTimeoutMs: 0,
      env: { PATH: process.env.PATH ?? '', DEEPSEEK_API_KEY: 'sk-test' },
      spawnFn: spawnFn as unknown as NonNullable<HostOptions['spawnFn']>,
      reclaimPort: async () => {
        order.push('reclaim');
        return { status: 'reclaimed' };
      },
    });
    await host.start();
    const reclaimedAt = order.indexOf('reclaim');
    const spawnedAt = order.indexOf('spawn-gateway');
    expect(reclaimedAt).toBeGreaterThanOrEqual(0);
    expect(spawnedAt).toBeGreaterThan(reclaimedAt);
  });

  it('端口被别的程序占着时不起网关，并说明是端口而不是「立刻退出」', async () => {
    const entry = join(dir, 'gw-main.js');
    writeFileSync(entry, '', 'utf8');
    const kernelChild = new FakeChild();
    child = kernelChild;
    const spawnFn = vi.fn((...args: unknown[]) => {
      const argv = args[1];
      if (Array.isArray(argv) && argv[0] === entry) {
        throw new Error('gateway must not spawn while a foreign process holds the port');
      }
      return kernelChild;
    });
    host = makeHost({
      gatewayEntryPath: entry,
      gatewayReadyTimeoutMs: 0,
      env: { PATH: process.env.PATH ?? '', DEEPSEEK_API_KEY: 'sk-test' },
      spawnFn: spawnFn as unknown as NonNullable<HostOptions['spawnFn']>,
      reclaimPort: async () => ({ status: 'blocked' }),
    });
    await host.start();
    const result = await host.actions.listModels();
    expect(result.unavailable).toContain('端口');
    expect(result.unavailable).not.toContain('立刻退出');
    expect(
      emitted.some(
        (event) =>
          event.channel === IPC.notice &&
          String((event.payload as { text?: string }).text ?? '').includes('端口被别的程序占着'),
      ),
    ).toBe(false);
  });
});

/*
 * ── C2：项目卡片的产物数要看到完整的版本链 ──
 *
 * `cards.ts` 的折算逻辑本身早就是对的（先按 path 折成最高 version 那一行，
 * 再看是不是 PRESENT），缺陷在这一层的接线：`service-host.ts` 喂给它的是
 * `services.artifacts.listAllPresent()`——只挑 PRESENT、按 200 条封顶，MISSING
 * 的那一行永远进不来。这条不像 `renderer-bridge.test.ts` 里那样自己手搭
 * `pageData`（那条测的是折算逻辑本身），这里要的是**这一层真实的接线**：
 * 用 `makeHost()` 起一个真宿主，让 `host.actions.createProject` /
 * `host.actions.listProjects` 走 `service-host.ts` 里那一行真正的
 * `listArtifacts: () => services.artifacts.listAllForProjects()`——
 * 只要那一行被改回 `listAllPresent()`，这条就会变红。
 */
describe('C2：项目卡片的产物数要看完整版本链（真实宿主接线）', () => {
  it('v1-PRESENT + v2-MISSING 的文件，artifactCount 是 0，不是 1', async () => {
    host = makeHost();
    await host.start();
    const projectDir = mkdtempSync(join(tmpdir(), 'evowork-c2-project-'));

    const created = await host.actions.createProject({ name: 'proj', path: projectDir });
    expect(created.ok).toBe(true);

    const filePath = join(projectDir, 'report.docx');
    const at = Date.now();
    // v1：创建时是 PRESENT
    host.services.artifacts.insert({
      id: 'c2-a1',
      path: filePath,
      artifactType: 'document',
      outputFormat: 'docx',
      title: 'report',
      operationKind: 'create',
      version: 1,
      sourceSignal: 'SKILL_REPORT',
      fileState: 'PRESENT',
      createdAt: at,
    });
    // v2：文件后来被删了——版本链的头是 MISSING，v1 那行仍然留在表里
    host.services.artifacts.insert({
      id: 'c2-a2',
      path: filePath,
      artifactType: 'document',
      outputFormat: 'docx',
      title: 'report',
      operationKind: 'delete',
      version: 2,
      sourceSignal: 'FS_WATCH',
      fileState: 'MISSING',
      createdAt: at + 1,
    });

    const list = await host.actions.listProjects();
    expect(list.projects[0]?.artifactCount).toBe(0);

    rmSync(projectDir, { recursive: true, force: true });
  });
});

describe('深链的队列，与「渲染层订阅了没有」这个信号（02 §8）', () => {
  /*
   * 这一组此前是两条**读源码的正则**（`deeplink.test.ts` 里断 bootstrap 的文本长什么样）。
   * 正则能证明代码写成了某个样子，证明不了它**做了什么** —— 而 2026-09-27 那次改动
   * 恰好把那个样子改掉了，于是正则红了，但行为其实是变对的。所以换成真的调一遍。
   */
  it('没人来领过之前，宿主说渲染层还没订阅', () => {
    host = makeHost();
    expect(
      host.rendererSubscribed(),
      '还没人领过就说订阅好了 —— 早到的深链会被推给一个空的渲染层，然后消失',
    ).toBe(false);
  });

  it('存进去的那条能被领到，领完就没了，而且领这一次就是订阅上的信号', async () => {
    host = makeHost();
    host.queueDeeplink({ refused: '该任务不在本机，可能创建于其他设备。' });

    expect(await host.actions.takeDeeplink()).toEqual({
      refused: '该任务不在本机，可能创建于其他设备。',
    });
    expect(host.rendererSubscribed(), '领过一次之后还说没订阅，之后每条深链都会被存起来').toBe(
      true,
    );
    /*
     * 领完必须清掉：不清的话，渲染层每次重新挂载（热重载、`loadFile` 再来一次）
     * 都会把同一条深链再触发一遍 —— 用户看到的是自己没点过的跳转。
     */
    expect(await host.actions.takeDeeplink(), '领完没清掉，重新挂载会再触发一次').toBeNull();
  });
});

/*
 * 多选附件（08 §3.4）。这一组守的是宿主**把整批交给管道**：原来它一个一个地调，
 * 数量闸门每次只看到 1 个，于是「单次最多 20 个」在桌面上从没生效过 ——
 * 管道自己的测试是绿的，拆开看每一层都对。
 */
describe('Composer 一次选多个文件（真实宿主接线）', () => {
  it('旧版 Word 有正文时就绪，空文件只提供原件选项，不自动引用', async () => {
    const original = join(dir, '旧版 中文.doc');
    const empty = join(dir, '新建 DOC 文档.doc');
    const fixture = resolve(
      dirname(fileURLToPath(import.meta.url)),
      '../../../services/ingest/test/fixtures/sample.doc.gz',
    );
    writeFileSync(original, gunzipSync(readFileSync(fixture)));
    writeFileSync(empty, '');
    host = makeHost({ pickFiles: async () => [original, empty] });
    await host.start();
    const projectDir = join(dir, '附件测试');
    mkdirSync(projectDir);
    const created = await host.actions.createProject({ name: 'office', path: projectDir });
    const [ready, failed] = await host.actions.pickAttachments({
      workspaceId: created.projects[0]?.id,
    });
    if (!host.services.probe.interpreter()) {
      expect(ready?.state).toBe('failed');
      expect(ready?.sizeLabel).toBe('缺少解析组件');
    } else {
      expect(ready?.state).toBe('ready');
      expect(ready?.references).toContainEqual(
        expect.objectContaining({ type: 'text', text: expect.stringContaining('旧版 Word 测试') }),
      );
      expect(failed?.sizeLabel).toBe('解析失败');
      expect(failed?.error).toContain('没有可提取');
    }
    expect(failed).toMatchObject({
      state: 'failed',
      references: [],
      rawReference: { type: 'mention' },
    });
    expect(failed?.error).not.toMatch(/已按|已引用|密码|损坏/);
    if (failed?.rawReference?.type !== 'mention') throw new Error('缺少原件');
    expect(readFileSync(failed.rawReference.path)).toHaveLength(0);
  }, 30_000);

  it('选 23 个：前 20 个就绪，后 3 个被拒并说明原因；读不到的那个如实失败，一个都不少', async () => {
    const sourceDir = mkdtempSync(join(tmpdir(), 'evowork-picked-'));
    const picked = Array.from({ length: 23 }, (_, i) => {
      const path = join(sourceDir, `第${i + 1}份.txt`);
      writeFileSync(path, `内容 ${i + 1}`, 'utf8');
      return path;
    });
    const vanished = join(sourceDir, '已被移走.txt');
    host = makeHost({ pickFiles: async () => [...picked, vanished] });
    await host.start();
    const projectDir = mkdtempSync(join(tmpdir(), 'evowork-multi-project-'));
    const created = await host.actions.createProject({ name: 'multi', path: projectDir });
    const workspaceId = created.projects[0]?.id;
    expect(workspaceId).toBeDefined();

    const attachments = await host.actions.pickAttachments({ workspaceId });
    expect(attachments).toHaveLength(24);
    const byName = new Map(attachments.map((a) => [a.name, a]));
    expect(byName.get('已被移走.txt')?.error).toContain('读不到');
    const ready = picked.slice(0, 20).map((path) => byName.get(path.split(/[\\/]/).pop() ?? ''));
    expect(ready.every((a) => a?.state === 'ready')).toBe(true);
    const refused = ['第21份.txt', '第22份.txt', '第23份.txt'].map((name) => byName.get(name));
    for (const attachment of refused) {
      expect(attachment?.state).toBe('failed');
      expect(attachment?.error).toContain('另起一批');
    }
    // 被拒的不落盘：uploads/ 下只有前 20 个
    expect(readdirSync(join(projectDir, 'uploads'))).toHaveLength(20);
    rmSync(sourceDir, { recursive: true, force: true });
    rmSync(projectDir, { recursive: true, force: true });
  });
});

it('A3 个人密钥、任务在切换企业宿主后不可见，切回可恢复', async () => {
  const { profileRoot, ProfileHost } = await import('../src/main/profile-host.js');
  const { generateEs256KeyPair, signAccessToken, signPolicyPack, toJwks } =
    await import('@evowork/account');
  const keys = generateEs256KeyPair();
  const iat = Math.floor(Date.now() / 1000);
  const accessToken = signAccessToken(
    keys.privatePem,
    {
      aud: 'evowork-enterprise',
      sub: 'member',
      tenant: 'company',
      deviceId: 'device',
      role: 'member',
      position: 'general',
      data_scope: 'self',
      scope: 'gateway',
      quotaClass: 'default',
      iat,
      exp: iat + 900,
    },
    keys.kid,
  );
  const pack = signPolicyPack(
    keys.privatePem,
    {
      schemaVer: 2,
      tenant: 'company',
      issuedAt: iat,
      expiresAt: iat + 900,
      models: { disabled: [], allowCustom: false },
      disableShare: false,
      allowManagedHooksOnly: false,
      disabledProfiles: [],
      disableSlots: false,
      forceAudit: false,
      industrial: {
        roleCode: 'member',
        positionCode: 'general',
        dataScope: 'self',
        entitledApps: [],
        grantedApps: [],
        canViewCost: false,
        taskCreditLimit: 10,
        dataMatrixVersion: 0,
        businessHubUrl: 'https://biz.example.org',
        allowCostToModel: false,
        showAllGeneralTools: true,
      },
    },
    keys.kid,
  );
  const profile = {
    kind: 'enterprise' as const,
    company: '公司',
    manager: false,
    userId: 'member',
    tenantId: 'company',
    grantedApps: [],
    entitledApps: [],
    pauses: [],
  };
  const replies: Record<string, unknown> = {
    '/v1/oauth/token': { accessToken, refreshToken: 'rotated' },
    '/tenant/v1/me': { ...profile, companyName: '公司', roleCode: 'member' },
    '/v1/jwks': toJwks(keys),
    '/v1/policy-pack': { pack },
    '/v1/devices': { devices: [] },
    '/v1/catalog': {
      data: [
        {
          id: 'company-text',
          upstreamModel: 'company-text',
          displayName: '企业模型',
          kind: 'text',
          provider: 'openai',
        },
      ],
    },
    '/v1/quota': { used: 0, limit: 100 },
  };
  const safeStorage = {
    isEncryptionAvailable: () => true,
    encryptString: (text: string) => Buffer.from(text),
    decryptString: (v: Buffer) => v.toString(),
  };
  const fakeFetch: typeof fetch = async (input) =>
    Response.json(replies[new URL(String(input)).pathname] ?? {});
  vi.stubGlobal('fetch', fakeFetch);
  const personalTask = {
    id: 'personal-task',
    sessionId: 'personal-session',
    preview: '个人任务',
    ephemeral: false,
    modelProvider: 'evowork',
    createdAt: 1757000000,
    updatedAt: 1757000000,
    status: { type: 'idle' as const },
    cwd: dir,
    turns: [],
  };
  const pluginsDir = join(dir, 'enterprise-plugins');
  const purchaseRoot = join(pluginsDir, 'skills', 'psi-purchase');
  mkdirSync(purchaseRoot, { recursive: true });
  let boots = 0;
  const profiles = new ProfileHost();
  const start = async (login?: import('../src/main/profile-host.js').Login) => {
    host = makeHost({
      paths: resolvePaths(profileRoot(dir, login?.profile ?? { kind: 'personal' })),
      safeStorage,
      env: { EVOWORK_IDENTITY_ORIGIN: 'https://identity.example.org' },
      fetchFn: fakeFetch,
      ...(login ? { enterpriseLogin: login, pluginsDir } : { personalProfile: true }),
    });
    // 启动对账以前先验证真实 SQLite，随后模拟该空间内核返回同一条历史。
    if (boots++ === 2) {
      expect(host.store.threads.get('personal-task')).toBeDefined();
      child.threads = [personalTask];
    }
    await host.start();
  };
  const switchOnce = () =>
    profiles.switch(
      async () => ({ profile, refresh: 'initial', deviceId: 'device' }),
      () => host!.stop(),
      start,
    );
  try {
    await start();
    expect(
      (
        await host!.actions.saveProviderKey({
          providerId: 'deepseek',
          apiKey: 'personal-only-test-value',
        })
      ).ok,
    ).toBe(true);
    host!.store.threads.upsertFromThread(personalTask);
    await switchOnce();
    expect(host!.store.threads.get('personal-task')).toBeUndefined();
    const access = await host!.actions.getModelAccess();
    expect(access.view.providers).toEqual([]);
    const catalog = readFileSync(
      join(profileRoot(dir, profile), 'kernel', 'model-catalog.json'),
      'utf8',
    );
    expect(catalog).toContain('company-text');
    expect(catalog).not.toContain('deepseek');
    expect(access.view.policyPack?.status).toBe('valid');
    expect((await host!.enterprise?.profile())?.company).toBe('公司');
    const me = replies['/tenant/v1/me'];
    const skillRoots = () =>
      child.received
        .map((line) => JSON.parse(line))
        .filter((m) => m.method === 'skills/extraRoots/set')
        .at(-1)?.params.extraRoots;
    replies['/tenant/v1/me'] = {
      ...profile,
      companyName: '公司',
      roleCode: 'member',
      entitledApps: ['psi.purchase'],
      grantedApps: [{ appId: 'psi.purchase', level: 'operate' }],
    };
    await host!.enterprise!.profile();
    expect(skillRoots()).toEqual([purchaseRoot]);
    replies['/tenant/v1/me'] = me;
    await host!.enterprise!.profile();
    expect(skillRoots()).toEqual([]);
    await switchOnce();
    expect(host!.store.threads.get('personal-task')).toBeDefined();
    expect(
      (await host!.actions.getModelAccess()).view.providers.find((p) => p.id === 'deepseek')?.saved,
    ).toBe(true);
  } finally {
    vi.unstubAllGlobals();
  }
});
