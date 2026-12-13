import { isDeepStrictEqual } from 'node:util';
import { parse, stringify, type TomlTable } from 'smol-toml';

import type { ConnectorRecord, ConnectorTransport, ToolPolicy } from './types.js';

export const BROWSER_CONNECTOR_ID = 'browser';

export interface ConnectorStore {
  readonly connectors: readonly StoredConnector[];
}

export interface StoredConnector {
  readonly id: string;
  readonly name: string;
  readonly description?: string | undefined;
  readonly kind: 'official' | 'hub' | 'custom';
  readonly transport: ConnectorTransport;
  readonly command?: string | undefined;
  readonly args?: readonly string[] | undefined;
  readonly url?: string | undefined;
  readonly envKeys?: readonly string[] | undefined;
  /**
   * 写死的、**不是密钥**的环境变量（如 `ELECTRON_RUN_AS_NODE=1`：用户机器上没有 node，
   * Hub 的 stdio 连接器用 Electron 自己充当 node）。密钥只走 `envKeys`（只有名）。
   */
  readonly env?: Readonly<Record<string, string>> | undefined;
  readonly trusted: boolean;
  readonly toolPolicy: Readonly<Record<string, ToolPolicy>>;
  readonly disabledReason?: string | undefined;
}

export function emptyStore(): ConnectorStore {
  return { connectors: [] };
}

export function parseConnectorStore(text: string | undefined): ConnectorStore {
  if (text === undefined || text.trim() === '') return emptyStore();
  try {
    const raw = JSON.parse(text) as { connectors?: unknown };
    if (!Array.isArray(raw.connectors)) return emptyStore();
    const connectors: StoredConnector[] = [];
    for (const item of raw.connectors) {
      if (typeof item !== 'object' || item === null) continue;
      const rec = item as Record<string, unknown>;
      if (typeof rec.id !== 'string' || typeof rec.name !== 'string') continue;
      const transport = rec.transport;
      if (transport !== 'stdio' && transport !== 'sse' && transport !== 'http') continue;
      const kind = rec.kind === 'official' ? 'official' : rec.kind === 'hub' ? 'hub' : 'custom';
      connectors.push({
        id: rec.id,
        name: rec.name,
        ...(typeof rec.description === 'string' && rec.description.trim() !== ''
          ? { description: rec.description.trim() }
          : {}),
        kind,
        transport,
        ...(typeof rec.command === 'string' ? { command: rec.command } : {}),
        ...(Array.isArray(rec.args) ? { args: rec.args.filter((a) => typeof a === 'string') } : {}),
        ...(typeof rec.url === 'string' ? { url: rec.url } : {}),
        ...(Array.isArray(rec.envKeys)
          ? { envKeys: rec.envKeys.filter((a) => typeof a === 'string') }
          : {}),
        ...(parseEnv(rec.env) !== undefined ? { env: parseEnv(rec.env) } : {}),
        trusted: rec.trusted === true,
        toolPolicy: parseToolPolicy(rec.toolPolicy),
        ...(typeof rec.disabledReason === 'string' ? { disabledReason: rec.disabledReason } : {}),
      });
    }
    return { connectors };
  } catch {
    return emptyStore();
  }
}

function parseEnv(raw: unknown): Readonly<Record<string, string>> | undefined {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (/^[A-Z_][A-Z0-9_]*$/.test(key) && typeof value === 'string') out[key] = value;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function parseToolPolicy(raw: unknown): Readonly<Record<string, ToolPolicy>> {
  if (typeof raw !== 'object' || raw === null) return {};
  const out: Record<string, ToolPolicy> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (value === 'approve' || value === 'allow') out[key] = value;
  }
  return out;
}

export function serializeConnectorStore(store: ConnectorStore): string {
  return `${JSON.stringify(store, null, 2)}\n`;
}

export interface OfficialLaunch {
  readonly command: string;
  readonly args: readonly string[];
  readonly env?: Readonly<Record<string, string>> | undefined;
}

