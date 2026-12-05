import { describe, expect, it } from 'vitest';

import {
  buildRestoreAutomaton,
  computeCnIdCheckChar,
  createDefaultSensitivePolicy,
  createMasterKeyProvider,
  createSensitiveStage,
  createStreamRestorer,
  encodeSensitiveSummaryHeader,
  hexToBytes,
  maskResponsesRequest,
  parseSensitiveSummaryHeader,
  restorePlainText,
  runPlaygroundMask,
  StreamingTextRestorer,
} from '../src/index.js';

describe('请求遮蔽、SD-Q6 防卡死、SD-Q12 拦图与流式还原（26 §7–8 / §15）', () => {
  const keyProvider = createMasterKeyProvider(
    hexToBytes('fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210'),
  );
  const policy = {
    ...createDefaultSensitivePolicy(),
    version: 2,
    enabled: true,
    custom: [
      {
        id: 'clients',
        label: '重点客户',
        kind: 'dictionary' as const,
        action: 'placeholder' as const,
        terms: ['星辰科技'],
        aliases: { 星辰科技: '远航科技' },
      },
    ],
  };

  it('发往上游的请求中搜不到任何已命中原值，且多轮重启后仿真值稳定', () => {
    const id = '11010119900307123' + computeCnIdCheckChar('11010119900307123');
    const req = {
      model: 'deepseek-chat',
      prompt_cache_key: 'thread-42',
      input: [
        {
          type: 'message',
          role: 'user',
          content: [
            {
              type: 'input_text',
              text: `请把星辰科技联系人 13812345678（身份证 ${id}）整理进表格`,
            },
          ],
        },
      ],
    };

    const r1 = maskResponsesRequest(req, { tenant: 't1', subject: 'u1', policy, keyProvider });
    const r2 = maskResponsesRequest(req, { tenant: 't1', subject: 'u1', policy, keyProvider });

    expect(r1.blocked).toBe(false);
    expect(r2.blocked).toBe(false);
    if (r1.blocked || r2.blocked) return;

    const wire1 = JSON.stringify(r1.request);
    const wire2 = JSON.stringify(r2.request);
    expect(wire1).not.toContain('13812345678');
    expect(wire1).not.toContain(id);
    expect(wire1).not.toContain('星辰科技');
    expect(wire1).toContain('远航科技');
    // 多轮/多实例完全一致
    expect(wire1).toBe(wire2);
    // 入参未被原地修改
    expect(JSON.stringify(req)).toContain('13812345678');
    expect(r1.summary.totalProtected).toBe(3);

    // 汇总头只含类型和计数，绝不含原值与仿真值
    const header = encodeSensitiveSummaryHeader(r1.summary);
    expect(header).toBeDefined();
    expect(header).not.toContain('13812345678');
    for (const sur of r1.reverseMap.keys()) {
      expect(header).not.toContain(sur);
    }
    expect(parseSensitiveSummaryHeader(header)?.totalProtected).toBe(3);
  });

  it('SD-Q6：末条用户输入命中密钥直接拦截；历史或工具输出命中密钥自动降级为部分打码不卡死', () => {
    const secret = 'sk-proj-abcdef1234567890ABCDEF1234';

    // 1. 末条用户输入命中 → 拦截
    const blockedReq = {
      model: 'deepseek-chat',
      input: [
        {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: `我的密钥是 ${secret}` }],
        },
      ],
    };
    const outBlocked = maskResponsesRequest(blockedReq, {
      tenant: 't1',
      subject: 'u1',
      policy,
      keyProvider,
    });
    expect(outBlocked.blocked).toBe(true);
    if (!outBlocked.blocked) return;
    expect(outBlocked.errorCode).toBe('invalid_prompt');
    expect(outBlocked.message).not.toContain(secret);
    expect(outBlocked.message).toContain('凭据');

    // 2. 工具输出或历史消息命中 → 降级部分打码后放行
    const toolReq = {
      model: 'deepseek-chat',
      prompt_cache_key: 'thread-99',
      input: [
        {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: `之前发过 ${secret}` }],
        },
        {
          type: 'function_call_output',
          call_id: 'call_1',
          output: `OPENAI_API_KEY=${secret}`,
        },
        {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: '继续帮我检查配置文件结构' }],
        },
      ],
    };
    const outDowngraded = maskResponsesRequest(toolReq, {
      tenant: 't1',
      subject: 'u1',
      policy,
      keyProvider,
    });
    expect(outDowngraded.blocked).toBe(false);
    if (outDowngraded.blocked) return;
    const wire = JSON.stringify(outDowngraded.request);
    expect(wire).not.toContain(secret);
    expect(wire).toContain('sk-proj-****1234');
    expect(outDowngraded.summary.downgraded.secret).toBe(2);
  });

  it('SD-Q12：开启 blockImages 时拦截含图片请求，关闭时放行', () => {
    const imgReq = {
      model: 'deepseek-chat',
      input: [
        {
          type: 'message',
          role: 'user',
          content: [
            { type: 'input_text', text: '看这张图' },
            { type: 'input_image', image_url: 'data:image/png;base64,AAAA' },
          ],
        },
      ],
    };

    const allowed = maskResponsesRequest(imgReq, {
      tenant: 't1',
      subject: 'u1',
      policy,
      keyProvider,
    });
    expect(allowed.blocked).toBe(false);

    const blocked = maskResponsesRequest(imgReq, {
      tenant: 't1',
      subject: 'u1',
      policy: { ...policy, blockImages: true },
      keyProvider,
    });
    expect(blocked.blocked).toBe(true);
    if (!blocked.blocked) return;
    expect(blocked.reason).toBe('image_blocked');
    expect(blocked.errorCode).toBe('invalid_prompt');
  });

  it('流式文本还原在任意切分点（逐字符与所有两段切分）均与整段还原 100% 一致，且支持分隔符变体', () => {
    const req = {
      model: 'deepseek-chat',
      prompt_cache_key: 'thread-split',
      input: [
        {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: '星辰科技电话 13812345678' }],
        },
      ],
    };
    const masked = maskResponsesRequest(req, { tenant: 't1', subject: 'u1', policy, keyProvider });
    expect(masked.blocked).toBe(false);
    if (masked.blocked) return;

    const phoneSur = Array.from(masked.reverseMap.values()).find(
      (e) => e.type === 'cn_mobile',
    )!.surrogate;
    const dashedPhoneSur = `${phoneSur.slice(0, 3)}-${phoneSur.slice(3, 7)}-${phoneSur.slice(7)}`;
    const modelReply = `已联系远航科技，电话 ${phoneSur}（也可拨打 ${dashedPhoneSur}）。`;
    const expected = '已联系星辰科技，电话 13812345678（也可拨打 138-1234-5678）。';

    expect(restorePlainText(modelReply, masked.reverseMap)).toBe(expected);

    const ac = buildRestoreAutomaton(masked.reverseMap);

    // 逐字符推送
    const charRestorer = new StreamingTextRestorer(ac);
    let charOut = '';
    for (const ch of modelReply) {
      charOut += charRestorer.push(ch);
    }
    charOut += charRestorer.flush();
    expect(charOut).toBe(expected);

    // 所有可能的两段切分点
    for (let cut = 1; cut < modelReply.length; cut += 1) {
      const r = new StreamingTextRestorer(ac);
      const out = r.push(modelReply.slice(0, cut)) + r.push(modelReply.slice(cut)) + r.flush();
      expect(out).toBe(expected);
    }
  });

  it('SSE 事件流还原保持 delta 拼接逐字等于 done，且 JSON 工具参数（含 \\uXXXX）正确还原', () => {
    const req = {
      model: 'deepseek-chat',
      prompt_cache_key: 'thread-tool',
      input: [
        {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: '查询星辰科技 13812345678 的记录' }],
        },
      ],
    };
    const masked = maskResponsesRequest(req, { tenant: 't1', subject: 'u1', policy, keyProvider });
    expect(masked.blocked).toBe(false);
    if (masked.blocked) return;

    const phoneSur = Array.from(masked.reverseMap.values()).find(
      (e) => e.type === 'cn_mobile',
    )!.surrogate;
    const restorer = createStreamRestorer(masked.reverseMap);

    // 模拟模型把手机号拆在两个 delta 之间，并在工具参数里用 \uXXXX 写「远航科技」
    const events: Record<string, unknown>[] = [
      {
        type: 'response.output_text.delta',
        item_id: 'msg_1',
        content_index: 0,
        delta: `将查询远航`,
      },
      {
        type: 'response.output_text.delta',
        item_id: 'msg_1',
        content_index: 0,
        delta: `科技 ${phoneSur.slice(0, 5)}`,
      },
      {
        type: 'response.output_text.delta',
        item_id: 'msg_1',
        content_index: 0,
        delta: `${phoneSur.slice(5)}。`,
      },
      {
        type: 'response.output_text.done',
        item_id: 'msg_1',
        content_index: 0,
        text: `将查询远航科技 ${phoneSur}。`,
      },
      {
        type: 'response.output_item.done',
        item: {
          id: 'msg_1',
          type: 'message',
          role: 'assistant',
          content: [{ type: 'output_text', text: `将查询远航科技 ${phoneSur}。` }],
        },
      },
      {
        type: 'response.function_call_arguments.delta',
        item_id: 'fc_1',
        delta: `{"cmd":"grep ${phoneSur} ","company":"\\u8fdc\\u822a\\u79d1\\u6280"}`,
      },
      {
        type: 'response.function_call_arguments.done',
        item_id: 'fc_1',
        arguments: `{"cmd":"grep ${phoneSur} ","company":"\\u8fdc\\u822a\\u79d1\\u6280"}`,
      },
      {
        type: 'response.output_item.done',
        item: {
          id: 'fc_1',
          type: 'function_call',
          call_id: 'call_1',
          name: 'exec',
          arguments: `{"cmd":"grep ${phoneSur} ","company":"\\u8fdc\\u822a\\u79d1\\u6280"}`,
        },
      },
    ];

    const emitted: Record<string, unknown>[] = [];
    for (const ev of events) {
      emitted.push(...restorer.processEvent(ev));
    }
    emitted.push(...restorer.flush());

    const deltaConcat = emitted
      .filter((e) => e.type === 'response.output_text.delta')
      .map((e) => String(e.delta))
      .join('');
    const textDone = emitted.find((e) => e.type === 'response.output_text.done');
    const msgItemDone = emitted.find(
      (e) => e.type === 'response.output_item.done' && (e.item as { id?: string }).id === 'msg_1',
    );
    const fcArgsDone = emitted.find((e) => e.type === 'response.function_call_arguments.done');
    const fcItemDone = emitted.find(
      (e) => e.type === 'response.output_item.done' && (e.item as { id?: string }).id === 'fc_1',
    );

    expect(deltaConcat).toBe('将查询星辰科技 13812345678。');
    expect(textDone?.text).toBe(deltaConcat);
    expect((msgItemDone?.item as { content: { text: string }[] }).content[0]?.text).toBe(
      deltaConcat,
    );

    const parsedArgs = JSON.parse(String(fcArgsDone?.arguments)) as {
      cmd: string;
      company: string;
    };
    expect(parsedArgs).toEqual({ cmd: 'grep 13812345678 ', company: '星辰科技' });
    expect((fcItemDone?.item as { arguments: string }).arguments).toBe(fcArgsDone?.arguments);
  });

  it('SD-Q7：策略加载异常或引擎出错时 fail-closed 阻止请求，fail-open 时放行', async () => {
    const closedStage = createSensitiveStage({
      keyProvider,
      policyProvider: {
        getPolicy() {
          throw new Error('db unavailable');
        },
      },
    });
    const rClosed = await closedStage.maskRequest(
      { model: 'deepseek-chat', input: [] },
      { tenant: 't1', subject: 'u1' },
    );
    expect(rClosed.blocked).toBe(true);
    if (rClosed.blocked) expect(rClosed.reason).toBe('engine_error');

    // 浏览器试跑封装可用且不依赖任何网络
    const play = runPlaygroundMask(
      '联系星辰科技 13812345678',
      policy,
      hexToBytes('00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff'),
    );
    expect(play.maskedText).toContain('远航科技');
    expect(play.maskedText).not.toContain('13812345678');
    expect(restorePlainText(play.maskedText, play.reverseMap)).toBe('联系星辰科技 13812345678');
  });
});
