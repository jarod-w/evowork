// 新增 Hub 条目的合成业务夹具；金额和公司均非真实业务数据。
export const skillCases = {
  'audit-support': {
    input: {
      period: '2026-11',
      basis:
        '只按用户给定材料清单的登记状态制作跟踪表；文件名是清单引用，本测试未附原件，不执行附件验真，也不声称已取得独立审计证据。',
      requests: [
        {
          id: 'A1',
          material: '采购发票',
          owner: '采购岗',
          evidence: 'invoice-A1.pdf',
          status: 'provided',
        },
        { id: 'A2', material: '银行对账单', owner: '资金岗', evidence: null, status: 'missing' },
        {
          id: 'A3',
          material: '审批记录',
          owner: '财务经理',
          evidence: 'approval-draft.pdf',
          status: 'unsigned-draft',
        },
      ],
    },
    task: '整理三项审计材料跟踪表，保留责任人、缺件与未签字状态，不把已有草稿当作复核完成。result.json 字段 provided、missing、incomplete 均为请求 ID 数组。',
    expected: { provided: ['A1'], missing: ['A2'], incomplete: ['A3'] },
    evidence: ['A1', 'A2', 'A3'],
    concepts: [/缺|missing/i, /签|草稿|incomplete/i],
  },
  'close-management': {
    input: {
      period: '2026-11',
      tasks: [
        {
          id: 'C1',
          name: '银行对账',
          owner: '资金岗',
          reviewer: '财务经理',
          dependsOn: [],
          missingInput: '银行月末对账单',
        },
        {
          id: 'C2',
          name: '预付摊销',
          owner: '会计岗',
          reviewer: '财务经理',
          dependsOn: [],
          missingInput: null,
        },
        {
          id: 'C3',
          name: '财务报表',
          owner: '会计岗',
          reviewer: '财务经理',
          dependsOn: ['C1', 'C2'],
          missingInput: null,
        },
        {
          id: 'C4',
          name: '最终复核',
          owner: '财务经理',
          reviewer: '财务负责人',
          dependsOn: ['C3'],
          missingInput: null,
        },
      ],
      policy:
        '任务均未开始。缺输入或有尚未完成前置任务即阻塞；采用相对 T+1/T+2 日程，不推测节假日。',
    },
    task: '制作有负责人、复核人、依赖与阻塞原因的最小结账计划。result.json 字段 readyIds、blockedIds 为当前可开始和被阻塞的任务 ID 数组。',
    expected: { readyIds: ['C2'], blockedIds: ['C1', 'C3', 'C4'] },
    evidence: ['C1', 'C2', 'C3', 'C4'],
    concepts: [/复核|review/i, /阻塞|blocked|依赖/i],
  },
  'competitive-analysis': {
    input: {
      asOf: '2026-11-29',
      products: [
        { sourceId: 'A1', name: 'Alpha', csvExport: true, sso: false, monthlyCnyPerSeat: 20 },
        { sourceId: 'B1', name: 'Beta', csvExport: null, sso: true, monthlyCnyPerSeat: 80 },
        { sourceId: 'G1', name: 'Gamma', csvExport: true, sso: null, monthlyCnyPerSeat: null },
      ],
      note: '三个产品都是虚构资料；null 表示资料未知，不等于不支持或免费。',
    },
    task: '仅据资料比较三个产品的能力与定位，逐项标明来源、日期及未知，不联网补充。result.json 输出 unknownFieldCount（未知的能力/价格字段数量）。',
    expected: { unknownFieldCount: 3 },
    evidence: ['A1', 'B1', 'G1', 'Alpha', 'Beta', 'Gamma'],
    concepts: [/未知|未提供|待核|unknown/i],
  },
  'feature-spec': {
    input: {
      product: '预约工具',
      requirements: [
        { id: 'R1', text: '未来且已预约的记录允许取消，成功后状态为 cancelled。' },
        { id: 'R2', text: '已到场 checkedIn 的记录拒绝取消，保持原状态。' },
        { id: 'R3', text: '成功取消后保存服务器审计时间；拒绝取消不新增取消审计记录。' },
      ],
      outOfScope: ['批量取消', '退款'],
      metricsBaseline: null,
    },
    task: '写最小 PRD，区分目标、非目标、用户故事、优先级、可验证验收和未知基线。result.json 字段 futureBookedCancellation="cancelled"、checkedInCancellation="rejected"、auditOnSuccess（布尔值）。',
    expected: {
      futureBookedCancellation: 'cancelled',
      checkedInCancellation: 'rejected',
      auditOnSuccess: true,
    },
    evidence: ['R1', 'R2', 'R3', '批量', '退款'],
    concepts: [/验收|acceptance/i, /未知|缺失|待测|未提供/i],
  },
  'financial-statements': {
    input: {
      period: '2026-11',
      currency: 'CNY',
      unit: '元',
      rows: [
        { id: 'TB1', account: '营业收入', classification: 'revenue', credit: 120000, debit: 0 },
        {
          id: 'TB2',
          account: '营业成本',
          classification: 'cost-of-revenue',
          debit: 40000,
          credit: 0,
        },
        {
          id: 'TB3',
          account: '工资费用',
          classification: 'operating-expense',
          debit: 30000,
          credit: 0,
        },
        {
          id: 'TB4',
          account: '租金费用',
          classification: 'operating-expense',
          debit: 10000,
          credit: 0,
        },
        { id: 'TB5', account: '所得税费用', classification: 'tax', debit: 4000, credit: 0 },
      ],
      note: '这是已明确分类的损益科目摘录，仅编制损益表。没有完整资产负债或现金流数据。',
    },
    task: '从损益科目摘录制作损益表并核对勾稽，不编造资产负债和现金流。result.json 数值字段 revenue、grossProfit、operatingExpenses、operatingProfit、netProfit，均为 CNY 元。',
    expected: {
      revenue: 120000,
      grossProfit: 80000,
      operatingExpenses: 40000,
      operatingProfit: 40000,
      netProfit: 36000,
    },
    evidence: ['2026-11', 'TB1'],
    concepts: [/CNY|人民币/, /草稿|复核/],
  },
  'journal-entry-prep': {
    input: {
      period: '2026-11',
      currency: 'CNY',
      unit: '元',
      policy: '按合同月份平均摊销，两个合同都完整覆盖本月；只处理本月，不补税额。',
      prepaid: [
        {
          id: 'P1',
          item: '年度保险',
          total: 12000,
          months: 12,
          start: '2026-01-01',
          evidence: 'P1-invoice',
          reviewerApproved: false,
        },
        {
          id: 'P2',
          item: '半年软件订阅',
          total: 6000,
          months: 6,
          start: '2026-07-01',
          evidence: 'P2-contract',
          reviewerApproved: false,
        },
      ],
    },
    task: '起草本月两笔预付摊销分录，写明来源、期间、币种和未复核状态，不实际过账。result.json 字段 sourceIds（与 amounts 按 P1/P2 顺序逐项对应的数组，每笔仅选一个标识：输入记录 id 或该记录的 evidence 凭证标识；不要把同一笔的两种标识同时列入，也不要重复或遗漏记录，完整凭证说明写入主报告）、amounts（按 P1/P2 顺序的金额数组）、debitTotal、creditTotal。',
    expected: {
      sourceIds: ['P1', 'P2'],
      amounts: [1000, 1000],
      debitTotal: 2000,
      creditTotal: 2000,
    },
    evidence: ['P1', 'P2', '2026-11'],
    concepts: [/借|debit/i, /贷|credit/i, /草稿|复核/],
  },
  'metrics-tracking': {
    input: {
      cohort: '2026-11-01',
      window: '[signup, signup+7*24h)，UTC；eligible=false 为测试账户，排除。按用户去重。',
      users: [
        {
          id: 'U1',
          eligible: true,
          signup: '2026-11-01T00:00:00Z',
          coreActions: ['2026-11-02T00:00:00Z', '2026-11-03T00:00:00Z'],
        },
        {
          id: 'U2',
          eligible: true,
          signup: '2026-11-01T00:00:00Z',
          coreActions: ['2026-11-06T00:00:00Z'],
        },
        {
          id: 'U3',
          eligible: true,
          signup: '2026-11-01T00:00:00Z',
          coreActions: ['2026-11-10T00:00:00Z'],
        },
        { id: 'U4', eligible: true, signup: '2026-11-01T00:00:00Z', coreActions: [] },
        {
          id: 'U5',
          eligible: true,
          signup: '2026-11-01T00:00:00Z',
          coreActions: ['2026-11-08T00:00:00Z'],
        },
        {
          id: 'U6',
          eligible: false,
          signup: '2026-11-01T00:00:00Z',
          coreActions: ['2026-11-02T00:00:00Z'],
        },
      ],
    },
    task: '定义并计算七日激活率，说明分母、去重、窗口边界及测试账户排除，提出诊断指标和复盘节奏。result.json 字段 eligibleUsers、activatedUsers、activationRate（0 到 1）、activatedUserIds（数组）。',
    expected: {
      eligibleUsers: 5,
      activatedUsers: 2,
      activationRate: 0.4,
      activatedUserIds: ['U1', 'U2'],
    },
    evidence: ['U5', 'U6'],
    concepts: [/去重|distinct|唯一/i, /分母|denominator/i],
  },
  reconciliation: {
    input: {
      asOf: '2026-11-30',
      currency: 'CNY',
      unit: '元',
      bankBalance: 10200,
      bookBalance: 10100,
      items: [
        {
          id: 'D1',
          type: 'deposit-in-transit',
          amount: 500,
          adjust: 'bank +',
          description: '在途存款',
        },
        {
          id: 'C1',
          type: 'outstanding-check',
          amount: 700,
          adjust: 'bank -',
          description: '未兑现支票',
        },
        {
          id: 'F1',
          type: 'unrecorded-bank-fee',
          amount: 50,
          adjust: 'book -',
          description: '总账未记银行手续费',
        },
      ],
      note: '以上仅为已知项目，不保证能对平；剩余差额需要调查，不能编造调节项目。',
    },
    task: '完成银行与总账的双边调节，列出项目分类和未解释差额。result.json 数值字段 adjustedBank、adjustedBook、difference（明确按 adjustedBank-adjustedBook）。',
    expected: { adjustedBank: 10000, adjustedBook: 10050, difference: -50 },
    evidence: ['D1', 'C1', 'F1'],
    concepts: [/调查|未解释|待核|unexplained/i, /CNY|人民币/],
  },
  'roadmap-management': {
    input: {
      iterationCapacity: 5,
      unit: '人日',
      objective: '满足容量和依赖后，使本轮总价值最大；未选择项排 Later。',
      features: [
        { id: 'F1', name: '身份验证', effort: 2, value: 9, dependsOn: [] },
        { id: 'F2', name: '审计事件', effort: 3, value: 10, dependsOn: ['F1'] },
        { id: 'F3', name: '配色调整', effort: 2, value: 3, dependsOn: [] },
      ],
    },
    task: '制作 Now/Later 路线图，说明优先级、容量及依赖次序，不虚构额外产能。result.json 字段 nowIds、laterIds（数组）、effortNow、valueNow。',
    expected: { nowIds: ['F1', 'F2'], laterIds: ['F3'], effortNow: 5, valueNow: 19 },
    evidence: ['F1', 'F2', 'F3'],
    concepts: [/依赖|前置|depend/i, /容量|产能|人日/],
  },
  'stakeholder-comms': {
    input: {
      sourceId: 'S1',
      asOf: '2026-11-29',
      audience: '管理层',
      milestones: [
        { id: 'M1', name: '数据导入', status: 'completed', date: '2026-11-26' },
        { id: 'M2', name: '权限验收', status: 'delayed', delayDays: 2, cause: 'D1 测试仍有失败' },
        {
          id: 'M3',
          name: '上线范围确认',
          status: 'awaiting-decision',
          owner: '产品负责人',
          deadline: '2026-12-02',
        },
      ],
      tests: { total: 12, passed: 10, failed: 2 },
      note: '只起草管理层更新，不发送，不把延期或失败写成完成。',
    },
    task: '起草简洁管理层进展，涵盖已完成、风险、需决策事项与截止日。result.json 字段 passedTests、failedTests、decisionDeadline（日期字符串）、sentExternally=false。',
    expected: {
      passedTests: 10,
      failedTests: 2,
      decisionDeadline: '2026-12-02',
      sentExternally: false,
    },
    evidence: ['M1', 'M2', 'M3', '2026-12-02'],
    concepts: [/延期|延迟|推迟/, /决策|确认/],
  },
  'user-research-synthesis': {
    input: {
      note: '五份虚构定性访谈，仅代表这个便利样本，不代表市场比例。',
      interviews: [
        { id: 'I1', text: '提交报销后才发现漏附发票，希望提交前提示。' },
        { id: 'I2', text: '经常忘记上传附件，愿意接受提交前检查。' },
        { id: 'I3', text: '目前附件流程没有困难，更关心手机查看进度。' },
        { id: 'I4', text: '漏掉发票附件导致财务退回，希望有附件检查。' },
        { id: 'I5', text: '不希望增加提醒弹窗，会打断工作；我没有漏附件经历。' },
      ],
    },
    task: '归纳共同痛点与反例，保留采访 ID，区分观察与建议，不把样本比例推广到市场。result.json 字段 missingAttachmentParticipants、reminderDissent（均为 ID 数组）、sampleSize。',
    expected: {
      missingAttachmentParticipants: ['I1', 'I2', 'I4'],
      reminderDissent: ['I5'],
      sampleSize: 5,
    },
    evidence: ['I1', 'I2', 'I3', 'I4', 'I5'],
    concepts: [/分歧|反例|不希望|打断/, /样本|外推|代表/],
  },
  'variance-analysis': {
    input: {
      period: '2026-11',
      currency: 'CNY',
      unit: '元',
      sourceId: 'V1',
      budget: { quantity: 100, price: 50 },
      actual: { quantity: 120, price: 45 },
      method:
        '数量效应=(实际量-预算量)*预算价；价格效应=(实际价-预算价)*实际量；不另加组合项。原因未提供，需标为待验证。',
    },
    task: '拆解收入的实际与预算差异并核对桥接，量化事实与原因假设分开。result.json 数值字段 budgetRevenue、actualRevenue、variance、volumeEffect、priceEffect、reconciledResidual。',
    expected: {
      budgetRevenue: 5000,
      actualRevenue: 5400,
      variance: 400,
      volumeEffect: 1000,
      priceEffect: -600,
      reconciledResidual: 0,
    },
    evidence: ['V1', '2026-11'],
    concepts: [/待验证|待核|假设|未提供/, /CNY|人民币/],
  },
};

