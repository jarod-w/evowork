/**
 * 简体中文许可对话框的按钮不能再退回英文。
 * dmgbuild 认的是 6 项列表；对象会被当成键名写进按钮。
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import {
  DMGBUILD_TOOLSET,
  localizeDmgLicense,
  ZH_CN_LICENSE_BUTTONS,
} from '../dmgbuild-license.mjs';

const require = createRequire(import.meta.url);
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '../..');

describe('macOS 中文许可对话框的按钮', () => {
  it('六项都是中文，并且按 dmgbuild 的顺序：语言名、同意、不同意、打印、保存、说明', () => {
    expect(ZH_CN_LICENSE_BUTTONS).toEqual([
      '中文',
      '同意',
      '不同意',
      '打印',
      '保存',
      '如果您同意本许可协议的条款，请按“同意”来安装此软件。如果您不同意，请按“不同意”。',
    ]);
    expect(ZH_CN_LICENSE_BUTTONS.join('\n')).not.toMatch(/Agree|Disagree|Print|Save|English/);
  });

  it('只改写简体中文按钮，英文许可路径保持不动', () => {
    const settings = {
      license: {
        'default-language': 'en_US',
        licenses: {
          en_US: '/tmp/license_en.txt',
          zh_CN: '/tmp/license_zh_CN.txt',
        },
        buttons: { en_US: ['English', 'Agree', 'Disagree', 'Print', 'Save', 'Keep'] },
      },
    };
    localizeDmgLicense(settings);
    expect(settings.license.licenses.en_US).toBe('/tmp/license_en.txt');
    expect(settings.license.buttons.en_US).toEqual([
      'English',
      'Agree',
      'Disagree',
      'Print',
      'Save',
      'Keep',
    ]);
    expect(Array.isArray(settings.license.buttons.zh_CN)).toBe(true);
    expect(settings.license.buttons.zh_CN).toEqual(ZH_CN_LICENSE_BUTTONS);
    expect(settings.license.buttons.zh_CN).not.toBe(ZH_CN_LICENSE_BUTTONS);
  });

  it('没有简体中文许可时不造按钮', () => {
    const settings = { license: { licenses: { en_US: '/tmp/license_en.txt' } } };
    localizeDmgLicense(settings);
    expect(settings.license.buttons).toBeUndefined();
  });

  it('打包走这层包装，并且钉住的 dmgbuild 与当前 electron-builder 是同一份', () => {
    const packager = readFileSync(join(ROOT, 'scripts/package.mjs'), 'utf8');
    expect(packager).toContain('CUSTOM_DMGBUILD_PATH');
    expect(packager).toContain('scripts/dmgbuild-license.sh');
    const dmgUtil = readFileSync(
      createRequire(require.resolve('electron-builder/package.json')).resolve(
        'dmg-builder/out/dmgUtil.js',
      ),
      'utf8',
    );
    expect(dmgUtil).toContain(DMGBUILD_TOOLSET.releaseName);
    for (const [filename, checksum] of Object.entries(DMGBUILD_TOOLSET.checksums)) {
      expect(dmgUtil).toContain(filename);
      expect(dmgUtil).toContain(checksum);
    }
  });
});
