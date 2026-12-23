/**
 * Phase 2 首批示例表单技能模板（28 篇 §6.2 / M-Q9）。
 *
 * 表单模板归属技能声明（M-Q4），企业通过插件中心分发同类 `forms/*.form.json`。
 * 此处提供两套标准样板（差旅报销单、供应商名片入库）与统一的 JSON 解析校验函数，
 * 供桌面技能加载器与手机端测试共用（零 `node:*` / 零 `Buffer`，Hermes 安全）。
 */
import type {
  FormFieldSpec,
  FormFieldType,
  FormTargetSpec,
  FormValidationRule,
  SkillFormTemplate,
} from './types.js';

export const SAMPLE_TRAVEL_EXPENSE_FORM: SkillFormTemplate = Object.freeze<SkillFormTemplate>({
  id: 'travel-expense-v1',
  title: '差旅报销单',
  skillId: 'finance-reimbursement-helper',
  skillTitle: '财务报销助手',
  fields: [
    { key: 'invoice_type', label: '票据类型', type: 'string', required: false, allowInfer: false },
    { key: 'invoice_date', label: '开票日期', type: 'date', required: true, allowInfer: false },
    { key: 'seller', label: '销售方', type: 'string', required: true, allowInfer: false },
    {
      key: 'invoice_no',
      label: '发票号码',
      type: 'string',
      required: true,
      allowInfer: false,
      monospace: true,
    },
    {
      key: 'amount_excl_tax',
      label: '金额（不含税）',
      type: 'decimal',
      required: false,
      allowInfer: false,
      monospace: true,
    },
    {
      key: 'tax_amount',
      label: '税额',
      type: 'decimal',
      required: false,
      allowInfer: false,
      monospace: true,
    },
    {
      key: 'total_amount',
      label: '价税合计',
      type: 'decimal',
      required: true,
      allowInfer: false,
      monospace: true,
    },
    {
      key: 'category',
      label: '费用类别',
      type: 'enum',
      options: ['住宿费', '交通费', '餐饮费', '办公用品'],
      required: false,
      allowInfer: true,
    },
    { key: 'reason', label: '出差事由', type: 'string', required: true, allowInfer: false },
  ],
  validations: [
    {
      id: 'sum-check',
      kind: 'sum_equals',
      addends: ['amount_excl_tax', 'tax_amount'],
      total: 'total_amount',
      message: '金额 + 税额 必须等于价税合计',
    },
    {
      id: 'date-window',
      kind: 'date_within_days',
      field: 'invoice_date',
      maxDaysAgo: 90,
      message: '开票日期需在 90 天报销期限内',
    },
  ],
  target: {
    kind: 'spreadsheet_append',
    path: '~/财务/报销台账.xlsx',
    sheet: '明细',
  },
});

export const SAMPLE_SUPPLIER_CARD_FORM: SkillFormTemplate = Object.freeze<SkillFormTemplate>({
  id: 'supplier-card-v1',
  title: '供应商名片入库',
  skillId: 'procurement-supplier-helper',
  skillTitle: '供应商管理助手',
  fields: [
    { key: 'company', label: '公司名称', type: 'string', required: true, allowInfer: false },
    { key: 'contact_name', label: '联系人', type: 'string', required: true, allowInfer: false },
    { key: 'title', label: '职位', type: 'string', required: false, allowInfer: false },
    {
      key: 'phone',
      label: '手机号',
      type: 'string',
      required: true,
      allowInfer: false,
      monospace: true,
    },
    { key: 'email', label: '邮箱', type: 'string', required: false, allowInfer: false },
    {
      key: 'category',
      label: '供应品类',
      type: 'enum',
      options: ['金属结构件', '电子元器件', '包装耗材', '物流服务', '其他'],
      required: false,
      allowInfer: true,
    },
  ],
  validations: [
    {
      id: 'phone-format',
      kind: 'regex',
      field: 'phone',
      pattern: '^[+0-9\\-\\s]{7,20}$',
      message: '联系电话格式不正确',
    },
  ],
  target: {
    kind: 'spreadsheet_append',
    path: '~/采购/供应商名录.xlsx',
    sheet: '联系人',
  },
});