/**
 * 官方 `browser` 的启动方式**永远取当前这次安装的**，不信 `connectors.json` 里存的那份：
 * 应用升级后随包路径会变；而 2026-10-02 之前存进去的是 `command = "node"` ——
 * 用户机器上没有 node，那条连接器信任之后也起不来。用户能改的只有信任与工具权限。
 */
export function withOfficialLaunch(
  store: ConnectorStore,
  official: OfficialLaunch,
): ConnectorStore {
  return {
    connectors: store.connectors.map((c) =>
      c.id === BROWSER_CONNECTOR_ID && c.kind === 'official'
        ? {
            ...c,
            transport: 'stdio',
            url: undefined,
            command: official.command,
            args: official.args,
            ...(official.env !== undefined ? { env: official.env } : { env: undefined }),
          }
        : c,
    ),
  };
}

/**
 * 官方 `browser` 永远在列表里（Q9：本期唯一官方连接器）。
 * 用户条目覆盖同 id；没有用户条目时用随包路径补一条未信任的。
 */
export function mergeConnectors(
  rawStore: ConnectorStore,
  officialBrowser: OfficialLaunch,
): readonly ConnectorRecord[] {
  const store = withOfficialLaunch(rawStore, officialBrowser);
  const fromStore = store.connectors.map((c) => toRecord(c));
  if (fromStore.some((c) => c.id === BROWSER_CONNECTOR_ID)) return fromStore;
  return [
    toRecord({
      id: BROWSER_CONNECTOR_ID,
      name: '浏览器',
      kind: 'official',
      transport: 'stdio',
      command: officialBrowser.command,
      args: officialBrowser.args,
      ...(officialBrowser.env !== undefined ? { env: officialBrowser.env } : {}),
      trusted: false,
      toolPolicy: {},
    }),
    ...fromStore,
  ];
}

function toRecord(c: StoredConnector): ConnectorRecord {
  const status = connectorStatus(c);
  return {
    id: c.id,
    name: c.name,
    ...(c.description !== undefined ? { description: c.description } : {}),
    kind: c.kind,
    transport: c.transport,
    ...(c.command !== undefined ? { command: c.command } : {}),
    ...(c.args !== undefined ? { args: c.args } : {}),
    ...(c.url !== undefined ? { url: c.url } : {}),
    ...(c.envKeys !== undefined ? { envKeys: c.envKeys } : {}),
    trusted: c.trusted,
    status,
    category: c.id === BROWSER_CONNECTOR_ID ? 'browser' : 'custom',
    toolPolicy: c.toolPolicy,
    ...(c.disabledReason !== undefined ? { disabledReason: c.disabledReason } : {}),
  };
}

export function connectorStatus(c: StoredConnector): ConnectorRecord['status'] {
  if (c.disabledReason !== undefined) return 'disabled';
  if (!c.trusted) return 'untrusted';
  return 'disconnected';
}

/** 信任官方 browser 之前要先有一条可写的记录；getCatalog 合并不会落盘。 */
export function ensureOfficialBrowser(
  rawStore: ConnectorStore,
  official: OfficialLaunch,
): ConnectorStore {
  const store = withOfficialLaunch(rawStore, official);
  if (store.connectors.some((c) => c.id === BROWSER_CONNECTOR_ID)) return store;
  return upsertConnector(store, {
    id: BROWSER_CONNECTOR_ID,
    name: '浏览器',
    kind: 'official',
    transport: 'stdio',
    command: official.command,
    args: official.args,
    ...(official.env !== undefined ? { env: official.env } : {}),
    trusted: false,
    toolPolicy: {},
  });
}

export function upsertConnector(store: ConnectorStore, next: StoredConnector): ConnectorStore {
  const rest = store.connectors.filter((c) => c.id !== next.id);
  return { connectors: [...rest, next] };
}

