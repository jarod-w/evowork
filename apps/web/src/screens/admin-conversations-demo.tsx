/** 同一套调阅和编辑组件，所有数据及操作记录都只存在于当前页面。 */
import { useState } from 'react';
import { formatTime, type AdminMember, type PublicModel } from '../api.js';
import { Badge, Button, Dialog, Icon } from '../components.js';
import { AdminConversations } from './admin-conversations.js';
import {
  ConversationContext,
  type ConversationSource,
  type Entry,
  type Submission,
} from './conversation-source.js';

interface Sample {
  title: string;
  actor: string;
  thread: string;
  daysAgo: number;
  question: string;
  answer: string;
  final?: string;
  status?: '归档中' | '结果未知' | '已过期';
  skill?: { name: string; goal: string; steps: string[]; output: string };
}

const samples: Sample[] = [
  {
    title: '查询订单与预计送达时间',
    actor: 'lin',
    thread: 'CS-1042',
    daysAgo: 0,
    question: '订单什么时候送达？',
    answer:
      '已核对订单 EW-1042。包裹已到达目的地分拨中心，承运商预计明天 18:00 前送达。该时间为预估值。',
    final: '预计明天 18:00 前送达。需要的话我可以再查物流单号。',
    skill: {
      name: 'delivery-status',
      goal: '在客户询问物流进度时，根据最新物流记录说明预计送达时间和下一步处理方式。',
      steps: [
        '核实订单编号及查询权限。缺少订单号时，请客户补充。',
        '按时间倒序查看物流节点，确认最新状态、更新时间和承运商预计送达时间。',
        '区分预计时间和实际签收时间。没有预计时间时如实说明，不承诺具体时点。',
        '如果超过预计时间仍未送达，提供可行的跟进方式。',
      ],
      output: '用两句话回答，先说明当前状态和预计送达时间，再给出下一步建议。',
    },
  },
  {
    title: '整理项目周报',
    actor: 'chen',
    thread: 'PM-2186',
    daysAgo: 0,
    question:
      '根据进展写周报，按成果、风险、下周计划分组。负责人邮箱 chen@example.com，给管理层看的版本请去掉邮箱。',
    answer:
      '本周完成 12 项需求中的 10 项。数据迁移和验收仍在进行，依赖测试环境。下周由项目经理协调环境并安排补验。',
    final:
      '本周成果：交付 10 项需求。\n风险：2 项待验收，测试环境尚未就绪。\n下周计划：项目经理协调环境并组织验收。',
    skill: {
      name: 'project-weekly-report',
      goal: '把分散的项目进展整理成管理层可以快速核对的周报。',
      steps: [
        '确认统计周期、项目范围与读者。',
        '按项目去重，核对计划数、完成数和待验收数，标明口径差异。',
        '提取阻塞原因、影响范围、跟进人和下一步行动，缺失项标注待确认。',
        '发布前检查邮箱、手机号等非必要个人信息。',
      ],
      output: '依次列出本周成果、风险、下周计划，每项行动附负责人和时间。',
    },
  },
  {
    title: '比较两段付款条款',
    actor: 'zhou',
    thread: 'OP-0318',
    daysAgo: 1,
    question:
      '甲方版本要求验收后 30 天内付清，乙方版本要求签约预付 50%，余款验收时付。请按触发条件和付款比例比较。',
    answer:
      '甲方版本以验收为起点，30 天内支付 100%。乙方版本分两次支付，签约时和验收时各支付 50%。',
    skill: {
      name: 'compare-payment-terms',
      goal: '从两份合同节选中提取并对照付款触发条件、比例和期限。',
      steps: [
        '确认两个版本的来源，标注甲版与乙版。',
        '逐条提取付款节点、触发条件、比例、期限及例外约定。',
        '检查各期比例合计是否为 100%，缺失或冲突的表述单独列出。',
      ],
      output: '输出两版条款对照表，并列出需确认的问题。仅比较已给出的文字。',
    },
  },
  {
    title: '汇总客户反馈',
    actor: 'lin',
    thread: 'CS-1037',
    daysAgo: 2,
    question: '把五条反馈分类，退款慢两条，查询物流三条。请给出优先处理建议。',
    answer:
      '物流查询 3 条，占 60%；退款延迟 2 条，占 40%。建议先检查已超过承诺时限的退款，再优化物流查询入口。',
    skill: {
      name: 'feedback-triage',
      goal: '对客户反馈分类计数，并按影响和时效提出处理建议。',
      steps: [
        '统一反馈分类口径，同一工单的重复消息只计一次。',
        '按问题类别统计件数和占比，核对总数与原始样本。',
        '结合影响范围和承诺时限排列优先级，说明排序理由。',
      ],
      output: '列出类别、数量、占比、优先级和建议行动。',
    },
  },
  {
    title: '整理月报要点',
    actor: 'chen',
    thread: 'PM-2104',
    daysAgo: 3,
    status: '归档中',
    question: '把这份月报收成三条要点。',
    answer: '一、本月新增项目……',
  },
  {
    title: '核对会议待办',
    actor: 'zhou',
    thread: 'OP-0305',
    daysAgo: 4,
    status: '结果未知',
    question: '请检查每项待办是否都有负责人和截止日期。',
    answer: '',
  },
  {
    title: '上月客服记录',
    actor: 'lin',
    thread: 'CS-0842',
    daysAgo: 35,
    status: '已过期',
    question: '',
    answer: '',
  },
];

const members: AdminMember[] = ['lin', 'chen', 'zhou'].map((id) => ({
  id,
  email: id + '@example.com',
  role: 'member',
  quotaClass: 'default',
}));
const models: PublicModel[] = ['标准版', '精简版'].map((name, i) => ({
  id: i ? 'demo-short' : 'demo-standard',
  displayName: '模拟模型 · ' + name,
  provider: 'local',
  adapter: 'demo',
  upstreamModel: 'local',
  credentialSource: 'hosted',
}));

