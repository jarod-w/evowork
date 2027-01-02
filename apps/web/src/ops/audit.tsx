import { useState } from 'react';
import { SlideDrawer } from '@evowork/industrial-ui';
import { exportCsvFile } from './csv.js';

export type Change = {
  id: string;
  created_at: string;
  action: string;
  actor: string;
  before_values: Record<string, unknown>;
  after_values: Record<string, unknown>;
};

export function Audit({
  events,
  toolbar,
  filename = 'audit-log.csv',
}: {
  events: Change[];
  toolbar?: React.ReactNode | undefined;
  filename?: string;
}) {
  const [selected, setSelected] = useState<Change | null>(null);
  const [keyword, setKeyword] = useState('');
  const [fromDay, setFromDay] = useState('');
  const [toDay, setToDay] = useState('');

  const q = keyword.trim().toLowerCase();
  const visible = events.filter((e) => {
    if (q && !JSON.stringify(e).toLowerCase().includes(q)) return false;
    const day = e.created_at.slice(0, 10);
    if (fromDay && day < fromDay) return false;
    if (toDay && day > toDay) return false;
    return true;
  });

  const diffKeys = selected
    ? [...new Set([...Object.keys(selected.before_values), ...Object.keys(selected.after_values)])]
    : [];

  return (
    <>
      <section className="card">
        <div className="c-card-hd">
          <h2>操作日志 · {visible.length}</h2>
          <div className="c-row">
            {!toolbar && (
              <input
                className="c-input c-input-sm c-input-inline"
                type="search"
                placeholder="搜索操作人、动作或变更内容"
                aria-label="搜索操作日志"
                value={keyword}
                onChange={(e) => setKeyword(e.target.value)}
              />
            )}
            <input
              className="c-input c-input-sm c-input-inline"
              type="date"
              aria-label="开始日期"
              value={fromDay}
              onChange={(e) => setFromDay(e.target.value)}
            />
            <input
              className="c-input c-input-sm c-input-inline"
              type="date"
              aria-label="结束日期"
              value={toDay}
              onChange={(e) => setToDay(e.target.value)}
            />
            {toolbar}
            <button
              type="button"
              className="c-btn c-btn-sm"
              disabled={!visible.length}
              onClick={() =>
                exportCsvFile(
                  filename,
                  ['时间', '操作人', '操作内容', '变更前', '变更后'],
                  visible.map((e) => [
                    new Date(e.created_at).toISOString(),
                    e.actor,
                    e.action,
                    JSON.stringify(e.before_values),
                    JSON.stringify(e.after_values),
                  ]),
                )
              }
            >
              导出 CSV
            </button>
          </div>
        </div>
        {!visible.length ? (
          <div className="c-empty">暂无操作记录</div>
        ) : (
          <div className="c-table-wrap">
            <table className="c-table">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>操作人</th>
                  <th>操作内容</th>
                  <th className="c-ta-c">变更详情</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((e) => (
                  <tr key={e.id}>
                    <td className="c-mono">{new Date(e.created_at).toLocaleString('zh-CN')}</td>
                    <td>{e.actor}</td>
                    <td>{e.action}</td>
                    <td className="c-ta-c">
                      <button
                        type="button"
                        className="c-btn c-btn-sm"
                        onClick={() => setSelected(e)}
                      >
                        查看变更
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <SlideDrawer
        open={selected !== null}
        title="操作变更详情"
        onClose={() => setSelected(null)}
        footer={
          <button type="button" className="c-btn" onClick={() => setSelected(null)}>
            关闭
          </button>
        }
      >
        {selected && (
          <div className="c-stack">
            <div className="c-spread">
              <span className="c-muted">操作人</span>
              <strong>{selected.actor}</strong>
            </div>
            <div className="c-spread">
              <span className="c-muted">操作内容</span>
              <strong>{selected.action}</strong>
            </div>
            <div className="c-spread">
              <span className="c-muted">发生时间</span>
              <span className="c-mono">
                {new Date(selected.created_at).toLocaleString('zh-CN')}
              </span>
            </div>
            <div className="c-divider" />
            {!diffKeys.length ? (
              <div className="c-empty">无字段变更明细</div>
            ) : (
              <div className="c-table-wrap">
                <table className="c-table">
                  <thead>
                    <tr>
                      <th>变更字段</th>
                      <th>变更前</th>
                      <th>变更后</th>
                    </tr>
                  </thead>
                  <tbody>
                    {diffKeys.map((k) => (
                      <tr key={k}>
                        <td className="c-mono">{k}</td>
                        <td className="c-muted">
                          {selected.before_values[k] !== undefined
                            ? JSON.stringify(selected.before_values[k])
                            : '—'}
                        </td>
                        <td>
                          <strong>
                            {selected.after_values[k] !== undefined
                              ? JSON.stringify(selected.after_values[k])
                              : '—'}
                          </strong>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </SlideDrawer>
    </>
  );
}
