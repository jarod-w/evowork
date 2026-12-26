/**
 * 01 §9 验收项 1 的另一半：**CSS 里也不许有颜色与尺寸字面量**。
 *
 * eslint 的 `@evowork/no-style-literals` 只能看 `.ts` / `.tsx`，管不到 `.css`。
 * 而"把颜色写死"这件事在 CSS 里最容易发生 —— 所以这条断言在这里补上。
 *
 * 放行的例外与 lint 规则一致，且每条都有理由：
 *   · `1px` 边框宽度 —— 01 §4.5 明确要它（暗色下用 1px 描边替代阴影）；token 化一个永远等于 1 的值没有意义
 *   · `0` —— 无单位歧义
 *   · `100%` / `100vh` 等比例值 —— 不含 px
 *   · `@keyframes` 里的百分比与 `opacity` 数值 —— 它们不是尺寸也不是颜色
 *   · 动画时长（`1600ms` / `1400ms`）—— 呼吸与骨架的节奏，01 §6.1 / §4.4 直接给了数值且没有对应 token
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const CSS_PATH = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'src/renderer/styles/app.css',
);
const css = readFileSync(CSS_PATH, 'utf8');

/** 去掉注释：注释里会提到 `1px`、`3px` 这类文档原话 */
const code = css.replace(/\/\*[\s\S]*?\*\//g, '');

/*
 * ModelSelect 下拉的三条布局约束（01 §5.15，2026-09-06 补）。
 *
 * 断言写在 CSS 上是因为**这三条只在 CSS 里存在**：jsdom 量不出布局，
 * 组件测试只能证明类名在，证明不了名字不会折行。删掉其中任何一条，
 * 下拉就会回到截图里那个"名字折成两行、徽标贴上去"的样子。
 */
describe('ModelSelect 下拉的布局约束（01 §5.15）', () => {
  it('用自己的最小宽与最大高，不是 §5.19 的通用 180', () => {
    expect(code).toContain('--layout-model-menu-min-width');
    expect(code).toContain('--layout-model-menu-max-height');
    // 模型多起来时下拉自己滚，而不是把 Composer 顶出屏幕
    expect(code).toMatch(/\.ew-model-menu\s*\{[^}]*overflow-y:\s*auto/);
  });

  it('名字单行截断（折行是"很乱"的直接成因）', () => {
    const rule = /\.ew-model-name\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(rule).toContain('white-space: nowrap');
    expect(rule).toContain('text-overflow: ellipsis');
    expect(rule).toContain('overflow: hidden');
  });

  it('能力徽标不收缩、不折行（收缩会把「并行工具」折成两行，像两个徽标）', () => {
    const rule = /\.ew-model-caps\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(rule).toContain('flex-shrink: 0');
    expect(rule).toContain('white-space: nowrap');
  });

  it('凭据来源标签不收缩、不折行（11 §4.2：下拉里要看得见花谁的钱）', () => {
    const rule = /\.ew-model-source\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(rule).toContain('flex-shrink: 0');
    expect(rule).toContain('white-space: nowrap');
  });
});

/* 历史确认框样式保留兼容；当前业务已统一为 Dialog，几何由 Electron 回归验证。 */
describe('历史确认框兼容样式', () => {
  it('保留旧容器的边框与背景', () => {
    const rule = /\.ew-danger-confirm,[\s\S]*?\.ew-revert-confirm\s*\{([^}]*)\}/.exec(code)?.[1];
    expect(rule).toContain('border: 1px solid var(--danger)');
    expect(rule).toContain('background: var(--bg-surface)');
    expect(rule).toContain('box-shadow: var(--shadow-lg)');
  });
});