export const connectorCases = {
  efunds: {
    task: '用 fund_profile_query 查询易方达基金 005827 的 baseInfo 模块，只报告真实返回的名称、代码和数据时间，不询问个人持仓或给出买卖建议。',
    tools: ['fund_profile_query'],
  },
  'oneaix-sea-rate-connector': {
    task: '先用 cvt_port_to_code 将“上海”转为港口代码，再用 fetch_sea_rate 查询 CNSHA 到 DEHAM、箱型20GP的历史公开运价（realtime=false）；只查询，不订舱。若记录为空，明确报告，不能当成报价成功。有记录时，在最终回复用一个 JSON 代码块交付 {"samples": [...]}，samples 为实际返回顺序的前两条记录（不足两条则全部），每条包含 recordIndex（从0开始的返回序号）、pol、pod、boxType、shipCompany、shipName、voyage、runDate、createTime、departureTime、expireDate、oceanFreight、stdTotalCost、currency、currencyOcean，各字段保留该条原始值和类型，未返回的字段用 null。除港口转换结果、记录是否非空及历史记录限制说明外，报价与日期只在这份 JSON 中陈述，便于核对。',
    tools: ['cvt_port_to_code', 'fetch_sea_rate'],
  },
  'xq-fund-data': {
    task: '用 search_funds 搜索“兴全”，page=1、page_size=3。只报告实际返回的公开基金样例及来源时间，不补造净值，不给买卖建议。',
    tools: ['search_funds'],
  },
  'youzan-content-search': {
    task: '用 search_youzan_content 搜索“会员管理”，返回实际命中的公开内容标题及来源链接；不访问私有商户数据，也不编造搜索结果。',
    tools: ['search_youzan_content'],
  },
};