export function removeConnector(store: ConnectorStore, id: string): ConnectorStore {
  if (id === BROWSER_CONNECTOR_ID) {
    const existing = store.connectors.find((c) => c.id === id);
    if (existing === undefined) return store;
    return upsertConnector(store, { ...existing, trusted: false, disabledReason: undefined });
  }
  return { connectors: store.connectors.filter((c) => c.id !== id) };
}

export function trustConnector(store: ConnectorStore, id: string): ConnectorStore {
  const existing = store.connectors.find((c) => c.id === id);
  if (existing === undefined) return store;
  return upsertConnector(store, { ...existing, trusted: true });
}

export function setConnectorToolPolicy(
  store: ConnectorStore,
  id: string,
  tool: string,
  policy: ToolPolicy | undefined,
): ConnectorStore {
  const existing = store.connectors.find((c) => c.id === id);
  if (existing === undefined) return store;
  const toolPolicy = { ...existing.toolPolicy };
  if (policy === undefined) delete toolPolicy[tool];
  else toolPolicy[tool] = policy;
  return upsertConnector(store, { ...existing, toolPolicy });
}

export function slugConnectorName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug === '' ? 'connector' : slug;
}

/** 信任后写入内核 config.toml 的 mcp_servers 段。已有同名段则替换，不碰宿主自管的 MCP 段。 */
export function patchMcpServersToml(
  toml: string,
  servers: readonly McpServer[],
  removedIds: readonly string[] = [],
): string {
  const trusted = servers.filter((s) => s.command !== undefined || s.url !== undefined);
  const managedIds = new Set([...trusted.map((s) => s.id), ...removedIds]);
  const block = trusted.length
    ? [mcpBegin, trusted.map(renderMcpBlock).join('\n\n'), mcpEnd].join('\n')
    : '';
  return rewriteMcpSections(repairLegacyMcpConfig(toml), managedIds, block, 'bulk');
}

type McpServer = Pick<StoredConnector, 'id' | 'transport' | 'command' | 'args' | 'env' | 'url'> &
  Partial<Pick<StoredConnector, 'kind' | 'toolPolicy'>>;

const mcpBegin = '# evowork-mcp-begin';
const mcpEnd = '# evowork-mcp-end';
const parseConfig = (text: string) => parse(text, { integersAsBigInt: 'asNeeded' });

/** Replace a single host-owned server without consuming adjacent catalog markers. */
export function patchHostMcpServer(toml: string, id: string, block: string): string {
  return rewriteMcpSections(repairLegacyMcpConfig(toml), new Set([id]), block.trim(), 'host');
}

/** Apply a catalog mutation to one connector, including trust removal. */
export function patchConnectorToml(toml: string, id: string, server?: McpServer): string {
  toml = repairLegacyMcpConfig(toml);
  const block =
    server && (server.command !== undefined || server.url !== undefined)
      ? renderMcpBlock(server)
      : '';
  return rewriteMcpSections(toml, new Set([id]), block, 'connector');
}

/** Restore trusted launches from the catalog without replacing the template's server policies. */
export function restoreTemplateMcpServers(
  template: string,
  trusted: readonly StoredConnector[],
): string {
  if (!trusted.length) return template;
  let toml = repairLegacyMcpConfig(template);
  const configured = parseConfig(toml).mcp_servers as TomlTable | undefined;
  for (const server of trusted) {
    if (server.command === undefined && server.url === undefined) continue;
    let block = renderMcpBlock(server);
    const prior = configured?.[server.id];
    if (isParsedTable(prior)) {
      const launch = (parseConfig(block).mcp_servers as TomlTable)[server.id] as TomlTable;
      const sameLaunch =
        (prior.environment_id ?? 'local') === (launch.environment_id ?? 'local') &&
        prior.command === launch.command &&
        prior.url === launch.url &&
        isDeepStrictEqual(prior.args ?? [], launch.args ?? []);
      // Runtime limits and tool policy apply across upgrades. Connection details and
      // credentials belong only to the process or endpoint named by the template.
      const settings = sameLaunch ? prior : portableServerSettings(prior);
      const merged = mergeTomlTables(settings, launch);
      if (prior.tool_timeout_sec !== undefined) merged.tool_timeout_sec = prior.tool_timeout_sec;
      if (sameLaunch && Array.isArray(prior.env_vars) && Array.isArray(launch.env_vars)) {
        merged.env_vars = [...new Set([...prior.env_vars, ...launch.env_vars])];
      }
      block = stringify({ mcp_servers: { [server.id]: merged } }).trimEnd();
    }
    toml = rewriteMcpSections(toml, new Set([server.id]), block, 'connector');
  }
  return toml;
}