describe('CSS 只用 token（01 §9 验收项 1）', () => {
  it('没有 hex 颜色', () => {
    const hits = code.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    expect(hits, `发现 hex 颜色：${hits.join(', ')}`).toEqual([]);
  });

  it('没有 rgb() / hsl() 颜色函数', () => {
    const hits = code.match(/\b(?:rgba?|hsla?)\s*\(/g) ?? [];
    expect(hits, `发现颜色函数：${hits.join(', ')}`).toEqual([]);
  });

  it('没有除 0 / 1px 之外的 px 字面量', () => {
    // 媒体查询单独处理：见下一条
    const withoutMedia = code.replace(/@media[^{]+/g, '');
    const hits = (withoutMedia.match(/(?<![\w-])(\d+(?:\.\d+)?)px\b/g) ?? []).filter(
      (hit) => !['0px', '1px'].includes(hit),
    );
    expect(hits, `发现 px 字面量：${hits.join(', ')}`).toEqual([]);
  });

  /**
   * 媒体查询是 token 规则唯一的**技术性**例外：CSS 规范不允许在 `@media` 的条件里
   * 引用自定义属性（`@media (max-height: var(--x))` 不生效，且不报错）。
   *
   * 所以断点值只能是字面量。作为补偿，这里钉住"断点只能来自文档里写过的那几个" ——
   * 冒出一个 733px 立刻会红，而那通常意味着有人在对着自己的显示器调数字。
   */
  it('媒体查询的断点只能来自文档给过的值', () => {
    const documented = new Set([
      '480px', // 01 §4.2：低于此提示放大窗口
      '720px', // 03 §3.1：窗口高 < 720 时 Hero 降级，保证 Composer 不被挤出首屏
      '760px', // 01 §4.2：侧栏改为抽屉、管理页单列
      '1100px', // 01 §4.2：低于此结果区覆盖对话
    ]);
    const used = [...code.matchAll(/@media[^{]+/g)].flatMap(
      (m) => (m[0].match(/(?<![\w-])(\d+(?:\.\d+)?)px\b/g) ?? []) as string[],
    );
    const undocumented = used.filter((value) => !documented.has(value));
    expect(undocumented, `未登记的断点：${undocumented.join(', ')}`).toEqual([]);
  });

  it('算术必须包在 calc() 里 —— 裸的 `var(--x) * 2` 会让整条声明静默失效', () => {
    // 这条抓的是一个真实写错过的地方：`max-width: var(--space-64) * 10;`。
    // CSS 不报错，只是那条声明整体无效，表现为"这个块怎么撑满了整行"
    const offenders: string[] = [];
    for (const line of code.split('\n')) {
      if (!line.includes('var(--')) continue;
      const withoutCalc = line.replace(/calc\([^)]*\)/g, '');
      if (/var\(--[a-z0-9-]+\)\s*[*/+]/.test(withoutCalc)) offenders.push(line.trim());
    }
    expect(offenders, `这些行的算术没有 calc()：${offenders.join(' | ')}`).toEqual([]);
  });

  it('引用的都是真实存在的 token（拼错的 var 名会静默失效）', () => {
    // 这条是为了抓 `var(--bg-surfce)` 这类拼写错误：CSS 里拼错 var 名不报错，
    // 只会让那条声明整体失效 —— 表现是"某个地方没有背景色"，很难归因
    const referenced = new Set(
      [...code.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1] as string),
    );
    const generated = readFileSync(
      resolve(dirname(fileURLToPath(import.meta.url)), '../../../packages/tokens/src/css.ts'),
      'utf8',
    );
    // 组件自己定义的局部变量（带 --ew- 前缀）不在 token 表里，跳过
    const missing = [...referenced].filter(
      (name) => !name.startsWith('--ew-') && !tokenExists(name, generated),
    );
    expect(missing, `引用了不存在的 token：${missing.join(', ')}`).toEqual([]);
  });
});

/**
 * token 是否存在。
 *
 * `css.ts` 是生成器（token 名来自 `palette.ts` 的键 + 前缀），所以这里做的是
 * "名字的词根在生成器或调色板里出现过"这种宽松检查 —— 严格做法要跑一遍生成，
 * 但那会让这条测试依赖生成器的实现细节。宽松版本足够抓拼写错误。
 */
function tokenExists(name: string, generatorSource: string): boolean {
  const bare = name.slice(2);
  const palette = readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), '../../../packages/tokens/src/palette.ts'),
    'utf8',
  );
  const haystack = `${generatorSource}\n${palette}`;
  // 生成器里 layout / z / space / r / shadow / font 是加前缀拼出来的，逐类核对
  for (const prefix of ['layout-', 'z-', 'space-', 'r-', 'shadow-', 'font-']) {
    if (bare.startsWith(prefix)) {
      const key = bare.slice(prefix.length);
      // kebab → camel（生成器用 kebab() 转过）
      const camel = key.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());
      return (
        haystack.includes(`'${key}'`) ||
        haystack.includes(`${camel}:`) ||
        haystack.includes(`'${camel}'`) ||
        /^\d+$/.test(key) ||
        // font-<name>-size/line/weight
        /^[a-z0-9-]+-(size|line|weight)$/.test(key)
      );
    }
  }
  return haystack.includes(`'${bare}'`) || haystack.includes(`${bare}:`);
}

