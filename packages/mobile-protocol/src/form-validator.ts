/**
 * 拍照填表确定性本地校验器（28 篇 §6.3 / M-Q4）。
 *
 * 手机端与桌面端共用同一份纯函数校验逻辑：
 *   1. 任何 `needs_review` 字段或空必填项都必须阻断提交；
 *   2. 金额合计、开票日期窗口、格式正则按技能声明的规则独立校验，不信任模型文本声明。
 */
import type { ExtractedFormField, FormValidationIssue, SkillFormTemplate } from './types.js';

export interface FormValidationResult {
  readonly canSubmit: boolean;
  readonly blockingCount: number;
  readonly issues: readonly FormValidationIssue[];
}

export function validateExtractedForm(
  template: SkillFormTemplate,
  fields: readonly ExtractedFormField[],
  nowDate: Date = new Date(),
): FormValidationResult {
  const byKey = new Map<string, ExtractedFormField>();
  for (const field of fields) byKey.set(field.key, field);

  const issues: FormValidationIssue[] = [];
  let blockingCount = 0;

  for (const spec of template.fields) {
    const actual = byKey.get(spec.key);
    const val = actual?.value.trim() ?? '';

    if (actual?.source === 'needs_review') {
      blockingCount += 1;
      issues.push({
        ruleId: `review:${spec.key}`,
        severity: 'error',
        message: `「${spec.label}」识别置信度偏低，请核对原图后确认`,
        fieldKeys: [spec.key],
      });
      continue;
    }

    if (spec.required && (val.length === 0 || actual?.source === 'missing')) {
      blockingCount += 1;
      issues.push({
        ruleId: `required:${spec.key}`,
        severity: 'error',
        message: `必填项「${spec.label}」尚未填写`,
        fieldKeys: [spec.key],
      });
      continue;
    }

    if (val.length === 0) continue;

    if (spec.type === 'decimal' && !/^-?\d+(\.\d+)?$/.test(val)) {
      blockingCount += 1;
      issues.push({
        ruleId: `type:${spec.key}`,
        severity: 'error',
        message: `「${spec.label}」格式应为数字`,
        fieldKeys: [spec.key],
      });
    } else if (spec.type === 'integer' && !/^-?\d+$/.test(val)) {
      blockingCount += 1;
      issues.push({
        ruleId: `type:${spec.key}`,
        severity: 'error',
        message: `「${spec.label}」格式应为整数`,
        fieldKeys: [spec.key],
      });
    } else if (spec.type === 'date' && !isValidIsoDate(val)) {
      blockingCount += 1;
      issues.push({
        ruleId: `type:${spec.key}`,
        severity: 'error',
        message: `「${spec.label}」日期格式应为 YYYY-MM-DD`,
        fieldKeys: [spec.key],
      });
    } else if (spec.type === 'enum' && spec.options && !spec.options.includes(val)) {
      blockingCount += 1;
      issues.push({
        ruleId: `enum:${spec.key}`,
        severity: 'error',
        message: `「${spec.label}」不在可选值范围内`,
        fieldKeys: [spec.key],
      });
    }
  }

  for (const rule of template.validations) {
    if (rule.kind === 'sum_equals') {
      const totalStr = byKey.get(rule.total)?.value.trim() ?? '';
      const addendVals = rule.addends.map((k) => byKey.get(k)?.value.trim() ?? '');
      if (totalStr.length === 0 || addendVals.some((v) => v.length === 0)) continue;
      const totalNum = Number(totalStr);
      const nums = addendVals.map(Number);
      if (!Number.isFinite(totalNum) || nums.some((n) => !Number.isFinite(n))) continue;
      const sum = nums.reduce((acc, n) => acc + n, 0);
      const tol = rule.tolerance ?? 0.005;
      if (Math.abs(sum - totalNum) > tol) {
        blockingCount += 1;
        issues.push({
          ruleId: rule.id,
          severity: 'error',
          message: rule.message,
          fieldKeys: [...rule.addends, rule.total],
        });
      }
    } else if (rule.kind === 'date_within_days') {
      const raw = byKey.get(rule.field)?.value.trim() ?? '';
      if (!isValidIsoDate(raw)) continue;
      const parsed = Date.parse(`${raw}T00:00:00Z`);
      const nowUtcDay = Date.UTC(
        nowDate.getUTCFullYear(),
        nowDate.getUTCMonth(),
        nowDate.getUTCDate(),
      );
      const diffDays = Math.floor((nowUtcDay - parsed) / 86_400_000);
      if (diffDays > rule.maxDaysAgo || (!rule.allowFuture && diffDays < 0)) {
        blockingCount += 1;
        issues.push({
          ruleId: rule.id,
          severity: 'error',
          message: rule.message,
          fieldKeys: [rule.field],
        });
      }
    } else if (rule.kind === 'regex') {
      const raw = byKey.get(rule.field)?.value.trim() ?? '';
      if (raw.length === 0) continue;
      const re = new RegExp(rule.pattern);
      if (!re.test(raw)) {
        blockingCount += 1;
        issues.push({
          ruleId: rule.id,
          severity: 'error',
          message: rule.message,
          fieldKeys: [rule.field],
        });
      }
    }
  }

  return {
    canSubmit: blockingCount === 0,
    blockingCount,
    issues,
  };
}

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parts = value.split('-').map(Number);
  const y = parts[0];
  const m = parts[1];
  const d = parts[2];
  if (y === undefined || m === undefined || d === undefined) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}