const sharedServerSettings = new Set([
  'enabled',
  'required',
  'startup_timeout_sec',
  'startup_timeout_ms',
  'tool_timeout_sec',
  'enabled_tools',
  'disabled_tools',
  'default_tools_approval_mode',
  'tools',
  'supports_parallel_tool_calls',
  'omit_tools_from',
  'name',
]);

function portableServerSettings(server: TomlTable): TomlTable {
  return Object.fromEntries(
    Object.entries(server).filter(([key]) => sharedServerSettings.has(key)),
  );
}

/** Change only the named tool's approval. Other settings can be managed directly in TOML. */
export function patchConnectorToolPolicyToml(
  toml: string,
  server: StoredConnector,
  tool: string,
): string {
  toml = repairLegacyMcpConfig(toml);
  const servers = parseConfig(toml).mcp_servers as TomlTable | undefined;
  const existing = servers?.[server.id] as TomlTable | undefined;
  if (!existing) return patchConnectorToml(toml, server.id, server);
  const tools = (existing.tools ??= Object.create(null)) as TomlTable;
  const settings = (tools[tool] ??= Object.create(null)) as TomlTable;
  const policy = Object.hasOwn(server.toolPolicy, tool) ? server.toolPolicy[tool] : undefined;
  const mode = policy === undefined ? undefined : kernelToolApproval(policy);
  if (settings.approval_mode === mode) return toml;
  if (mode === undefined) {
    delete settings.approval_mode;
    if (!Object.keys(settings).length) delete tools[tool];
    if (!Object.keys(tools).length) delete existing.tools;
  } else {
    settings.approval_mode = mode;
  }
  return patchHostMcpServer(toml, server.id, stringify({ mcp_servers: { [server.id]: existing } }));
}

/** Refresh only the browser's launch fields. Keep user settings and every other server intact. */
export function refreshBrowserToml(toml: string, browser: StoredConnector): string {
  toml = repairLegacyMcpConfig(toml);
  const servers = parseConfig(toml).mcp_servers as TomlTable | undefined;
  const existing = servers?.[browser.id] as TomlTable | undefined;
  const desired = renderMcpBlock(browser);
  if (!existing) return patchHostMcpServer(toml, browser.id, desired);
  const fields = (parseConfig(desired).mcp_servers as TomlTable)[browser.id] as TomlTable;
  let updated = { ...existing };
  if (browser.kind === 'official') {
    // Rebuild the local stdio launch even if a previous refresh already replaced the URL
    // but left HTTP-only fields behind. Keep the installed user's tool policies.
    updated = { ...portableServerSettings(existing), ...fields };
    if (existing.tool_timeout_sec !== undefined)
      updated.tool_timeout_sec = existing.tool_timeout_sec;
    if (existing.tools) updated.tools = existing.tools;
    const wasLocalStdio =
      existing.command !== undefined &&
      existing.url === undefined &&
      (existing.environment_id ?? 'local') === 'local';
    if (wasLocalStdio) {
      if (existing.cwd !== undefined) updated.cwd = existing.cwd;
      if (existing.environment_id !== undefined) updated.environment_id = existing.environment_id;
      if (Array.isArray(existing.env_vars)) {
        updated.env_vars = [...new Set([...existing.env_vars, ...browserRouteEnv])];
      }
    }
  } else if (updated.default_tools_approval_mode === 'approve') {
    delete updated.default_tools_approval_mode;
  }
  if (isDeepStrictEqual(updated, { ...existing })) return toml;
  return patchHostMcpServer(
    toml,
    browser.id,
    stringify({ mcp_servers: { [browser.id]: updated } }),
  );
}