/*
 * 渲染层**不许 import 服务层包的 barrel**。
 *
 * 2026-09-06 接四个页面时撞到的：`@evowork/policy` 的 index 会带出 `audit.ts`
 * （`node:crypto`）、`@evowork/ingest` 的会带出 `probe.ts`（`node:child_process`）——
 * 渲染进程是浏览器环境，vite 打包时直接失败。
 *
 * **为什么 vite 自己不够**：它只看得见从入口能到达的文件。这四个页面写完之后
 * 一直没被挂进 `app.tsx`，所以它们的 barrel import 从没进过 bundle，
 * 也就一直没报错 —— 直到接上路由那一刻，四个页面一起炸。
 * 源码扫描不看可达性，所以下一个"写好了还没接上"的页面会在写的时候就被拦下。
 *
 * 深路径（`@evowork/policy/profiles.js`）是允许的：那是明确挑一个纯模块。
 */
describe('渲染层不引服务层的 barrel（浏览器环境没有 node 内置模块）', () => {
  const RENDERER = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'src/renderer');
  const SERVICE_PACKAGES = [
    'policy',
    'ingest',
    'artifacts',
    'scheduler',
    'store',
    'kernel-adapter',
  ];

  function sources(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory()
        ? sources(resolve(dir, e.name))
        : /\.tsx?$/.test(e.name)
          ? [resolve(dir, e.name)]
          : [],
    );
  }

  it("没有 `from '@evowork/<服务包>'` 这样的整包导入", () => {
    const hits: string[] = [];
    for (const file of sources(RENDERER)) {
      const text = readFileSync(file, 'utf8');
      for (const pkg of SERVICE_PACKAGES) {
        // 只拦 barrel：`@evowork/policy'` 结尾。`@evowork/policy/profiles.js'` 放行
        const re = new RegExp(`from '@evowork/${pkg}'`, 'g');
        // `import type` 会在编译期被抹掉，不进 bundle —— 它不是问题
        for (const line of text.split('\n')) {
          if (re.test(line) && !line.trimStart().startsWith('import type')) {
            hits.push(`${file.slice(RENDERER.length + 1)}: ${line.trim()}`);
          }
        }
      }
    }
    expect(hits, `渲染层引了服务层 barrel：\n${hits.join('\n')}`).toEqual([]);
  });
});

/*
 * **每个顶层视图的根类都要出现在 `.ew-app >` 的主内容槽规则里。**
 *
 * 外壳用 grid 让通知独立占位，主内容区位于可伸展的第二列、第三行。
 * 漏掉一个的表现是那一页**缩成左上角一小块**，而页面组件自己的样式全是对的 ——
 * 2026-09-06 接四个页面时 `.ew-page` 就是这样：类名是我新造的，CSS 里一条规则都没有。
 *
 * app.css 开头记过同一件事的更严重版本：`.ew-app` 当时整个没有规则，侧边栏塌成一个方块。
 * 这条断言比"每个类都要有规则"窄得多（那样要给 35 个纯语义类挨个开白名单），
 * 但它守的正是**会让整页看起来坏掉**的那一种。
 */
describe('主内容区的每个根类都要参与 .ew-app 的布局', () => {
  const VIEW_ROOTS = [
    'ew-home',
    'ew-task-workspace',
    'ew-page',
    'ew-library',
    'ew-project-detail',
    'ew-audit',
    'ew-vstudio',
  ];

  it('所有视图根都占用可伸展的主内容槽', () => {
    const shell = /\.ew-app\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(shell).toContain('grid-template-columns: auto minmax(0, 1fr)');
    const rule =
      /\.ew-app\s*>[^{]*\{[^}]*grid-column:\s*2[^}]*grid-row:\s*3[^}]*\}/.exec(code)?.[0] ?? '';
    expect(rule, '找不到各顶层视图共用的主内容槽规则').not.toBe('');
    for (const root of VIEW_ROOTS) {
      expect(rule, `${root} 不在 .ew-app > 的规则里 —— 那一页会缩成左上角一小块`).toContain(
        `.${root}`,
      );
    }
  });

  it('`.ew-page` 自己也有规则（撑满高度 + 内部滚动）', () => {
    const rule = /\.ew-page\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(rule).toContain('height: 100%');
    expect(rule).toContain('overflow-y: auto');
  });

  it('审计页自己限高并内部滚动，侧栏底部的用户名和版本不会被裁掉', () => {
    const rule = [...code.matchAll(/\.ew-audit\s*\{([^}]*)\}/g)]
      .map((match) => match[1] ?? '')
      .join('\n');
    expect(rule).toContain('height: 100%');
    expect(rule).toContain('min-height: 0');
    expect(rule).toContain('overflow-y: auto');
    const windows =
      /html\[data-platform='windows'\][\s\S]*?\.ew-app\[data-window-topbar='standalone'\]\s*>\s*\.ew-audit/.exec(
        code,
      )?.[0] ?? '';
    expect(windows, 'Windows 独立顶栏下审计页没有落到主内容行').not.toBe('');
  });
});

