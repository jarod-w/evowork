export type Change = {
  id: string;
  created_at: string;
  action: string;
  actor: string;
  before_values: Record<string, unknown>;
  after_values: Record<string, unknown>;
};
export function Audit({ events }: { events: Change[] }) {
  return (
    <section className="card">
      <h2>操作日志</h2>
      <table>
        <thead>
          <tr>
            <th>时间</th>
            <th>操作人</th>
            <th>操作内容</th>
            <th>变更详情</th>
          </tr>
        </thead>
        <tbody>
          {events.map((e) => (
            <tr key={e.id}>
              <td>{new Date(e.created_at).toLocaleString()}</td>
              <td>{e.actor}</td>
              <td>{e.action}</td>
              <td>
                <details>
                  <summary>查看变更</summary>
                  {[
                    ...new Set([...Object.keys(e.before_values), ...Object.keys(e.after_values)]),
                  ].map((k) => (
                    <p key={k}>
                      <b>{k}</b>
                      <br />
                      {JSON.stringify(e.before_values[k]) ?? '—'} →{' '}
                      {JSON.stringify(e.after_values[k]) ?? '—'}
                    </p>
                  ))}
                </details>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {!events.length && <p>暂无操作记录</p>}
    </section>
  );
}
