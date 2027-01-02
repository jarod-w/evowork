/**
 * 把 token 变成 CSS 变量。
 *
 * 生成而不是手写 `.css`，是为了让**只有一份数值**：手写一份 CSS 加一份 TS 常量，
 * 两份一定会分叉，而分叉的表现是"某个组件的颜色跟别的差一点"——没人会去查为什么。
 *
 * 三层覆盖（01 §4.2 / §8.3）：
 *   `:root`（浅色）
 *   → `prefers-contrast: more` / `[data-contrast=high]`（只覆盖三个边框 token）
 *
 * 暗色值在 palette 的 DARK_* 里，**不写进这份 CSS**（C7）。
 */
import {
  FONT_STACK,
  LAYOUT,
  LIGHT_HIGH_CONTRAST_BORDERS,
  LIGHT_NEUTRAL,
  LIGHT_SEMANTIC,
  MOTION,
  RADIUS,
  SHADOW,
  SPACE,
  TYPE,
  Z,
} from './palette.js';

function block(entries: Readonly<Record<string, string | number>>, prefix = ''): string {
  return Object.entries(entries)
    .map(
      ([key, value]) => `  --${prefix}${key}: ${typeof value === 'number' ? `${value}px` : value};`,
    )
    .join('\n');
}

export function toCssVariables(): string {
  const spacing = Object.fromEntries(SPACE.map((n) => [`space-${n}`, n]));
  const radius = Object.fromEntries(
    Object.entries(RADIUS).map(([k, v]) => [`r-${k}`, v === 999 ? '999px' : v]),
  );
  const shadow = Object.fromEntries(Object.entries(SHADOW).map(([k, v]) => [`shadow-${k}`, v]));
  const type = Object.fromEntries(
    Object.entries(TYPE).flatMap(([name, spec]) => [
      [`font-${name}-size`, spec.size],
      [`font-${name}-line`, spec.line],
      [`font-${name}-weight`, String(spec.weight)],
    ]),
  );
  const layout = Object.fromEntries(
    Object.entries(LAYOUT).map(([k, v]) => [`layout-${kebab(k)}`, v]),
  );
  const zIndex = Object.fromEntries(
    Object.entries(Z).map(([k, v]) => [`z-${kebab(k)}`, String(v)]),
  );

  return `/* 由 packages/tokens 生成，不要手改。数值真源是 docs/design/01-ui-design-system.md §2。 */
:root {
  color-scheme: light;
  --psi-blue: #91acd5;
  --psi-mint: #57b59c;
  --psi-amber: #e2b571;
  --psi-violet: #a592c6;
  --company-nav: #10392f;
  --company-active: #206f5b;
  --company-brand: #10775b;
  --company-brand-hover: #0c5d47;
  --company-ink: #172e27;
  --company-muted: #587069;
  --company-edge: #e1e9e5;
  --company-bg: #f4f7f6;
  --company-tint: #e5f4ed;
  --company-nav-ink: #eef6f3;
  --company-nav-muted: rgba(255, 255, 255, 0.78);
  --company-nav-hover: rgba(255, 255, 255, 0.09);
  --company-nav-border: rgba(255, 255, 255, 0.1);
  --company-surface-hover: #f8faf9;
  --company-warn-surface: #fffcf9;
  --company-danger-row: #fff6f5;
  --company-sidebar: 224px;
  --company-desktop-sidebar: 207px;
  --company-header: 58px;
  --company-desktop-header: 58px;
  --ops-nav: #181c22;
  --ops-active: #2c3340;
  --ops-ink: #e5e7eb;
  --ops-muted: #9ca3af;
  --ops-banner-bg: #fef3c7;
  --ops-banner-border: #f59e0b;
  --ops-banner-text: #92400e;
  --ops-badge-bg: rgba(245, 158, 11, 0.14);
  --ops-badge-border: rgba(245, 158, 11, 0.35);
  --ops-badge-ink: #fcd34d;
  --auth-brand-start: #0d2f27;
  --auth-brand-mid: #10392f;
  --auth-brand-end: #165442;
  --auth-brand-ink: #edf7f3;
  --auth-brand-muted: rgba(237, 247, 243, 0.78);

${block(LIGHT_NEUTRAL)}

${block(LIGHT_SEMANTIC)}

${block(spacing)}
${block(radius)}
${block(shadow)}
${block(type)}
${block(layout)}
${block(zIndex)}
${block(MOTION)}
  --font-cjk: ${FONT_STACK.cjk};
  --font-mono: ${FONT_STACK.mono};
}

/* 高对比模式：**只覆盖边框 token**，不改布局、圆角、字号（01 §8.3） */
@media (prefers-contrast: more) {
  :root:not([data-contrast='normal']) {
${block(LIGHT_HIGH_CONTRAST_BORDERS)}
    --company-edge: #7c8f89;
  }
}

:root[data-contrast='high'] {
${block(LIGHT_HIGH_CONTRAST_BORDERS)}
  --company-edge: #7c8f89;
}

/* prefers-reduced-motion 下动效归零并保留最终态（01 §2.7） */
@media (prefers-reduced-motion: reduce) {
  :root {
    --dur-fast: 0ms;
    --dur-base: 0ms;
    --dur-slow: 0ms;
  }
}
`;
}

function kebab(value: string): string {
  return value.replace(/([a-z0-9])([A-Z])/g, '$1-$2').toLowerCase();
}

export const TOKENS_CSS = toCssVariables();
