import { describe, expect, it } from 'vitest';
import {
  TTS_VOLCENGINE_V1_URL,
  TtsApiError,
  synthesizeTtsUpstream,
  ttsBaseUrl,
} from '../src/tts.js';

const FAKE_MP3 = Buffer.from([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);

describe('网关受控商业旁白 TTS 适配（设计 29 · VID-Q8）', () => {
  it('校验 TTS 端点 URL，拒绝非 HTTPS 与私网地址防 SSRF', () => {
    expect(ttsBaseUrl(undefined, 'volcengine-v1')).toBe(TTS_VOLCENGINE_V1_URL);
    expect(() => ttsBaseUrl('http://openspeech.bytedance.com/api/v1/tts')).toThrow(TtsApiError);
    expect(() => ttsBaseUrl('https://127.0.0.1/tts')).toThrow('TTS_URL_PRIVATE_HOST');
    expect(() => ttsBaseUrl('https://10.0.0.1/tts')).toThrow('TTS_URL_PRIVATE_HOST');
  });

  it('适配火山豆包 v1 HTTP TTS 并准确提取音频与毫秒时长', async () => {
    let seenAuth = '';
    let seenBody: Record<string, unknown> = {};
    const result = await synthesizeTtsUpstream(
      {
        mode: 'volcengine-v1',
        apiKey: 'secret-token',
        appId: 'app-123',
        baseUrl: TTS_VOLCENGINE_V1_URL,
        fetchFn: async (_url, init) => {
          seenAuth = String((init?.headers as Record<string, string>)?.authorization ?? '');
          seenBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          return new Response(
            JSON.stringify({
              code: 3000,
              message: 'success',
              data: FAKE_MP3.toString('base64'),
              addition: { duration: 2850 },
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        },
      },
      {
        text: '新品首发，智能降噪升级。',
        voice: 'zh_female_shuangkuaisisi_moon_bigtts',
        speed: 1.05,
      },
    );

    expect(seenAuth).toBe('Bearer;secret-token');
    expect((seenBody.app as { appid: string }).appid).toBe('app-123');
    expect(result.format).toBe('mp3');
    expect(result.durationMs).toBe(2850);
    expect(Buffer.from(result.audioBase64, 'base64').equals(FAKE_MP3)).toBe(true);
  });

  it('适配火山豆包 v3 单向流式 JSON 响应并合并音频分片', async () => {
    const part1 = FAKE_MP3.subarray(0, 5);
    const part2 = FAKE_MP3.subarray(5);
    const result = await synthesizeTtsUpstream(
      {
        mode: 'volcengine-v3',
        apiKey: 'v3-key',
        baseUrl: 'https://openspeech.bytedance.com/api/v3/tts/unidirectional',
        fetchFn: async () =>
          new Response(
            [
              JSON.stringify({ code: 0, data: part1.toString('base64') }),
              JSON.stringify({ code: 0, data: part2.toString('base64') }),
              JSON.stringify({ code: 20000000 }),
            ].join('\n'),
            { status: 200 },
          ),
      },
      { text: '支持 16:9 与 9:16 一键重渲。' },
    );

    expect(Buffer.from(result.audioBase64, 'base64').equals(FAKE_MP3)).toBe(true);
  });

  it('适配 OpenAI 兼容 /audio/speech 端点', async () => {
    let seenUrl = '';
    const result = await synthesizeTtsUpstream(
      {
        mode: 'openai-compat',
        apiKey: 'oa-key',
        baseUrl: 'https://api.example.com/v1',
        fetchFn: async (url) => {
          seenUrl = String(url);
          return new Response(FAKE_MP3, { status: 200, headers: { 'content-type': 'audio/mpeg' } });
        },
      },
      { text: '限时首发价 299 元。', voice: 'nova', speed: 1.1 },
    );

    expect(seenUrl).toBe('https://api.example.com/v1/audio/speech');
    expect(result.voice).toBe('nova');
    expect(Buffer.from(result.audioBase64, 'base64').equals(FAKE_MP3)).toBe(true);
  });
});
