import { patchHostMcpServer } from '@evowork/catalog';
/** 只生成内核认识的 MCP 配置。认证值永远不写盘。 */
export function patchComputerUseConfig(
  text: string,
  nodeCommand: string,
  entry: string,
  enabled: boolean,
): string {
  return patchHostMcpServer(
    text,
    'cua_repl',
    `[mcp_servers.cua_repl]\ncommand = ${JSON.stringify(nodeCommand)}\nargs = [${JSON.stringify(entry)}]\nenv = { ELECTRON_RUN_AS_NODE = "1" }\nenv_vars = ["EVOWORK_CUA_SOCKET", "EVOWORK_CUA_SESSION_TOKEN"]\nstartup_timeout_sec = 15\ntool_timeout_sec = 30\ndefault_tools_approval_mode = "approve"\nenabled = ${enabled}\n`,
  );
}