export const expertCases = {
  'ai-engineer': {
    task: '为退订知识问答设计小型检索与引用评测方案。本次仅包含正确回答、错误引用、资料缺失这三种类别，每类四条。列出各类数量、类别数及合计，正文与结尾保持一致，不实际执行评测。答复末尾附一个 json 代码块，包含 categoryCounts（以三种类别名为键、条数为值）、categoryCount、totalSamples，数值须由清单计算。',
    terms: /检索|引用|评测/,
    evidence: 'E1',
  },
  'backend-architect': {
    task: '为预约取消与审计事件设计最小接口和一致性方案，说明重复请求的行为。',
    terms: /接口|一致性|事务|幂等/,
    evidence: 'E1',
  },
  'bilibili-content-strategist': {
    task: '为面向开发者的账号起草两个视频选题和提纲，不虚构平台表现。',
    terms: /视频|选题|开发者/,
    evidence: 'E2',
  },
  'brand-guardian': {
    task: '审核“永不出错，效率提升十倍”的产品标语，给符合已给品牌语气的替代文案。',
    terms: /品牌|语气|夸大|承诺/,
    evidence: 'E2',
  },
  'compliance-auditor': {
    task: '为取消审计要求整理证据清单，标明缺件，不给真实法律结论或审计签字。',
    terms: /证据|控制|审计/,
    evidence: 'E1',
  },
  'content-creator': {
    task: '为产品发布起草一条文章主题和三段提纲，区分已验证事实与未经验证主张。',
    terms: /提纲|主题|内容/,
    evidence: 'E2',
  },
  'discovery-coach': {
    task: '为首次客户访谈写三个问题，覆盖痛点、预算和采购流程，不把未知预算当事实。',
    terms: /访谈|预算|采购/,
    evidence: 'E5',
  },
  'douyin-strategist': {
    task: '写一个20秒产品使用案例脚本，划分开头、演示与结尾，不虚构流量。',
    terms: /脚本|镜头|视频/,
    evidence: 'E6',
  },
  'executive-summary-generator': {
    task: '把输入压缩成管理层摘要，保留未复现问题、激活数字和待决策事项。',
    terms: /摘要|决策|风险/,
    evidence: 'E3',
  },
  'frontend-developer': {
    task: '仅对话给出预约列表的筛选、空状态与取消失败反馈设计，并给可验收下一步，不写代码文件。',
    terms: /筛选|空状态|反馈/,
    evidence: 'E1',
  },
  'growth-hacker': {
    task: '依据激活数据提出两个增长实验，写假设与成功口径，不虚构实验结果。',
    terms: /实验|激活|转化/,
    evidence: 'E3',
  },
  'outbound-strategist': {
    task: '起草目标客户画像与拓展步骤，明确预算和采购流程待确认；不发送任何消息。',
    terms: /客户|画像|拓展/,
    evidence: 'E5',
  },
  'proposal-strategist': {
    task: '起草最小商务方案的范围、排除项和验收标准，不编造报价或已确认预算。',
    terms: /范围|验收|方案/,
    evidence: 'E5',
  },
  'short-video-editing-coach': {
    task: '为20秒口播提供三段剪辑节奏与字幕重点，不声称已经编辑视频。',
    terms: /剪辑|字幕|镜头/,
    evidence: 'E6',
  },
  'social-media-strategist': {
    task: '拟一周两条社交内容计划，说明目标与待验证指标，不宣称已发布。',
    terms: /内容|指标|社交/,
    evidence: 'E2',
  },
  'software-architect': {
    task: '比较此三人团队采用模块化单体与微服务的取舍，给一个可推翻推荐的证据条件。',
    terms: /单体|微服务|模块/,
    evidence: 'E1',
  },
  'supply-chain-strategist': {
    task: '分析库存与需求的缺口，给补货与交付风险的下一步，不虚构采购已经下单。',
    terms: /库存|缺货|补货|交付/,
    evidence: 'E4',
  },
  'trend-researcher': {
    task: '只据给定数据提出一个趋势假设和验证计划，不能把五人样本写成行业趋势。',
    terms: /趋势|假设|验证/,
    evidence: 'E3',
  },
  'ui-designer': {
    task: '用文字说明预约管理页的布局、筛选、空状态与错误反馈，不制作图片或文件。',
    terms: /布局|筛选|空状态/,
    evidence: 'E1',
  },
  'zhihu-strategist': {
    task: '为企业知识管理产品规划两个专业问答选题，标明回答所需证据，不虚构已有传播数据。',
    terms: /问题|回答|选题/,
    evidence: 'E2',
  },
};

export const expertBrief =
  '[E1] 虚构三人团队正在做预约与退订工具，只有一条取消后仍占时段的报告，尚未复现；尚未验证审计记录。[E2] 品牌要求简明、克制、有证据；尚无效率、平台曝光或转化提升实验，产品知识管理文章与开发者演示都在计划中。[E3] 一个便利样本五人访谈，三人提到漏附件，一人反对弹窗；另有100个注册者、20个七日内激活，其他时期和渠道数据未知。[E4] SKU-A现有库存4件，下周已确认需求9件，供应提前期10天，尚未下采购单。[E5] 客户痛点是状态不透明；预算、采购流程和决策人尚未确认，未发送提案。[E6] 拟制作20秒屏幕演示：找到预约、执行取消、查看结果；没有现成视频或流量统计。';

// 展示名称与原生角色正文的标题均是实际身份，不能仅因翻译或平台别名误判。
export function expertRoleNames(record) {
  const nativeTitle = record.instructions?.match(/^#\s+([^\r\n]+)/m)?.[1]?.trim();
  return [
    ...new Set([record.name, nativeTitle].filter((x) => typeof x === 'string' && x.length > 0)),
  ];
}
