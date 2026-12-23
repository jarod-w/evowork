/**
 * 手机端语义色板与排版令牌（复用 `@evowork/tokens` 浅色/深色基线，对齐 01 与 28 篇）。
 */
import { DARK_NEUTRAL, DARK_SEMANTIC, LIGHT_NEUTRAL, LIGHT_SEMANTIC } from '@evowork/tokens';

export interface MobileTheme {
  readonly kind: 'light' | 'dark';
  readonly bg: string;
  readonly surface: string;
  readonly surfaceSubtle: string;
  readonly border: string;
  readonly textPrimary: string;
  readonly textSecondary: string;
  readonly textMuted: string;
  readonly accent: string;
  readonly onAccent: string;
  readonly success: string;
  readonly warning: string;
  readonly danger: string;
}

export const MOBILE_LIGHT_THEME: MobileTheme = Object.freeze({
  kind: 'light',
  bg: LIGHT_NEUTRAL['bg-app'],
  surface: LIGHT_NEUTRAL['bg-surface'],
  surfaceSubtle: LIGHT_NEUTRAL['bg-sunken'],
  border: LIGHT_NEUTRAL['border-default'],
  textPrimary: LIGHT_NEUTRAL['text-primary'],
  textSecondary: LIGHT_NEUTRAL['text-secondary'],
  textMuted: LIGHT_NEUTRAL['text-tertiary'],
  accent: LIGHT_SEMANTIC.accent,
  onAccent: LIGHT_NEUTRAL['text-inverse'],
  success: LIGHT_SEMANTIC.success,
  warning: LIGHT_SEMANTIC.warning,
  danger: LIGHT_SEMANTIC.danger,
});

export const MOBILE_DARK_THEME: MobileTheme = Object.freeze({
  kind: 'dark',
  bg: DARK_NEUTRAL['bg-app'],
  surface: DARK_NEUTRAL['bg-surface'],
  surfaceSubtle: DARK_NEUTRAL['bg-sunken'],
  border: DARK_NEUTRAL['border-default'],
  textPrimary: DARK_NEUTRAL['text-primary'],
  textSecondary: DARK_NEUTRAL['text-secondary'],
  textMuted: DARK_NEUTRAL['text-tertiary'],
  accent: DARK_SEMANTIC.accent,
  onAccent: DARK_NEUTRAL['text-inverse'],
  success: DARK_SEMANTIC.success,
  warning: DARK_SEMANTIC.warning,
  danger: DARK_SEMANTIC.danger,
});