function makeRows(): Submission[] {
  const now = new Date();
  return samples.map((s, index) => {
    const time = new Date(now);
    time.setDate(now.getDate() - s.daysAgo);
    time.setMinutes(time.getMinutes() - index * 37 - 5);
    return {
      id: s.thread,
      thread: s.thread,
      actor: s.actor,
      at: time.getTime(),
      turn: 'turn-' + String(index + 1).padStart(2, '0'),
      expired: s.status === '已过期',
      sampleTitle: s.title,
      status:
        s.status === '已过期'
          ? 'expired'
          : s.status === '结果未知'
            ? 'unknown'
            : s.status === '归档中'
              ? 'archiving'
              : 'archived',
    };
  });
}

interface Log {
  at: number;
  action: string;
  id: string;
  reason: string;
}
const unavailable = {
  ok: false,
  status: 400,
  error: { code: 'demo', message: '这条样例没有可用的完整答复，请选择已归档的记录。' },
} as const;

function localSource(rows: Submission[], record: (entry: Log) => void): ConversationSource {
  return {
    demo: true,
    async search({ actor, thread, from, until, cursor }) {
      const matches = rows.filter(
        (item) =>
          (!actor || actor === item.actor) &&
          (!thread || thread.toUpperCase() === item.thread) &&
          (from == null || item.at >= from) &&
          (until == null || item.at < until) &&
          (!cursor || item.at < cursor.at),
      );
      return { ok: true, data: { items: matches.slice(0, 5), more: matches.length > 5 } };
    },
    async read(id, reason) {
      const item = rows.find((row) => row.id === id);
      const sample = samples.find((s) => s.thread === id);
      if (!item || !sample || !reason.trim()) return unavailable;
      const { at, expired } = item;
      const events: Entry[] = [
        { kind: 'submitted', at, text: expired ? null : sample.question },
        {
          kind: 'model',
          at: at + 3000,
          text: expired ? null : sample.answer,
          model: '示例文本模型',
          request: 'req-' + id,
          ...(sample.status
            ? { incomplete: true, state: 'unknown' }
            : { state: 'completed', input: 186, output: 97 }),
        },
      ];
      if (sample.final) events.push({ kind: 'finalized', at: at + 5000, text: sample.final });
      record({ at: Date.now(), action: '查看对话', id, reason });
      return { ok: true, data: { events } };
    },
    async extract({ id, reason, confirmed, model, material }, signal) {
      const skill = samples.find((s) => s.thread === id)?.skill;
      if (!skill || !confirmed || !material.trim() || signal.aborted) return unavailable;
      const short = model === 'demo-short';
      const steps = skill.steps
        .map((s, i) => i + 1 + '. ' + (short ? s.split('。')[0] + '。' : s))
        .join('\n');
      const body = [
        ...(!short ? ['## 适用场景', skill.goal] : []),
        '## 操作步骤',
        steps,
        '## 交付格式',
        skill.output,
        ...(!short
          ? ['## 交付前检查', '核对原始信息，明确标记未确认的内容，移除不必要的个人信息。']
          : []),
      ].join('\n\n');
      const draft = { name: skill.name, description: skill.goal, body };
      record({ at: Date.now(), action: '提取 Skill', id, reason });
      return {
        ok: true,
        data: [
          { type: 'response.output_text.delta', delta: JSON.stringify(draft) },
          { type: 'response.completed' },
        ]
          .map((event) => 'data: ' + JSON.stringify(event) + '\n\n')
          .join(''),
      };
    },
  };
}

export function AdminConversationsDemo() {
  const [rows] = useState(makeRows);
  const [log, setLog] = useState<Log[]>([]);
  const [showLog, setShowLog] = useState(false);
  const [revision, setRevision] = useState(0);
  const source = localSource(rows, (entry) => setLog((old) => [entry, ...old]));
  return (
    <div className="ew-demo">
      <div className="ew-demo-toolbar">
        <Badge tone="accent">本地原型</Badge>
        <span className="ew-muted">
          仅使用虚构对话，按样例模板生成草稿。不会连接真实账号或模型。
        </span>
        <span className="ew-grow" />
        <Button size="sm" icon="policy" onClick={() => setShowLog(true)}>
          操作记录（{log.length}）
        </Button>
        <Button
          size="sm"
          onClick={() => {
            setLog([]);
            setRevision((n) => n + 1);
          }}
        >
          重置演示
        </Button>
      </div>
      <ConversationContext.Provider value={source}>
        <AdminConversations key={revision} members={members} models={models} />
      </ConversationContext.Provider>
      {showLog ? (
        <Dialog
          title="本次操作记录"
          onCancel={() => setShowLog(false)}
          cancelLabel="关闭"
          confirmLabel="清空记录"
          confirmDisabled={!log.length}
          confirmDisabledReason="暂无记录"
          onConfirm={() => {
            setLog([]);
            setShowLog(false);
          }}
        >
          <p className="ew-muted">只保留本页的演示操作，刷新后清空。</p>
          {!log.length ? <p>还没有调阅或提取记录。</p> : null}
          {log.map((entry, i) => (
            <div className="ew-transcript-block" key={i}>
              <div className="ew-actions">
                <Icon name="check" size="sm" />
                <strong>{entry.action}</strong>
                {entry.id}
                <span className="ew-micro">{formatTime(entry.at)}</span>
              </div>
              <p>{entry.reason}</p>
            </div>
          ))}
        </Dialog>
      ) : null}
    </div>
  );
}
