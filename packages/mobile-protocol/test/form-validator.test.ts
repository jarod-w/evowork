import { describe, expect, it } from 'vitest';

import {
  validateExtractedForm,
  type ExtractedFormField,
  type SkillFormTemplate,
} from '../src/index.js';

const TRAVEL_EXPENSE_TEMPLATE: SkillFormTemplate = {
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
    },
    { key: 'tax_amount', label: '税额', type: 'decimal', required: false, allowInfer: false },
    { key: 'total_amount', label: '价税合计', type: 'decimal', required: true, allowInfer: false },
    {
      key: 'category',
      label: '费用类别',
      type: 'enum',
      options: ['住宿费', '交通费', '餐饮费'],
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
};

const NOW = new Date('2026-12-23T00:00:00Z');

describe('validateExtractedForm', () => {
  it('blocks submission when needs_review or missing required fields exist', () => {
    const initial: ExtractedFormField[] = [
      { key: 'invoice_type', value: '增值税电子普通发票', source: 'extracted' },
      { key: 'invoice_date', value: '2026-12-18', source: 'extracted' },
      { key: 'seller', value: '上海锦江之星酒店管理有限公司', source: 'extracted' },
      { key: 'invoice_no', value: '24312000000012345?78', source: 'needs_review' },
      { key: 'amount_excl_tax', value: '566.04', source: 'extracted' },
      { key: 'tax_amount', value: '33.96', source: 'extracted' },
      { key: 'total_amount', value: '600.00', source: 'extracted' },
      { key: 'category', value: '住宿费', source: 'inferred' },
      { key: 'reason', value: '', source: 'missing' },
    ];

    const res = validateExtractedForm(TRAVEL_EXPENSE_TEMPLATE, initial, NOW);
    expect(res.canSubmit).toBe(false);
    expect(res.blockingCount).toBe(2);
    expect(res.issues.map((i) => i.ruleId)).toEqual(['review:invoice_no', 'required:reason']);
  });

  it('passes once reviewed and required fields are completed', () => {
    const fixed: ExtractedFormField[] = [
      { key: 'invoice_date', value: '2026-12-18', source: 'extracted' },
      { key: 'seller', value: '上海锦江之星酒店管理有限公司', source: 'extracted' },
      { key: 'invoice_no', value: '24312000000012345678', source: 'extracted' },
      { key: 'amount_excl_tax', value: '566.04', source: 'extracted' },
      { key: 'tax_amount', value: '33.96', source: 'extracted' },
      { key: 'total_amount', value: '600.00', source: 'extracted' },
      { key: 'category', value: '住宿费', source: 'inferred' },
      { key: 'reason', value: '杭州客户现场实施', source: 'extracted' },
    ];

    const res = validateExtractedForm(TRAVEL_EXPENSE_TEMPLATE, fixed, NOW);
    expect(res.canSubmit).toBe(true);
    expect(res.blockingCount).toBe(0);
    expect(res.issues).toHaveLength(0);
  });

  it('catches sum mismatch and out-of-window dates deterministically', () => {
    const bad: ExtractedFormField[] = [
      { key: 'invoice_date', value: '2026-08-01', source: 'extracted' },
      { key: 'seller', value: '测试酒店', source: 'extracted' },
      { key: 'invoice_no', value: '24312000000012345678', source: 'extracted' },
      { key: 'amount_excl_tax', value: '566.04', source: 'extracted' },
      { key: 'tax_amount', value: '33.96', source: 'extracted' },
      { key: 'total_amount', value: '605.00', source: 'extracted' },
      { key: 'category', value: '住宿费', source: 'inferred' },
      { key: 'reason', value: '客户拜访', source: 'extracted' },
    ];

    const res = validateExtractedForm(TRAVEL_EXPENSE_TEMPLATE, bad, NOW);
    expect(res.canSubmit).toBe(false);
    expect(res.issues.map((i) => i.ruleId)).toEqual(['sum-check', 'date-window']);
  });
});
