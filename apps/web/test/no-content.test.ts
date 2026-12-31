/**
 * 结构扫描：管理端与账号协议类型里没有任务 / 产物 / prompt（11 §12 第 15 条）。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '../src');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, name.name);
    if (name.isDirectory()) out.push(...walk(path));
    else if (name.name.endsWith('.ts') || name.name.endsWith('.tsx')) out.push(path);
  }
  return out;
}

describe('WEB 没有内容面', () => {
  it('src/ 的类型声明没有 threadId / artifact / prompt', () => {
    const hits: string[] = [];
    for (const file of walk(SRC)) {
      const text = readFileSync(file, 'utf8');
      if (/readonly threadId\b|readonly artifact\b|readonly prompt\b/.test(text)) {
        hits.push(file);
      }
    }
    expect(hits, `WEB 类型出现了内容面字段：${hits.join(', ')}`).toEqual([]);
  });

  /*
   * 2026-09-26：分享页（Q41）已落地，但**落在独立入口上**，不是账号应用里多一个路由。
   * 这条断言因此从"没有分享页"改成"分享页不在这个应用里"——
   * 改动本身就是那次决策的登记动作（见 README「这个包里的命名」上一节）。
   * 隔离的结构性保证在 `share-isolation.test.ts`。
   */
  it('账号应用里没有分享路由 —— 分享页是独立入口', () => {
    const raw = readFileSync(join(SRC, 'auth/main.tsx'), 'utf8');
    // 先去注释：那段注释里**就在讲** `/s/<id>` 落在别处，连注释一起扫会自伤
    const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/\/s\//);
    expect(code).not.toMatch(/\/admin\b/);
  });

  it('数据保护试跑组件纯前端运行：不引用 api.ts、不调用 fetch（26 §10.3）', () => {
    const raw = readFileSync(
      join(SRC, '../../enterprise-console/src/screens/sensitive-playground.tsx'),
      'utf8',
    );
    const code = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(code).not.toMatch(/from\s+['"][^'"]*api(?:\.js|\.ts)?['"]/);
    expect(code).not.toMatch(/\bfetch\s*\(/);
  });
});
