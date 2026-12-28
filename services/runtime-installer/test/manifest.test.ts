import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  FONT_ASSET,
  FONT_BUNDLE_RELATIVE_PATH,
  FONT_FILE_NAME,
  FONT_WEIGHT_AXIS,
  PIP_INDEX_URL,
  PYTHON_ASSETS,
  PYTHON_RELEASE,
  PYTHON_VERSION,
  REQUIREMENTS,
  totalDownloadBytes,
  TRIPLE_BY_PLATFORM,
} from '../src/manifest.js';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '../../..');

describe('清单：每一项都能被下载并校验', () => {
  it('支持的每个平台都有对应的 python 资产 —— 否则那台机器上按钮点了没反应', () => {
    for (const [platform, triple] of Object.entries(TRIPLE_BY_PLATFORM)) {
      expect(PYTHON_ASSETS[triple], `${platform} → ${triple} 没有资产`).toBeDefined();
    }
  });

  it('所有哈希都是 64 位十六进制 —— 占位符会让校验永远失败，而失败信息看起来像网络问题', () => {
    for (const asset of [...Object.values(PYTHON_ASSETS), FONT_ASSET]) {
      expect(asset.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(asset.bytes).toBeGreaterThan(0);
    }
  });

  it('URL 里的 + 转义成 %2B —— 不转义 GitHub 返回 404，而 404 看起来像网络故障', () => {
    for (const asset of Object.values(PYTHON_ASSETS)) {
      expect(asset.url).not.toContain('+');
      expect(asset.url).toContain(`%2B${PYTHON_RELEASE}`);
      expect(asset.url).toContain(PYTHON_VERSION);
    }
  });

  it('字体钉在 commit 上，不指向 main —— main 是移动靶，Google 一更新全体用户同时装不上', () => {
    expect(FONT_ASSET.url).toMatch(/raw\.githubusercontent\.com\/google\/fonts\/[0-9a-f]{40}\//);
    expect(FONT_ASSET.url).not.toContain('/main/');
  });

  it('仓库里有一份与清单哈希一致的随包字体 —— 漏了 dmg 里就没有，客户会去打 GitHub', () => {
    const path = join(REPO_ROOT, FONT_BUNDLE_RELATIVE_PATH);
    expect(existsSync(path), FONT_BUNDLE_RELATIVE_PATH).toBe(true);
    const hash = createHash('sha256').update(readFileSync(path)).digest('hex');
    expect(hash).toBe(FONT_ASSET.sha256);
  });

  /**
   * 这条守的是 08 §4 点名的那种不一致：探针查五个模块说"装好了"，
   * 而技能因为缺 jsonschema 报"没装扩展"。
   */
  it('要装的包覆盖探针查的五个模块，以及旧版 Office 和技能校验依赖', () => {
    const names = REQUIREMENTS.map((r) => r.split('==')[0]);
    for (const pkg of [
      'python-docx',
      'openpyxl',
      'python-pptx',
      'matplotlib',
      'pdfplumber',
      'jsonschema',
      'olefile',
      'xlrd',
    ]) {
      expect(names).toContain(pkg);
    }
  });

  it('每个包都钉死版本 —— 不钉的话"图表生成失败"这类报告没法复现', () => {
    for (const requirement of REQUIREMENTS) {
      expect(requirement).toMatch(/^[a-z0-9-]+==\d+\.\d+(\.\d+)?$/);
    }
  });

  it('办公依赖的 pip 索引是清华源的 simple API，不是默认 PyPI', () => {
    expect(PIP_INDEX_URL).toBe('https://mirrors.tuna.tsinghua.edu.cn/pypi/web/simple');
    expect(PIP_INDEX_URL.startsWith('https://')).toBe(true);
  });

  it('字体切的是 wght=400 的静态实例：可变字体会被 matplotlib 登记成 weight 100（偏细）', () => {
    expect(FONT_WEIGHT_AXIS).toBe('wght=400');
    expect(FONT_FILE_NAME).toMatch(/Regular\.ttf$/);
  });

  it('下载总量按平台算，不是一个常数 —— linux x64 比 macOS arm64 多四倍', () => {
    const mac = totalDownloadBytes('aarch64-apple-darwin');
    const linux = totalDownloadBytes('x86_64-unknown-linux-gnu');
    expect(mac).toBeGreaterThan(FONT_ASSET.bytes);
    expect(linux).toBeGreaterThan(mac);
    // 不认识的 triple 不该崩，返回的是"只有字体"这个显然偏小的值
    expect(totalDownloadBytes('nope')).toBe(FONT_ASSET.bytes);
  });

  it('随包字体之后下载量只剩 python —— 文案再写 43MB 就是把已经在 dmg 里的字体又算了一遍', () => {
    const triple = 'aarch64-apple-darwin';
    expect(totalDownloadBytes(triple, { includeFont: false })).toBe(PYTHON_ASSETS[triple]?.bytes);
    expect(totalDownloadBytes(triple, { includeFont: false })).toBeLessThan(
      totalDownloadBytes(triple),
    );
  });
});
