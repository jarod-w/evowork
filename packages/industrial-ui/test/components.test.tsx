import { cleanup, render, fireEvent, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  InteractiveCalcPanel,
  GrantPreviewDiffTable,
  ApprovalStatusBanner,
  ProfileModeBadge,
} from '../src/index.js';
afterEach(cleanup);
const quote = {
  qty: '150',
  salePrice: '19',
  taxPct: '0',
  marginFloorPct: '15',
  laborUnitCost: '10',
  otherUnitCost: '2',
  riskPct: '10',
  bom: {
    baseQty: '1',
    lines: [{ itemId: 'L02', qtyPerBase: '2' }],
    materials: [
      {
        itemId: 'L02',
        inventoryCost: '2',
        available: '189',
        packSize: '100',
        qtyPrecision: 0,
        ruleLossPct: '3',
      },
    ],
  },
};

it('按输入即时试算，清除无效结果并恢复原单，换版本不复用编辑值', () => {
  const { rerender } = render(<InteractiveCalcPanel revision="A1" initial={quote} />);
  expect(screen.getByText('缺 120')).toBeTruthy();
  expect(screen.getByText(/低于审批线/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/含税单价/), { target: { value: '20' } });
  expect(screen.getByText(/达到审批线/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/损耗率/), { target: { value: '0' } });
  expect(screen.getByText('缺 111')).toBeTruthy();
  fireEvent.change(screen.getByLabelText(/订单数量/), { target: { value: '' } });
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.queryByRole('table')).toBeNull();
  fireEvent.click(screen.getByText('恢复原值'));
  expect(screen.getByText('缺 120')).toBeTruthy();
  rerender(<InteractiveCalcPanel revision="A2" initial={{ ...quote, qty: '50' }} />);
  expect(screen.getByText('充足')).toBeTruthy();
});
it('只展示权限发生变化的成员和成本权限差异', () => {
  const before = { level: 'view', canViewCost: false } as const;
  const change = {
    memberId: 'u',
    appId: 'stock',
    name: '张三',
    department: '仓库',
    appName: '库存',
    before,
    after: before,
  };
  render(
    <GrantPreviewDiffTable
      changes={[
        change,
        { ...change, name: '李四', memberId: 'b', after: { ...before, canViewCost: true } },
      ]}
    />,
  );
  expect(screen.queryByText('张三')).toBeNull();
  expect(screen.getByText(/1 人受影响/)).toBeTruthy();
  expect(screen.getByText(/可看成本/)).toBeTruthy();
});
it('批准和驳回需宿主授权，并且绑定单据版本，等待回执时禁止二次操作', () => {
  const approval = {
    id: 'Q01',
    contentVersion: 4,
    status: 'pending',
    reason: '低于审批线',
  } as const;
  const onDecide = vi.fn();
  const { rerender } = render(<ApprovalStatusBanner approval={approval} />);
  expect(screen.queryByRole('button')).toBeNull();
  rerender(<ApprovalStatusBanner approval={approval} onDecide={onDecide} />);
  fireEvent.click(screen.getByText('批准'));
  expect(onDecide).toHaveBeenCalledWith('Q01', 4, 'approved');
  rerender(<ApprovalStatusBanner approval={approval} onDecide={onDecide} pending />);
  fireEvent.click(screen.getByText('驳回'));
  expect(onDecide).toHaveBeenCalledTimes(1);
  rerender(
    <ApprovalStatusBanner approval={{ ...approval, status: 'superseded' }} onDecide={onDecide} />,
  );
  expect(screen.queryByRole('button')).toBeNull();
});
it('空间归属始终来自宿主，切换期间禁用', () => {
  const onSwitch = vi.fn();
  const { rerender } = render(
    <ProfileModeBadge profile={{ kind: 'personal' }} onSwitch={onSwitch} />,
  );
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByText('个人模式')).toBeTruthy();
  rerender(
    <ProfileModeBadge
      profile={{ kind: 'enterprise', company: '眼镜厂' }}
      onSwitch={onSwitch}
      pending
    />,
  );
  fireEvent.click(screen.getByRole('button'));
  expect(onSwitch).toHaveBeenCalledTimes(1);
  expect(screen.getByText(/眼镜厂/)).toBeTruthy();
});
it('无 BOM 的贸易商品沿用同一面板，省略损耗与备料', () => {
  render(
    <InteractiveCalcPanel
      revision="T1"
      initial={{
        qty: '5',
        salePrice: '11.30',
        taxPct: '13',
        itemCost: '8.5',
        marginFloorPct: '15',
      }}
    />,
  );
  expect(screen.getByLabelText('订单数量（件）')).toBeTruthy();
  expect(screen.queryByLabelText(/损耗率/)).toBeNull();
  expect(screen.getByText(/达到审批线/)).toBeTruthy();
});