const browserRouteEnv = ['EVOWORK_BROWSER_ROUTE_ENDPOINT', 'EVOWORK_BROWSER_ROUTE_TOKEN'];

/** Yield complete TOML expressions, keeping comments, whitespace and multiline values verbatim. */
function* tomlStatements(toml: string) {
  const value = { quote: '', depth: 0 };
  const lines: string[] = [];
  for (const line of toml.split('\n')) {
    lines.push(line);
    scanTomlLine(line, value);
    if (!value.quote && value.depth === 0) {
      yield lines.join('\n');
      lines.length = 0;
    }
  }
  if (lines.length) throw new Error('Incomplete TOML configuration');
}

/** A marker is a comment in TOML. Keep trailing assignments in their actual table. */
function* tableScopedStatements(toml: string) {
  const statements = [...tomlStatements(toml)];
  for (let i = 0; i < statements.length; i++) {
    const statement = statements[i]!;
    if (statement.trim() === mcpEnd) {
      let lastField = i;
      for (let j = i + 1; j < statements.length; j++) {
        const token = statements[j]!.trim();
        if (token.startsWith('[') || token === mcpBegin || token === mcpEnd) break;
        if (token && !token.startsWith('#')) lastField = j;
      }
      yield* statements.slice(i + 1, lastField + 1);
      i = lastField;
    }
    yield statement;
  }
}

/** Classify headers and compact server assignments in their original table scope. */
function* mcpStatements(toml: string) {
  let table: 'root' | 'servers' | 'other' = 'root';
  for (const statement of tableScopedStatements(toml)) {
    const token = statement.trim();
    let headerIds: string[] | undefined;
    let compact: { qualified: string; ids: string[]; inlineRoot: boolean } | undefined;
    if (token.startsWith('[')) {
      const servers = parseConfig(token).mcp_servers;
      headerIds = servers && typeof servers === 'object' ? Object.keys(servers) : [];
      table = servers && !headerIds.length ? 'servers' : 'other';
    } else if (table !== 'other' && token && !token.startsWith('#')) {
      const qualified = table === 'servers' ? 'mcp_servers.' + token : token;
      const servers = parseConfig(qualified).mcp_servers;
      if (servers && typeof servers === 'object') {
        // A root inline table is sealed, even when adding an unrelated server.
        const inlineRoot =
          table === 'root' && /^(?:[\w-]+|'[^']*'|"(?:\\.|[^"\\])*")\s*=/.test(token);
        compact = { qualified, ids: Object.keys(servers), inlineRoot };
      }
    }
    yield { statement, token, headerIds, compact };
  }
}

function isParsedTable(value: unknown): value is TomlTable {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === null;
}

// Keep nested tool options from both representations; the generated block owns conflicting keys.
function mergeTomlTables(legacy: TomlTable, generated: TomlTable): TomlTable {
  const merged = { ...legacy, ...generated };
  for (const [key, value] of Object.entries(generated)) {
    const prior = legacy[key];
    if (isParsedTable(prior) && isParsedTable(value)) merged[key] = mergeTomlTables(prior, value);
  }
  return merged;
}

/** The old writer left compact declarations in place when appending its marked tables.
 * Parse the two representations separately and reconcile only collisions with a marked server.
 * An unrelated syntax error or duplicate still fails validation before anything is written.
 */
