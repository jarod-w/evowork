export const dataKinds = [
  '公开产品资料',
  '普通办公文件',
  '采购合同',
  '成本明细',
  '薪酬资料',
] as const;
export const destinations = ['云端模型', '本地模型', '对外发送'] as const;
export const restrictions = ['允许', '审批或脱敏', '禁止'] as const;
export const executionLabels = {
  cloud: '允许向云端模型提供原文',
  export: '允许导出含内部成本的文件',
  send: '允许发起对外发送审批',
  erp: '允许提交 ERP 写入申请',
};
export type ExecutionPolicy = {
  matrix: number[][];
  switches: Record<keyof typeof executionLabels, boolean>;
};
export const initialPolicy: ExecutionPolicy = {
  matrix: [
    [0, 0, 1],
    [1, 0, 1],
    [1, 0, 1],
    [2, 1, 2],
    [2, 1, 2],
  ],
  switches: { cloud: false, export: false, send: false, erp: false },
};
export function restriction(p: ExecutionPolicy, kind: number, destination: number) {
  const level = p.matrix[kind]?.[destination] ?? 2;
  if (destination === 2 && !p.switches.send) return 2;
  if (destination === 0 && !p.switches.cloud) return Math.max(1, level);
  return level;
}
