import { useEffect, useState } from 'react';
import { api } from './api.js';
const methods = {
  moving_weighted_avg: '移动加权平均',
  period_weighted_avg: '月末一次加权',
  specific_id: '个别计价（批次 / 工单）',
  fifo: '先进先出',
  fefo: '近效期先出',
};
type Settings = {
  period: string;
  operate: boolean;
  locked: boolean;
  deductible: boolean;
  policies: { category: string; method: keyof typeof methods; locked: boolean }[];
};
async function call(input?: object) {
  const res = await api<{ settings?: Settings }>('/biz/v1/costing', {
    method: 'POST',
    body: JSON.stringify({
      source: 'ui',
      op: input ? 'policy' : 'book_settings',
      input: input ?? {},
      key: crypto.randomUUID(),
    }),
  });
  if (!res.ok) throw new Error(typeof res.error === 'string' ? res.error : res.error.message);
  return res.data.settings;
}
export function Costing() {
  const [data, set] = useState<Settings>(),
    [error, fail] = useState(''),
    [busy, lock] = useState(false),
    [category, choose] = useState(''),
    [notice, saved] = useState('');
  useEffect(() => {
    let active = true;
    void call().then(
      (v) => {
        if (active) set(v);
      },
      (e) => {
        if (active) fail(e.message);
      },
    );
    return () => {
      active = false;
    };
  }, []);
  const policy = data?.policies.find((p) => p.category === category);
  return (
    <section className="card">
      <h3>存货计价与进项税 · {data?.period}</h3>
      {error && <p role="alert">{error}</p>}
      {data && (
        <form
          key={JSON.stringify(data)}
          onSubmit={async (e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            lock(true);
            fail('');
            saved('');
            try {
              await call({
                ...(category ? { category } : {}),
                method: f.get('method'),
                ...(!category && !data.locked ? { deductible: f.get('tax') === 'yes' } : {}),
              });
              set(await call());
              saved('计价设置已保存');
            } catch (err) {
              fail((err as Error).message);
            } finally {
              lock(false);
            }
          }}
        >
          <div className="fields">
            <label>
              物料大类
              <input
                placeholder="留空为公司默认"
                list="cost-categories"
                value={category}
                onChange={(e) => {
                  choose(e.target.value);
                  saved('');
                }}
              />
              <datalist id="cost-categories">
                {data.policies
                  .filter((p) => p.category)
                  .map((p) => (
                    <option key={p.category}>{p.category}</option>
                  ))}
              </datalist>
            </label>
            <label>
              计价方法
              <select
                key={category}
                name="method"
                disabled={policy?.locked}
                defaultValue={
                  policy?.method ??
                  data.policies.find((p) => !p.category)?.method ??
                  'moving_weighted_avg'
                }
              >
                {Object.entries(methods).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              公司进项税
              <select
                name="tax"
                disabled={data.locked || !!category}
                defaultValue={data.deductible ? 'yes' : 'no'}
              >
                <option value="yes">可抵扣</option>
                <option value="no">计入存货成本</option>
              </select>
            </label>
          </div>
          <p>大类首次出库后，本年度计价方法锁定。首次采购入库后锁定进项税口径。</p>
          <button className="primary" disabled={!data.operate || busy || policy?.locked}>
            {policy?.locked ? '本年度已锁定' : '保存计价设置'}
          </button>{' '}
          {notice}
        </form>
      )}
    </section>
  );
}