export function repairLegacyMcpConfig(toml: string, trustedIds?: ReadonlySet<string>): string {
  if (!toml.includes(mcpEnd)) return toml;
  try {
    parseConfig(toml);
    return toml;
  } catch (error) {
    const entries = [...mcpStatements(toml)];
    // A legacy host refresh could consume the opening marker. Its catalog block was
    // a contiguous run of trusted servers immediately before the surviving end marker.
    if (trustedIds?.size) {
      let start: number | undefined;
      let inside = false;
      for (let i = 0; i < entries.length; i++) {
        const entry = entries[i]!;
        if (entry.token === mcpBegin) inside = true;
        if (entry.token === mcpEnd) {
          if (!inside && start !== undefined) {
            entries.splice(start, 0, { ...entry, statement: mcpBegin, token: mcpBegin });
            i++;
          }
          inside = false;
          start = undefined;
        } else if (entry.headerIds) {
          const [id] = entry.headerIds;
          start = id !== undefined && trustedIds.has(id) ? (start ?? i) : undefined;
        }
      }
    }
    const managed = new Set<string>();
    let marked = false;
    for (const { token, headerIds } of entries) {
      if (token === mcpBegin) marked = true;
      if (token === mcpEnd) marked = false;
      if (marked && headerIds) {
        for (const id of headerIds) managed.add(id);
      }
    }
    if (!managed.size) throw error;
    const declarations: string[] = [];
    const kept: string[] = [];
    for (const { statement, compact } of entries) {
      if (compact && (compact.inlineRoot || compact.ids.some((id) => managed.has(id)))) {
        declarations.push(compact.qualified);
      } else kept.push(statement);
    }
    if (!declarations.length) throw error;
    const compact = parseConfig(declarations.join('\n')).mcp_servers as TomlTable;
    let body = kept.join('\n');
    const sections = parseConfig(body).mcp_servers as TomlTable;
    for (const [id, settings] of Object.entries(compact)) {
      if (!Object.hasOwn(sections, id)) continue;
      const generated = sections[id];
      if (!managed.has(id) || !isParsedTable(settings) || !isParsedTable(generated)) throw error;
      const extras = { ...settings };
      // The marked launch is authoritative, including omitted arguments and transport changes.
      for (const key of ['command', 'args', 'env', 'url']) delete extras[key];
      const merged = mergeTomlTables(extras, generated);
      body = rewriteMcpSections(
        body,
        new Set([id]),
        stringify({ mcp_servers: { [id]: merged } }).trimEnd(),
        'host',
      );
      delete compact[id];
    }
    if (Object.keys(compact).length) body += '\n' + stringify({ mcp_servers: compact });
    parseConfig(body);
    return body;
  }
}

function rewriteMcpSections(
  toml: string,
  ids: ReadonlySet<string>,
  block: string,
  mode: 'bulk' | 'host' | 'connector',
): string {
  const kept: string[] = [];
  const compact: string[] = [];
  const replaceMarkedBlock = mode === 'bulk';
  let marked = false;
  let skipping = false;
  let inserted = false;
  for (const { statement, token, headerIds, compact: declaration } of mcpStatements(toml)) {
    if (token === mcpBegin || token === mcpEnd) {
      const begin = token === mcpBegin;
      if (begin && marked) throw new Error('Unpaired MCP configuration marker');
      // Older host writers could eat the opening marker. Discard an orphan ending.
      if (mode === 'connector' && !begin && marked && block && !inserted) {
        kept.push(block);
        inserted = true;
      }
      if (!replaceMarkedBlock && (begin || marked)) kept.push(statement);
      if (replaceMarkedBlock && begin && !inserted) {
        if (block) kept.push(block);
        inserted = true;
      }
      marked = begin;
      skipping = false;
      continue;
    }
    if (headerIds) {
      skipping = headerIds.some((id) => ids.has(id));
      if (!replaceMarkedBlock && skipping && !inserted) {
        if (block) kept.push(block);
        inserted = true;
      }
    }
    if (skipping || (marked && replaceMarkedBlock)) continue;
    if (declaration && (declaration.inlineRoot || declaration.ids.some((id) => ids.has(id)))) {
      // Expand compact declarations at the end, so subsequent root keys keep their scope.
      compact.push(declaration.qualified);
      continue;
    }
    kept.push(statement);
  }
  if (marked) throw new Error('Incomplete MCP configuration block');
  if (compact.length) {
    const servers = parseConfig(compact.join('\n')).mcp_servers as TomlTable;
    for (const id of ids) delete servers[id];
    if (Object.keys(servers).length) kept.push(stringify({ mcp_servers: servers }).trimEnd());
  }
  const body = kept.join('\n').trimEnd();
  const addition = mode === 'connector' && block ? [mcpBegin, block, mcpEnd].join('\n') : block;
  const next = !inserted && addition ? [body, addition].filter(Boolean).join('\n\n') : body;
  parseConfig(next);
  return next ? next + '\n' : '';
}