export const BUILTIN_SAMPLE_FORMS: readonly SkillFormTemplate[] = Object.freeze([
  SAMPLE_TRAVEL_EXPENSE_FORM,
  SAMPLE_SUPPLIER_CARD_FORM,
]);

const FIELD_TYPES: readonly FormFieldType[] = ['string', 'date', 'decimal', 'integer', 'enum'];

/**
 * 校验并解析技能目录中的 `forms/*.form.json`。
 */
export function parseSkillFormTemplate(input: unknown): SkillFormTemplate | undefined {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const r = input as Record<string, unknown>;
  if (
    typeof r.id !== 'string' ||
    r.id.trim().length === 0 ||
    typeof r.title !== 'string' ||
    r.title.trim().length === 0 ||
    typeof r.skillId !== 'string' ||
    typeof r.skillTitle !== 'string' ||
    !Array.isArray(r.fields) ||
    r.fields.length === 0 ||
    !Array.isArray(r.validations) ||
    r.target === null ||
    typeof r.target !== 'object'
  ) {
    return undefined;
  }

  const fields: FormFieldSpec[] = [];
  for (const rawField of r.fields) {
    if (rawField === null || typeof rawField !== 'object' || Array.isArray(rawField)) {
      return undefined;
    }
    const f = rawField as Record<string, unknown>;
    if (
      typeof f.key !== 'string' ||
      typeof f.label !== 'string' ||
      !FIELD_TYPES.includes(f.type as FormFieldType) ||
      typeof f.required !== 'boolean' ||
      typeof f.allowInfer !== 'boolean'
    ) {
      return undefined;
    }
    const options =
      Array.isArray(f.options) && f.options.every((o) => typeof o === 'string')
        ? (f.options as string[])
        : undefined;
    fields.push({
      key: f.key,
      label: f.label,
      type: f.type as FormFieldType,
      required: f.required,
      allowInfer: f.allowInfer,
      ...(options ? { options } : {}),
      ...(typeof f.monospace === 'boolean' ? { monospace: f.monospace } : {}),
    });
  }

  const validations: FormValidationRule[] = [];
  for (const rawRule of r.validations) {
    if (rawRule === null || typeof rawRule !== 'object' || Array.isArray(rawRule)) {
      return undefined;
    }
    const v = rawRule as Record<string, unknown>;
    if (typeof v.id !== 'string' || typeof v.message !== 'string') return undefined;
    if (
      v.kind === 'sum_equals' &&
      Array.isArray(v.addends) &&
      v.addends.every((a) => typeof a === 'string') &&
      typeof v.total === 'string'
    ) {
      validations.push({
        id: v.id,
        kind: 'sum_equals',
        addends: v.addends as string[],
        total: v.total,
        ...(typeof v.tolerance === 'number' ? { tolerance: v.tolerance } : {}),
        message: v.message,
      });
    } else if (
      v.kind === 'date_within_days' &&
      typeof v.field === 'string' &&
      typeof v.maxDaysAgo === 'number'
    ) {
      validations.push({
        id: v.id,
        kind: 'date_within_days',
        field: v.field,
        maxDaysAgo: v.maxDaysAgo,
        ...(typeof v.allowFuture === 'boolean' ? { allowFuture: v.allowFuture } : {}),
        message: v.message,
      });
    } else if (v.kind === 'regex' && typeof v.field === 'string' && typeof v.pattern === 'string') {
      validations.push({
        id: v.id,
        kind: 'regex',
        field: v.field,
        pattern: v.pattern,
        message: v.message,
      });
    } else {
      return undefined;
    }
  }

  const t = r.target as Record<string, unknown>;
  if (t.kind !== 'spreadsheet_append' && t.kind !== 'connector_write') return undefined;
  const target: FormTargetSpec = {
    kind: t.kind,
    ...(typeof t.path === 'string' ? { path: t.path } : {}),
    ...(typeof t.sheet === 'string' ? { sheet: t.sheet } : {}),
    ...(typeof t.connectorId === 'string' ? { connectorId: t.connectorId } : {}),
    ...(typeof t.action === 'string' ? { action: t.action } : {}),
  };

  return {
    id: r.id,
    title: r.title,
    skillId: r.skillId,
    skillTitle: r.skillTitle,
    fields,
    validations,
    target,
  };
}
