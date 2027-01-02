import { expect, it } from 'vitest';
import { previewRows } from '../src/invitations.js';
it('手机号批量预览按规范化号码去重，拒绝残缺姓名、错号和多余列', () => {
  expect(
    previewRows(
      '甲,13900000001\n乙，+86 139-0000-0001\n,13900000003\n丁,123\n丙,13900000002,other',
    ).map((r) => r.issue),
  ).toEqual(['', '重复，跳过', '格式有误', '格式有误', '格式有误']);
});