describe('新建任务首页的输入框固定在内容列底部', () => {
  it('首页主区吃满剩余高度，标题用弹性空间居中', () => {
    const primaryRule = /\.ew-home-primary\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    const heroRule = /\.ew-home \.ew-hero\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';

    expect(primaryRule, '首页主区没有吃满内容列，Composer 无法落到底部').toContain('flex: 1');
    expect(heroRule, '标题上下没有弹性留白，Composer 会跟着标题停在页面中部').toContain(
      'margin-block: auto',
    );
  });
});

describe('Composer 折叠态按内容收紧', () => {
  it('外壳有 44 的最小外高，工具行仍随内容收紧', () => {
    const shellRule = /\.ew-composer-shell\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(shellRule).toContain('min-height: var(--layout-composer-min-height)');
    expect(shellRule).toContain('max-height: var(--layout-composer-max-height)');
    expect(shellRule).toContain('border-radius: var(--r-composer)');
  });
});

/*
 * 用户菜单包在定位锚点里、「任务」行包在 Popover 锚点里，都不再是 sidebar-nav
 * 的直接 flex 子项。按钮默认按内容收缩，选中灰就只盖住文字那一半 ——
 * 用户看到的是主区已经换页、侧边栏高亮却是半截胶囊。
 * jsdom 量不出布局，所以钉在 CSS 上。
 */
describe('侧边栏选中行铺满整行（01 §5.3 / §5.5）', () => {
  it('NavItem 自己拉满宽度，不依赖父级 flex stretch', () => {
    const rule = /\.ew-nav-item\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(rule).toContain('width: 100%');
    expect(rule).toContain('box-sizing: border-box');
  });

  it('用户菜单有定位锚点，浮层不会脱离侧栏', () => {
    const rule = /\.ew-user-menu-anchor\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(rule).toContain('position: relative');
    expect(rule).toContain('display: block');
  });

  it('任务行同样拉满，选中灰不会停在标题那一半', () => {
    const item = /\.ew-task-item\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(item).toContain('width: 100%');
    expect(item).toContain('box-sizing: border-box');
    const anchor = /\.ew-task-row-anchor\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(anchor).toContain('display: flex');
    expect(anchor).toContain('flex-direction: column');
    expect(anchor).toContain('width: 100%');
  });

  it('任务标题明确靠左，不继承 button 的居中对齐', () => {
    const main = /\.ew-task-item-main\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(main).toContain('text-align: left');
    const title = /\.ew-task-item-title\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(title).toContain('text-align: left');
  });
});

describe('macOS 标题栏给交通灯留位（01 §3.2）', () => {
  it('只在 macOS 标记下插入固定占位，品牌名不会压到三颗交通灯上', () => {
    const rule =
      /html\[data-platform='macos'\]\s+\.ew-sidebar-titlebar::before\s*\{([^}]*)\}/.exec(
        code,
      )?.[1] ?? '';
    expect(rule).toContain("content: ''");
    expect(rule).toContain('flex: none');
    expect(rule).toContain('width: var(--space-40)');
  });

  it('任务顶栏是窗口拖拽区，按钮自己改回可点', () => {
    const bar = /\.ew-title-bar\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(bar).toContain('-webkit-app-region: drag');
    const buttons = /\.ew-title-bar button\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(buttons).toContain('-webkit-app-region: no-drag');
  });

  it('空白首页顶部同样是窗口拖拽区，且不会把内容列撑出一屏', () => {
    const titlebar = /\.ew-home-titlebar\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(titlebar).toContain('height: var(--layout-title-bar-height)');
    expect(titlebar).toContain('-webkit-app-region: drag');

    const content = /\.ew-home\s*>\s*\.ew-content-column\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(content).toContain('flex: 1');
    expect(content).toContain('min-height: 0');
    expect(content).not.toContain('min-height: 100%');
  });

  it('Windows 一体化顶栏与右侧窗口控制区留白已声明（01 §3.2）', () => {
    const winBrand =
      /html\[data-platform='windows'\]\s+\.ew-sidebar-brand\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(winBrand).toContain('height: var(--layout-window-overlay-height)');
    expect(winBrand).toContain('-webkit-app-region: drag');

    const winTopbar =
      /html\[data-platform='windows'\]\s+\.ew-app\s*>\s*\.ew-window-topbar\s*\{([^}]*)\}/.exec(
        code,
      )?.[1] ?? '';
    expect(winTopbar).toContain('height: var(--layout-window-overlay-height)');
    expect(winTopbar).toContain('-webkit-app-region: drag');

    const inlineTitleBar =
      /html\[data-platform='windows'\]\s+\.ew-app\[data-window-topbar='inline'\]\s+\.ew-title-bar\s*\{([^}]*)\}/.exec(
        code,
      )?.[1] ?? '';
    expect(inlineTitleBar).toContain(
      'padding-right: calc(var(--layout-window-controls-width) + var(--space-12))',
    );

    const restoreButtons =
      /html\[data-platform='windows'\]\s+\.ew-sidebar-restore button\s*\{([^}]*)\}/.exec(
        code,
      )?.[1] ?? '';
    expect(restoreButtons).toContain('-webkit-app-region: no-drag');
    const collapsedTopbar =
      /html\[data-platform='windows'\]\s+\.ew-app\[data-sidebar-collapsed='true'\]\s*>\s*\.ew-window-topbar\s*\{([^}]*)\}/.exec(
        code,
      )?.[1] ?? '';
    expect(collapsedTopbar).toContain('margin-left: var(--layout-collapsed-toolbar-reserve)');
  });

  it('通知浮在标题栏下方，不占网格行把任务标题顶下去', () => {
    const stack = /\.ew-toast-stack\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(stack).toContain('position: absolute');
    expect(stack).toContain('top: calc(var(--layout-title-bar-height) + var(--space-8))');
    const inline =
      /html\[data-platform='windows'\]\s+\.ew-app\[data-window-topbar='inline'\]\s*>\s*\.ew-toast-stack\s*\{([^}]*)\}/.exec(
        code,
      )?.[1] ?? '';
    expect(inline).toContain('top: calc(var(--layout-window-overlay-height) + var(--space-8))');
  });
});