/** Track value continuations so headers and markers inside strings or arrays stay literal. */
function scanTomlLine(line: string, value: { quote: string; depth: number }): void {
  for (let i = 0; i < line.length; i++) {
    const c = line.charAt(i);
    if (value.quote) {
      if (c === '\\' && value.quote.startsWith('"')) i++;
      else if (line.startsWith(value.quote, i)) {
        if (value.quote.length === 3) {
          // TOML allows one or two trailing quotation marks before the closing triple.
          while (line[i + 1] === c) i++;
        }
        value.quote = '';
      }
    } else if (c === '#') break;
    else if (c === '"' || c === "'") {
      value.quote = line.startsWith(c.repeat(3), i) ? c.repeat(3) : c;
      i += value.quote.length - 1;
    } else if (c === '[' || c === '{') value.depth++;
    else if (c === ']' || c === '}') value.depth--;
  }
}

function renderMcpBlock(s: McpServer): string {
  const lines = [`[mcp_servers.${escapeTomlKey(s.id)}]`];
  if (s.transport === 'stdio' && s.command !== undefined) {
    lines.push(`command = ${tomlString(s.command)}`);
    if (s.args !== undefined && s.args.length > 0) {
      lines.push(`args = [${s.args.map(tomlString).join(', ')}]`);
    }
    const env = Object.entries(s.env ?? {}).sort(([a], [b]) => a.localeCompare(b));
    if (env.length > 0) {
      lines.push(`env = { ${env.map(([k, v]) => `${k} = ${tomlString(v)}`).join(', ')} }`);
    }
  } else if (s.url !== undefined) {
    lines.push(`url = ${tomlString(s.url)}`);
  }
  if (s.id === BROWSER_CONNECTOR_ID && s.kind === 'official' && s.transport === 'stdio') {
    // 浏览器连接器由自身 elicitation 负责网站准入、敏感动作与下载确认，跳过内核重复审批；
    // 用户在 toolPolicy 中显式设置的单工具 approval_mode 仍优先生效。
    lines.push('env_vars = [' + browserRouteEnv.map(tomlString).join(', ') + ']');
    // 覆盖网站准入、页面加载和最长五分钟的人工登录等待。
    lines.push('tool_timeout_sec = 600');
    lines.push('default_tools_approval_mode = "approve"');
  }
  for (const [tool, policy] of Object.entries(s.toolPolicy ?? {}).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    lines.push(
      '',
      `[mcp_servers.${escapeTomlKey(s.id)}.tools.${escapeTomlKey(tool)}]`,
      `approval_mode = ${tomlString(kernelToolApproval(policy))}`,
    );
  }
  return lines.join('\n');
}

function kernelToolApproval(policy: ToolPolicy): string {
  return policy === 'approve' ? 'prompt' : 'approve';
}

function escapeTomlKey(id: string): string {
  return /^[A-Za-z0-9_-]+$/.test(id) ? id : tomlString(id);
}

function tomlString(value: string): string {
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

export const CONNECTOR_CAPTION =
  '本版支持通过 MCP 协议接入任意第三方服务。官方连接器目录将在后续版本提供。';
