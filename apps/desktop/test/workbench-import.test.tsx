import { render, waitFor } from '@testing-library/react';
import { useLayoutEffect, type ComponentProps } from 'react';
import { expect, it, vi } from 'vitest';
import {
  defaults,
  inventory,
  purchase,
  sales,
  trade,
  type Application,
} from '@evowork/industrial-runtime';
import { Workbench } from '../src/renderer/enterprise-shell/workbench.js';

it('切换台账时，导入控件只在当前应用的档案就绪后显示', async () => {
  const grants = [inventory, sales, purchase];
  const space = {
    profile: {
      industryCode: trade.id,
      manager: true,
      grantedApps: grants.map((appId) => ({ appId, level: 'operate' })),
    },
  } as unknown as ComponentProps<typeof Workbench>['space'];
  const data = {
    grants,
    items: [],
    demand: [],
    docs: [],
    movements: [],
    rules: defaults,
    cost: true,
    manager: true,
    readonly: false,
  };
  const bridge = { ledgerCall: async () => ({ data }) } as unknown as ComponentProps<
    typeof Workbench
  >['bridge'];
  const firstFrames: boolean[] = [];
  const upload = () => document.querySelector('.psi-upload input');
  function View({ app }: { app: Application }) {
    // 在普通 effect 之前检查首次提交，避免随后清空数据掩盖旧控件。
    useLayoutEffect(() => {
      firstFrames.push(!!upload());
    }, [app]);
    return (
      <Workbench
        app={app}
        active={false}
        select={vi.fn()}
        exit={vi.fn()}
        suggest={vi.fn()}
        space={space}
        bridge={bridge}
      >
        {null}
      </Workbench>
    );
  }
  const view = render(<View app={inventory} />);
  for (const app of [sales, purchase] as const) {
    await waitFor(() => expect(upload()).not.toBeNull());
    view.rerender(<View app={app} />);
  }
  await waitFor(() => expect(upload()).not.toBeNull());
  expect(firstFrames).toEqual([false, false, false]);
});