/*
 * 中文在横向 flex 里的 min-content 是一字宽。标签 `flex: 1` 吃掉整行之后，
 * 右侧的说明 / 禁用原因 / 附件名会按字折成一列，叠在标签上 ——
 * 「更多」菜单、「权限」下拉、账号页 Banner 都是这个。jsdom 量不出布局，钉在 CSS。
 */
describe('中文在横向 flex 里不会按字折成一列', () => {
  it('Popover 用窗口坐标定位，并按可用空间向上/向下翻转', () => {
    const rule = /\.ew-popover\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(rule).toContain('position: fixed');
    expect(rule).toContain('top: var(--ew-popover-anchor-y)');
    expect(rule).toContain('left: var(--ew-popover-left)');
    const top = /\.ew-popover\[data-side='top'\]\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(top).toContain('transform: translateY(-100%)');
  });

  it('Popover 内容在可视区域内限高滚动，菜单再长也不会丢掉末尾项', () => {
    const rule = /\.ew-popover\s*>\s*\*\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(rule).toContain('max-height: var(--ew-popover-available-height)');
    expect(rule).toContain('overflow-y: auto');
  });

  it('设置页显式 row，不被 .ew-page 的 column 盖掉（11 §4.4 两栏）', () => {
    const rules = [...code.matchAll(/\.ew-settings\s*\{([^}]*)\}/g)].map((match) => match[1]);
    expect(rules.some((rule) => rule?.includes('flex-direction: row'))).toBe(true);
  });

  it('Banner 拉满内容列，正文 min-width: 0 —— 否则 margin:auto 缩成一颗居中胶囊', () => {
    const banner = /\.ew-banner\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(banner).toContain('width: 100%');
    const text = /\.ew-banner-text\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(text).toContain('min-width: 0');
  });

  it('禁用原因自己能折行，不作为横向 flex 兄弟被挤成一字宽', () => {
    const reason = /\.ew-menu-reason\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(reason).toContain('min-width: 0');
    expect(reason).toContain('overflow-wrap: break-word');
  });

  it('附件名省略号，不跟尺寸/移除按钮抢宽度', () => {
    const rule = /\.ew-attachment-name\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(rule).toContain('min-width: 0');
    expect(rule).toContain('text-overflow: ellipsis');
  });

  it('「工作空间之外」不收缩 —— 它是路径旁边的警告，缩成一列字等于没写', () => {
    const rule = /\.ew-changed-file-outside\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(rule).toContain('flex-shrink: 0');
  });

  it('Composer 底栏的下拉标签单行省略，不按字折', () => {
    const rule = /\.ew-inline-select-label\s*\{([^}]*)\}/.exec(code)?.[1] ?? '';
    expect(rule).toContain('white-space: nowrap');
    expect(rule).toContain('min-width: 0');
  });
});
