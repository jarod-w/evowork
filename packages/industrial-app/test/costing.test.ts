import { expect, it } from 'vitest';
import { allocateIssueCost } from '../src/index.js';
const first = { id: 'L1', remainingQty: '10', remainingCostFen: 10000n, receivedAtMs: 1 };
const second = {
  id: 'L2',
  remainingQty: '10',
  remainingCostFen: 14000n,
  receivedAtMs: 2,
  expiryDate: '2027-03-01',
};
it('两批各 10 件，单价 10 元、14 元。发 12 件，移动平均 144 元，FIFO 128 元，FEFO 160 元', () => {
  const layers = [second, first];
  expect(allocateIssueCost('fifo', layers, '12')).toEqual({
    totalCostFen: 12800n,
    allocations: [
      { layerId: 'L1', qty: '10', costFen: 10000n },
      { layerId: 'L2', qty: '2', costFen: 2800n },
    ],
  });
  expect(allocateIssueCost('fefo', layers, '12').totalCostFen).toBe(16000n);
  expect(
    allocateIssueCost(
      'moving_weighted_avg',
      [{ ...first, remainingQty: '20', remainingCostFen: 24000n }],
      '12',
    ).totalCostFen,
  ).toBe(14400n);
  expect(layers[0]?.remainingQty).toBe('10');
});
it('最后一笔出清倒挤尾差，超量拒绝，不能重复用同一层', () => {
  const layer = { ...first, remainingQty: '3', remainingCostFen: 100n };
  const partial = allocateIssueCost('fifo', [layer], '1');
  expect(partial.totalCostFen).toBe(33n);
  const rest = {
    ...layer,
    remainingQty: '2',
    remainingCostFen: layer.remainingCostFen - partial.totalCostFen,
  };
  expect(allocateIssueCost('fifo', [rest], '2').totalCostFen).toBe(67n);
  expect(() => allocateIssueCost('fifo', [layer], '4')).toThrow();
  expect(() => allocateIssueCost('fifo', [layer, layer], '2')).toThrow();
});
