import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const testMarkers = (text) => [...new Set(text.match(/REALFOLLOW_[A-Z]+_[a-f0-9]+/g) ?? [])];

/** Test-only upstream observation. No headers, credentials, prompt or response bodies are saved. */
export function installFollowUpWire(path, inject413 = false) {
  const originalFetch = globalThis.fetch;
  let sequence = 0;
  globalThis.fetch = async function (input, init) {
    const url = new URL(typeof input === 'string' || input instanceof URL ? input : input.url);
    if (
      !['api.xiaomimimo.com', 'api.deepseek.com', 'open.bigmodel.cn'].includes(url.hostname) ||
      !url.pathname.endsWith('/chat/completions')
    )
      return originalFetch.call(this, input, init);
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : {};
    const id = ++sequence;
    appendFileSync(
      path,
      JSON.stringify({
        type: 'request',
        pid: process.pid,
        id,
        at: Date.now(),
        endpoint: url.origin + url.pathname,
        model: body.model,
        toolNames: (body.tools ?? [])
          .map((tool) => tool.function?.name)
          .filter(
            (name) => typeof name === 'string' && /^[a-zA-Z_][a-zA-Z0-9_-]{0,200}$/.test(name),
          ),
        hasNativeRoleHint: (body.messages ?? []).some(
          (message) =>
            message.role === 'system' &&
            /<evowork_multi_agent_(?:root|subagent)>/.test(JSON.stringify(message.content ?? '')),
        ),
        hasUnavailableExecGuidance: (body.messages ?? []).some(
          (message) =>
            message.role === 'system' &&
            JSON.stringify(message.content ?? '').includes('Available tools in `functions.exec`'),
        ),
        hasNextActionRules: JSON.stringify(body.messages ?? []).includes('优先把该目标写成建议'),
        hasNextActionRulesInSystem: (body.messages ?? []).some(
          (message) =>
            message.role === 'system' &&
            JSON.stringify(message.content ?? '').includes('优先把该目标写成建议'),
        ),
        hasNextActionTool: JSON.stringify(body.tools ?? []).includes('propose_next_actions'),
        hasNextActionFieldRules: JSON.stringify(body.tools ?? []).includes(
          '只有 prompt、reason 而没有 title 会被拒绝',
        ),
        hasTemporalRulesInSystem: (body.messages ?? []).some(
          (message) =>
            message.role === 'system' &&
            JSON.stringify(message.content ?? '').includes('最新信息必须对齐时间与对象') &&
            JSON.stringify(message.content ?? '').includes('不能一律排除收盘后报道'),
        ),
        hasTemporalTask: JSON.stringify(body.messages ?? []).includes('LATEST_'),
        hasGuardianTranscript: JSON.stringify(body.messages ?? []).includes('>>> TRANSCRIPT START'),
        hasNextActionTask: JSON.stringify(body.messages ?? []).includes('REALNEXT_'),
        hasNextActionStopReminder: JSON.stringify(body.messages ?? []).includes(
          '本回合尚未登记下一步状态。',
        ),
        markers: testMarkers(JSON.stringify(body.messages ?? [])),
        delegationMarkers: testMarkers(
          (body.messages ?? [])
            .filter(
              (message) =>
                message.role === 'user' &&
                typeof message.content === 'string' &&
                message.content.startsWith('Message Type: NEW_TASK\n'),
            )
            .map((message) => message.content)
            .join('\n'),
        ),
      }) + '\n',
    );
    let response;
    if (inject413 && JSON.stringify(body.messages).includes('REALFOLLOW_OVERFLOW_')) {
      inject413 = false;
      appendFileSync(path, JSON.stringify({ type: 'injected', id, status: 413 }) + '\n');
      return new Response('<html>Payload Too Large</html>', {
        status: 413,
        headers: { 'content-type': 'text/html' },
      });
    }
    try {
      response = await originalFetch.call(this, input, init);
    } catch (error) {
      // A genuine transport failure can be retried by the product gateway. Preserve
      // its outcome without saving URLs, error messages, headers or credentials.
      const code = error?.cause?.code;
      appendFileSync(
        path,
        JSON.stringify({
          type: 'transport-error',
          pid: process.pid,
          id,
          at: Date.now(),
          name: ['AbortError', 'TimeoutError', 'TypeError'].includes(error?.name)
            ? error.name
            : 'Error',
          code:
            typeof code === 'string' &&
            /^(UND_ERR_[A-Z_]+|ECONNRESET|ECONNREFUSED|ETIMEDOUT)$/.test(code)
              ? code
              : null,
        }) + '\n',
      );
      throw error;
    }
    appendFileSync(
      path,
      JSON.stringify({
        type: 'response',
        pid: process.pid,
        id,
        at: Date.now(),
        status: response.status,
      }) + '\n',
    );
    return response;
  };
}

export function createFollowUpObservedGatewayEntry(home, repoRoot) {
  const entry = join(home, 'follow-up-observed-gateway.mjs');
  writeFileSync(
    entry,
    (process.env.EVOWORK_UI_REAL_IMAGE_DIALOG === '1'
      ? `import { installImageDialogWire } from ${JSON.stringify(new URL('./image-dialog-wire.mjs', import.meta.url).href)};\ninstallImageDialogWire(${JSON.stringify(home)});\n`
      : '') +
      (process.env.EVOWORK_TOOL_DIAGNOSTICS
        ? `process.env.EVOWORK_TOOL_DIAGNOSTICS = ${JSON.stringify(process.env.EVOWORK_TOOL_DIAGNOSTICS)};\nawait import(${JSON.stringify(new URL('./tool-call-wire.mjs', import.meta.url).href)});\n`
        : '') +
      `import { installFollowUpWire } from ${JSON.stringify(import.meta.url)};\n` +
      `installFollowUpWire(${JSON.stringify(join(home, 'follow-up-wire.jsonl'))}, ${process.env.EVOWORK_UI_INJECT_413 === '1'});\n` +
      `const { main } = await import(${JSON.stringify(pathToFileURL(join(repoRoot, 'dist/gateway/main.js')).href)});\nmain();\n`,
  );
  return entry;
}
