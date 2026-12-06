import { SITE_CONFIG } from '../config.js';
import type { SiteContent } from '../types.js';

export const ZH_CONTENT: SiteContent = {
  locale: 'zh',
  htmlLang: 'zh-CN',
  meta: {
    siteName: 'EvoWork',
    tagline: '企业级、不断成长的 AI 大脑与 AI 智慧中台',
    pageTitles: {
      home: 'EvoWork — 企业级、不断成长的 AI 大脑与 AI 智慧中台',
      enterprise: '企业定制方案与 FDE 交付 — EvoWork',
      partners: '渠道与合作伙伴计划 — EvoWork',
      download: '下载 — EvoWork',
      docs: '文档中心 — EvoWork',
    },
  },
  common: {
    copied: '已复制',
    copyCommand: '复制命令',
    switchLocaleLabel: 'EN',
    menuOpen: '打开导航菜单',
    menuClose: '关闭导航菜单',
  },
  nav: {
    items: [
      { page: 'home', label: '首页' },
      { page: 'enterprise', label: '企业方案' },
      { page: 'partners', label: '渠道合作' },
      { page: 'download', label: '下载' },
      { page: 'docs', label: '文档' },
    ],
    partnerCta: '渠道合作',
    bookDemo: '预约现场演示',
  },
  home: {
    eyebrow: 'EvoWork · 企业级 AI 智慧中台与量身定制解决方案',
    headline: '为企业量身定制、不断成长的 AI 大脑',
    subheadline:
      'EvoWork 不是又一个通用工具，而是一套面向未来的企业级 AI 智慧中台。员工每一次业务使用都在喂养企业的长期记忆与组织能力——让核心经验沉淀下来，人走带不走客户，新人随时能接手。',
    primaryCta: '预约现场演示与方案评估',
    secondaryCta: '成为渠道合作伙伴',
    ledgerCta: '先算一算企业三本账',
    trustStrip: [
      '持续沉淀企业长期记忆',
      '顶尖骨干能力复制给全员',
      'FDE 前线工程化量身定制',
      '本地化部署 · 全量审计与脱敏可控',
    ],
    stageCaption: '点击切换视角，查看企业 AI 智慧中台如何沉淀组织资产并在五大核心部门按标准交付',
    heroViews: [
      {
        id: 'brain-assets',
        tabLabel: '企业 AI 大脑 · 组织资产沉淀',
        windowTitle: 'EvoWork 企业 AI 智慧中台 — 组织能力总览',
        statusBadge: '持续成长中 · 权限受控',
        summaryBanner:
          '不是 500 个人各用各的 AI，而是 500 个人共同喂养、共享一套不断成长的企业智慧。',
        metrics: [
          { label: '企业长期记忆沉淀', value: '持续复利', note: '产品、制度、客户与口径统一留存' },
          {
            label: '顶尖能力全员复制',
            value: '新人即上手',
            note: '骨干做法转为标准技能按授权共享',
          },
          { label: '数据与合规治理', value: '全程留痕', note: '分级授权 · 敏感脱敏 · 操作可审计' },
        ],
        rows: [
          {
            col1: '组织资产沉淀',
            col2: '业务知识、审查清单与成功案例自动沉淀',
            col3: '人走带不走经验与客户',
            tone: 'good',
          },
          {
            col1: '业务系统打通',
            col2: 'FDE 工程团队按需对接 ERP / CRM / MES / OA',
            col3: '按企业自己的方式干活',
            tone: 'good',
          },
          {
            col1: '数据安全防线',
            col2: '本地解析 + 仿真脱敏 + 全量操作审计日志',
            col3: '管得住，老板才敢放权',
            tone: 'neutral',
          },
        ],
        footnote: '今天配置的知识、技能和流程，明天全公司继续用，每一笔投入都留下组织资产。',
      },
      {
        id: 'dept-delivery',
        tabLabel: '五大部门 · 标准化业务交付',
        windowTitle: 'EvoWork 企业场景交付矩阵 — 按公司标准输出',
        statusBadge: '口径一致 · 负责人复核',
        summaryBanner:
          '把管理口径、报价规则、审查清单与质量标准配置进企业 AI 大脑，对外输出始终符合公司标准。',
        metrics: [
          {
            label: '覆盖高频部门',
            value: '管理 · 销售 · 质量',
            note: '以及售后、采购与法务全链路',
          },
          { label: '交付口径', value: '统一标准', note: '告别员工各自摸索、质量参差不齐' },
          { label: '落地算账', value: '实测 ROI', note: '从单部门试点，用耗时与返工率验证回报' },
        ],
        rows: [
          {
            col1: '销售 · 招投标响应',
            col2: '输入招标文件与产品参数',
            col3: '逐条技术响应表、偏离表',
            tone: 'good',
          },
          {
            col1: '质量 · 客诉与制程',
            col2: '输入客诉、生产与来料记录',
            col3: '8D 报告初稿、质量周报',
            tone: 'good',
          },
          {
            col1: '采购 / 法务 · 审查',
            col2: '输入合同文本与公司审查清单',
            col3: '风险条款表、带批注修订稿',
            tone: 'warn',
          },
        ],
        footnote:
          'EvoWork 的分析与审查结论为辅助意见，由相关负责人复核后采用；不直接控制生产设备。',
      },
    ],
    painSection: {
      title: '员工各自用通用 AI，为什么对老板毫无沉淀？',
      subtitle:
        '员工个人用通用工具只能解决零散的个人问题，买单的成本没有变成企业资产，反而放大了数据外泄和经验流失的风险。',
      fiveProblemsTitle: '企业推进 AI 时，老板最常遇到的五个现实困局',
      fiveProblems: [
        '员工各自用外部工具，真正会用的人少，输出质量和对外口径各不相同',
        '普通聊天 AI 只给一段文字，员工仍需反复核对、整理成正式业务文件',
        '骨干的判断与做法都在个人脑子里，人一走，经验与客户也跟着被带走',
        '核心合同、报价与经营数据不敢交给外部平台，安全与合规心里没底',
        '买了通用软件，厂商不做企业定制也没有工程支持，最终没人用进业务',
      ],
      comparisonHeading: '员工个人用 AI vs. 建设 EvoWork 企业 AI 大脑',
      columns: ['核心维度', '员工个人用通用 AI', '使用 EvoWork 企业 AI 大脑'],
      rows: [
        {
          dimension: '知识与数据归属',
          personalAi: '数据散在员工各自手里，用完即弃，不会沉淀为企业智慧',
          evoworkBrain:
            '员工使用 AI 的同时，是在持续「喂养」企业 AI 大脑；系统沉淀长期记忆，越用越懂业务',
          keyTakeaway: '越用越懂业务',
        },
        {
          dimension: '核心人员流动风险',
          personalAi: '骨干一走，多年积累的经验、报价逻辑和客户打法一并被带走',
          evoworkBrain: '知识、经验、能力与客户资料沉淀在企业系统里，人走带不走客户与组织能力',
          keyTakeaway: '人走带不走客户',
        },
        {
          dimension: '组织能力复制',
          personalAi: '核心业务高度依赖少数关键人才，培养新人周期长、输出不稳定',
          evoworkBrain: '新人随时能接手；把公司里最优秀的人的做法沉淀下来，迅速复制给全公司所有人',
          keyTakeaway: '能力复制给全员',
        },
        {
          dimension: '长期投入回报',
          personalAi: '通用工具越用越旧，换一个工具一切清零，每年续费不留资产',
          evoworkBrain: '企业用得越多，AI 大脑不断成长，最终形成企业独有的 AI 智慧中台',
          keyTakeaway: '沉淀为 AI 智慧中台',
        },
      ],
      quote: '个人 AI 只解决一个人的零散问题；企业真正需要的，是积累、复制、放大自己的组织智慧。',
    },
    ledgerSection: {
      badge: '老板算账工具 · 纯本机实时测算',
      title: '先算清企业经营的三本账：成本账、增长账、资产账',
      subtitle:
        '个人层面的低效，累积起来就是公司的账。填入你所在企业的数字，直观看看一年多花了多少、少做了多少生意。',
      privacyNote: '按你填写的数字在本机浏览器实时计算，数据不会上传。',
      unitPerYear: '万元 / 年',
      kpis: {
        costLabel: '成本账',
        costNote: '花在重复事务上的人工投入',
        revenueLabel: '增长账',
        revenueNote: '因响应与能力瓶颈少做的生意',
        marginLabel: '其中毛利',
        marginNote: '每年白白漏掉的毛利空间',
      },
      costLedger: {
        number: '01',
        title: '成本账：有多少人工花在了低价值重复事务上',
        description:
          '重复整理资料、录入数据、制作报表；合同初审、报价比对、资料核验；跨部门反复传递和修改。',
        headcountLabel: '管理与办公人员',
        headcountUnit: '人',
        annualCostLabel: '人均年综合用工成本',
        annualCostUnit: '万元',
        weeklyHoursLabel: '每人每周重复事务',
        weeklyHoursUnit: '小时',
        backOfficeLabel: '其中后台人员',
        backOfficeUnit: '人',
        tenPercentPrefix: '重复事务每减少一成，释放约 ',
        tenPercentSuffix: ' 万元 / 年的人工时间；',
        scalePrefix: '业务扩大一倍、后台按原方式同比扩张，每年多支出 ',
        scaleSuffix: ' 万元。',
        aiRoleLabel: 'AI 做什么：',
        aiRoleText: '规则明确的工作由 AI 按公司标准先做、负责人确认，后台不必随业务同比扩张。',
      },
      growthLedger: {
        number: '02',
        title: '增长账：有多少生意，因为团队能力瓶颈而错过',
        description:
          '客户覆盖不过来；招投标与营销响应慢；分析与报价高度依赖少数骨干，新业务推进困难。',
        missedLeadsLabel: '每月来不及跟进的询盘',
        missedLeadsUnit: '个',
        winRateLabel: '及时跟进后的成交率',
        winRateUnit: '%',
        dealSizeLabel: '平均客单价',
        dealSizeUnit: '万元',
        marginRateLabel: '毛利率',
        marginRateUnit: '%',
        missedSummaryPrefix: '一年漏掉 ',
        missedSummaryMid: ' 个询盘，相当于少成交 ',
        missedSummarySuffix: ' 单。',
        aiRoleLabel: 'AI 做什么：',
        aiRoleText: '让小团队拥有资深骨干级别的市场研究、客户跟进、标书响应和经营分析能力。',
      },
      assetLedger: {
        number: '03',
        title: '资产账：有多少经验与方法，还没有真正留在公司',
        prompt: '这本账不算短期现金，问自己三个最关键的问题：',
        questions: [
          '核心骨干离职以后，他的客户打法与判断标准还在公司吗？',
          '一位资深财务或法务的审查标准，新入职员工能直接用上吗？',
          '不同部门是不是每年都在重复踩同样的坑、解决同一类问题？',
        ],
        aiRoleLabel: 'AI 做什么：',
        aiRoleText:
          '把岗位经验、业务规则与最佳实践沉淀进企业 AI 大脑，变成可复用、可继承的组织资产。',
      },
      quote: 'AI 真正的价值，是让收入增长不必再与人员和管理成本同比增长。',
    },
    brainSection: {
      title: '企业 AI 大脑如何持续成长，并复制给全员？',
      subtitle:
        '以「一个基座，两个端」承接日常执行与组织沉淀，让每一次一线业务都转化为长期记忆与标准能力。',
      twoSurfacesTitle: '一个基座，两个端：一线高效执行，企业统一沉淀与管控',
      twoSurfacesSubtitle:
        '员工在桌面端完成真实工作，企业在管理后台统一配置知识库、技能、权限与审计留痕。',
      twoSurfaces: [
        {
          id: 'employee-desktop',
          badge: '员工端 · 一线交付',
          title: '桌面智能体工作台',
          description:
            '安装在每位员工电脑上。一句话交代任务，在本地读取资料、调用企业专属技能，直接交付可用的 Word、Excel、PPT，并支持定时自动执行周报与提醒。',
          previewTitle: 'EvoWork 桌面端 · 任务交付视图',
          previewStatus: '本地解析 · 技能受控',
          previewItems: [
            { label: '统一任务入口', detail: '读取本机授权目录，自动调用公司标准模板与技能' },
            { label: '交付可用成果', detail: '直接产出 Word 报告、Excel 明细表、PPT 汇报稿' },
            { label: '高危先问再做', detail: '覆盖或删除原文件前明确提示并需人工确认' },
          ],
        },
        {
          id: 'enterprise-admin',
          badge: '企业端 · 中台治理',
          title: '企业 AI 智慧中台管理后台',
          description:
            '部署在企业本地或私有环境。统一管理知识库与技能库、分级授权、仿真脱敏、全量操作审计日志及模型通道，持续沉淀企业长期记忆。',
          previewTitle: 'EvoWork 管理后台 · 治理与资产视图',
          previewStatus: '权限隔离 · 全程留痕',
          previewItems: [
            { label: '企业长期记忆库', detail: '按部门隔离授权，将骨干验证做法发布为全员技能' },
            { label: '脱敏与审计日志', detail: '敏感字段自动仿真替换，全流程操作可追溯可导出' },
            { label: '模型与额度管控', detail: '自由配置多模型白名单与部门预算，一键回收离职权限' },
          ],
        },
      ],
      steps: [
        {
          step: '01',
          title: '业务中持续喂养',
          description:
            '员工在报价、合同审查、经营分析、客诉处理等真实业务中使用 EvoWork，不再是零散闲聊，而是持续向企业大脑输入真实业务上下文。',
          assetNote: '把日常业务动作变成数据输入',
        },
        {
          step: '02',
          title: '沉淀企业长期记忆',
          description:
            '产品参数、制度文件、管理口径、审查清单与骨干验证过的成功做法，持续沉淀为结构化的企业长期记忆与专属业务技能。',
          assetNote: '知识资产留在系统，不随人走',
        },
        {
          step: '03',
          title: '越用越懂你的业务',
          description:
            '通用大模型懂公开知识，但不懂你的企业。随着长期记忆和专属技能不断丰富，EvoWork 按企业自己的制度、格式和标准完成工作。',
          assetNote: '对外报价、合同与方案口径统一',
        },
        {
          step: '04',
          title: '顶尖能力复制给全员',
          description:
            '一位顶尖骨干总结出的分析框架与交付标准，经授权后立即共享给全公司——新人入职即可调用老员工的经验，迅速接手关键工作。',
          assetNote: '摆脱对少数关键人才的单一依赖',
        },
      ],
      quote: '不是 500 个人各有一个 AI，而是 500 个人共同喂养、共享一套不断成长的企业智慧。',
      deptTitle: '五大核心部门已验证的标准化交付场景',
      deptSubtitle:
        '按岗位配置知识库、审查标准与交付模板，周报、简报、到期提醒等重复工作亦可按计划自动执行。',
      deptColumns: ['业务部门', '业务侧提供资料', '企业 AI 大脑标准交付'],
      departments: [
        {
          department: '管理层',
          input: '各部门经营与业务报表',
          output: '经营分析报告、高层汇报 PPT',
        },
        {
          department: '销售',
          input: '招标文件、产品参数库',
          output: '逐条技术响应表、商务/技术偏离表',
        },
        {
          department: '质量',
          input: '客诉记录、生产与来料记录',
          output: '8D 报告初稿、质量分析周报',
        },
        {
          department: '售后',
          input: '售后工单导出明细表',
          output: '高频故障聚类分析、产品改进建议',
        },
        {
          department: '采购 / 法务',
          input: '合同文本、公司风险审查清单',
          output: '风险条款分级表、带批注修订稿',
        },
      ],
      scheduleNote:
        '周报、经营简报、合同到期提醒等周期性任务支持设为定时执行，按既定规则自动推进。',
      realWorkTitle: 'AI 如何按规矩完成一项真实工作？说清输入、交付、边界与验收',
      realWorkSubtitle:
        '企业级 AI 不是“随便问一句”，而是开工前就锁定拿什么资料、交什么成果、不能碰什么红线、怎样算做对。',
      realWorkLabels: {
        input: '输入',
        deliverable: '交付',
        boundary: '边界',
        acceptance: '验收',
      },
      realWorkCases: [
        {
          id: 'travel-reimbursement',
          title: '差旅报销预审分流',
          flowSteps: ['五份资料', 'AI 核验', '分类清单', '人工复核'],
          input: '员工名单、出差审批单、报销明细、发票清单、差旅标准，缺一不开工',
          deliverable: '逐单分为符合标准、超标待审批、待补资料或待核实三类，另列异常项',
          boundary: '只读源表；不批准、不驳回、不付款；同一发票出现在两张单据上立即停下转人工',
          acceptance: '任一单据可回原表核对；超标额复算一致；各类合计等于报销单总数',
        },
        {
          id: 'ticket-root-cause',
          title: '客服工单根因诊断',
          flowSteps: ['工单与历史库', 'AI 匹配', '诊断清单', '二线确认'],
          input: '当批客服工单导出明细、企业历史已解决工单知识库',
          deliverable: '每张工单匹配三张相似历史工单，给出根因标签、处理建议与参考案例编号',
          boundary: '根因标签只能来自历史库，无匹配绝不编造；不改单、不关单、不自动派单',
          acceptance: '清单总数等于去重后工单数；同批数据连续复跑三次结果保持一致',
        },
      ],
      methodology: {
        badge: '可控交付方法',
        title: '任务定义方法：交办十问与五条底线',
        summary:
          '每项交给企业 AI 大脑的岗位工作，上线前都先按统一标准明确边界与验收口径，避免“黑盒失控”。',
        toggleLabel: '展开查看「交办十问」与「五条底线」',
        tenQuestionsLabel: '交办十问（开工前必须说清）',
        tenQuestions:
          '要它干什么、谁能启动、开工前要拿到什么、依据什么规矩、分几步干、能查能写什么、结果交成什么样、什么算干对了、什么必须停下来问人、出错怎么查。',
        fiveRulesLabel: '五条不可逾越的底线',
        fiveRules: [
          '输入不齐不开工',
          '只读不改源文件',
          '规则之外必须停',
          '越权要求必须拒绝',
          '全程留痕可追溯',
        ],
      },
    },
    diffSection: {
      title: '为什么不是买一个通用 AI 工具就够了？',
      subtitle:
        '通用软件只卖标准化帐号，不做业务适配，也不负责接通你的内部系统——而企业真正需要的是能落进业务流程的定制方案。',
      cards: [
        {
          id: 'scene-adaptation',
          badge: '差异化优势 · 01',
          title: '深度企业场景适配，按你的方式干活',
          summary:
            '按企业真实业务配置专属知识库、岗位技能与系统连接器——涵盖产品资料、制度文件、报告规范、审查清单与管理口径，让 AI 输出天然符合企业标准。',
          points: [
            '知识库与业务规则按部门隔离授权，避免口径混乱与信息越权',
            '将企业既有模板、报价体系和审查清单沉淀为可复用技能',
            '同一套体系支持从单个部门起步，平滑扩展至全公司多条业务线',
          ],
        },
        {
          id: 'fde-engineering',
          badge: '主打卖点 · FDE 工程化服务',
          title: '量身定制 + FDE 前线工程化交付',
          summary:
            '不同于卖完软件不管落地的通用工具，我们配备 FDE（前线部署工程师）深入企业业务现场，把 AI 真正接进你的生产流程与现有信息系统。',
          points: [
            '场景梳理与定制开发：围绕企业核心卡点梳理业务流并定制工作流与技能',
            '业务系统无缝连接：对接企业既有 ERP、CRM、MES、OA 等内部系统',
            '完整工程交付闭环：负责分级权限设计、测试验收与一线团队落地培训',
          ],
        },
      ],
      conclusion: '为企业量身定制一套面向未来的 AI 解决方案，而不是通用产品。',
      partnerPrompt:
        '你是区域渠道商或行业系统集成商？客户需要定制化与原厂工程支持，通用产品满足不了？',
      partnerActionLabel: '查看渠道与合作伙伴计划',
    },
    securitySection: {
      title: '数据安全与自主可控：管得住，老板才敢用',
      subtitle:
        '覆盖从本地文件解析、敏感数据仿真脱敏、全量合规审计到模型自主选择的全栈安全方案，按企业密级灵活组合。',
      pillars: [
        {
          id: 'local-deploy',
          badge: '本地化部署',
          title: '本地化智能体与文件本地解析',
          description:
            '支持企业私有化部署，业务文件在员工电脑或企业内网解析处理，原始文件不为解析而上传外部平台。',
          highlights: [
            '支持公有云托管、企业内网私有部署与高密级离线环境',
            '系统敏感目录与凭据路径一律硬拦截，不可越权访问',
          ],
        },
        {
          id: 'audit-auth',
          badge: '可控可审计',
          title: '分级授权、先问再做与全量留痕',
          description:
            '按岗位和数据敏感度设定“谁能看什么、能让 AI 做什么”，所有关键操作留痕可审计、可追溯。',
          highlights: [
            '三档操作权限，删除或覆盖文件前明确提示对象并由人确认',
            '保留全流程操作日志，满足企业内部风控与外部合规审计',
          ],
        },
        {
          id: 'synthetic-masking',
          badge: '零泄露防线',
          title: '敏感信息检测与仿真脱敏还原',
          description:
            '调用外部大模型前自动识别客户名、金额、合同主体、证件账号等敏感字段，以仿真数据替换，返回后在本机精准还原。',
          highlights: [
            '大模型全程不接触企业真实敏感业务数据',
            '员工拿到的交付成果自动还原为完整准确的真实业务数据',
          ],
        },
        {
          id: 'model-freedom',
          badge: '模型自主',
          title: '模型自主选择，不绑定单一厂商',
          description:
            '支持按成本与能力自由选用国内外主流大模型或企业自有模型，随时平滑切换，避免被单一云厂商锁定。',
          highlights: [
            '如实说明：调用云端模型时，仅提问与必要上下文发往所选服务商',
            '按部门与岗位统一管理模型白名单与费用额度，投入清晰可控',
          ],
        },
      ],
      localModelOptional: {
        badge: '高密级场景 · 可选增强方案',
        title: '核心机密场景可选配：本地化大模型 / 本地化小模型 + 本地化智能体',
        summary:
          '对于研发图纸、核心报价、机密法务等要求数据 100% 不出企业内网的场景，我们可按企业算力与部署环境评估实施本地大模型或本地化小模型，并在必要时评估业务微调。',
        honestNote:
          '如实说明：受限于本地硬件算力，本地化小模型的复杂推理效果弱于云端旗舰大模型。我们会在售前阶段用企业脱敏资料现场实测，把效果边界与硬件/实施投入讲清楚，供企业按需决策。',
      },
      governanceRules: [
        '分级授权：按岗位与数据密级严控访问范围',
        '先问再做：高危与覆盖操作必须经人工确认',
        '全程留痕：全量日志支撑责任追溯与合规审计',
      ],
    },
    rolloutAndCasesSection: {
      rolloutTitle: '怎么开始，怎么算账？三步跑通投资回报',
      rolloutSubtitle:
        '不要求一次性大投入，从单个部门和高频痛点切入，用实测数据验证回报后再全面推广。',
      rolloutSteps: [
        {
          step: '第一步',
          title: '现场演示：拿真实脱敏资料跑通',
          description:
            '不看空泛 PPT，直接用企业提供的脱敏业务资料，现场从原始文件跑到可验收的业务成果。',
          metricTag: '眼见为实 · 零试错门槛',
        },
        {
          step: '第二步',
          title: '团队试点：新旧并行，用数据算清投入回报',
          description:
            '不推倒重来——选 1 个部门、2–3 个高频任务新旧方式并行对比，真实记录耗时、返工率与复核时间，不达标及时调整，跑通后再固化推广。',
          metricTag: '量化 ROI · 算清每一笔账',
        },
        {
          step: '第三步',
          title: '系统接入与全员推广',
          description:
            '验证回报后由 FDE 团队扩展至更多部门，并按需接入 ERP、CRM、MES、OA 等内部系统，持续沉淀企业 AI 智慧中台。',
          metricTag: '能力复制 · 沉淀长期资产',
        },
      ],
      casesTitle: 'AI 工程交付案例',
      casesSubtitle:
        '因合作方保密要求，客户名称均已脱敏；以下呈现各行业客户交付后的真实工作方式改变。',
      caseLabels: {
        before: '原来的工作',
        bottleneck: '核心卡点',
        built: 'AI 建成了什么',
        impact: '交付后的改变',
      },
      cases: [
        {
          id: 'german-industrial',
          industry: '工业制造 · 500 强',
          client: '某世界 500 强德国工业企业',
          before: '跨部门取数、协调靠人逐个对接',
          bottleneck: '沟通链条长，数据资源难协调',
          built: '企业级智能体平台 + 定制工作流',
          impact: '跨部门数据请求和流转由智能体工作流直接完成，人只处理例外。',
        },
        {
          id: 'electromechanical',
          industry: '机电技术服务',
          client: '某机电技术服务企业',
          before: '资深员工逐项检索 5 万+ SKU 出报价',
          bottleneck: '报价高度依赖个人经验，无法沉淀',
          built: '智能报价系统',
          impact: '自然语言描述需求即得候选零件与报价草案，人只做最终复核。',
        },
        {
          id: 'liquor-group',
          industry: '大型消费上市集团',
          client: '某大型白酒上市集团',
          before: '门店讲解靠导购个人水平，线上详情页千篇一律',
          bottleneck: '体验有瓶颈，缺少差异化载体',
          built: '品牌 IP 智能体',
          impact: '按客户预算和场景推荐并讲述品牌故事，线上线下口径一致。',
        },
        {
          id: 'medical',
          industry: '跨境高端医疗',
          client: '某跨境高端医疗服务机构',
          before: '咨询靠人工接待，专家靠人工排期',
          bottleneck: '信息传递不准，专家难预约',
          built: '医疗规划师智能体 + 专家数字分身',
          impact: '常规咨询和需求梳理由智能体承接，专家只处理复杂个案。',
        },
        {
          id: 'univ-1',
          industry: '985 高校（一）',
          client: '某 985 高校（一）',
          before: '招生、教务、行政咨询分散在多个窗口',
          bottleneck: '人工负荷重，师生找不到统一入口',
          built: '校园智能体：数字人 + RAG 知识库 + AI 中台',
          impact: '一个入口回答并指引办事，覆盖从招生到校园日常服务。',
        },
        {
          id: 'univ-2',
          industry: '985 高校（二）',
          client: '某 985 高校（二）',
          before: '校内制度和办事流程散落在各部门',
          bottleneck: '教学、科研、办公缺少数字化支撑',
          built: '本地大模型 + 校内知识库',
          impact: '统一问答与办事指引，师生自助完成常规事项。',
        },
      ],
      teamBadge: '核心团队背景',
      teamTitle: '兼具顶尖数据基础设施基因与企业前线交付经验',
      teamBody:
        '核心团队成员拥有来自 Google、麻省理工学院和硅谷数据基础设施独角兽 Airbyte 等机构的学习与工作经历，专业覆盖数据基础设施、机器学习、软件工程、企业产品和前线工程交付。',
      disclaimer:
        '说明：EvoWork 的分析与审查结论为辅助意见，由相关负责人复核后采用；不直接控制生产设备。',
    },
    bottomCta: {
      title: '企业不只是使用 AI，更要拥有自己的 AI 能力',
      subtitle:
        '带来一项真实工作，我们用你的脱敏资料现场跑出成果。让每一次业务执行都积累企业的长期资产。',
      primaryLabel: '预约现场演示与方案评估',
      secondaryLabel: '渠道与合作伙伴对接',
      callLabel: `致电咨询 ${SITE_CONFIG.contactPhoneDisplay}`,
    },
  },
  enterprise: {
    eyebrow: 'EvoWork 企业定制方案 · FDE 工程交付',
    title: '为企业量身定制面向未来的 AI 智慧中台',
    subtitle:
      '不仅提供企业级 AI 大脑底座，更由 FDE 前线工程团队深度参与场景梳理、业务系统对接、数据安全治理与试点验收——让每一笔投入都转化为可复制的组织资产。',
    primaryCta: '预约现场演示与方案咨询',
    secondaryCta: '查看数据安全与部署方案',
    fdeSectionTitle: '为什么企业选择 EvoWork 定制方案 + FDE 工程服务？',
    fdeSectionSubtitle: '解决“通用软件买了用不进业务”的最后一公里难题。',
    fdeCards: [
      {
        id: 'fde-custom',
        badge: '主打能力 · 场景量身定制',
        title: '按企业自己的制度、口径与流程配置',
        summary:
          '梳理企业高频业务场景，将产品资料、报价口径、审查清单与报告规范沉淀为企业长期记忆和标准技能。',
        points: [
          '支持按管理、销售、质量、售后、采购法务等部门分批落地',
          '持续把骨干员工的最佳实践沉淀下来，新人随时可复用',
          '每一项交付都按公司统一标准输出，摆脱个人发挥波动',
        ],
      },
      {
        id: 'fde-integration',
        badge: '主打能力 · FDE 工程化交付',
        title: '系统连接、权限设计与验收闭环',
        summary:
          'FDE（前线部署工程师）直接协同企业 IT 与业务团队，打通内部系统并跑通量化 ROI 试点。',
        points: [
          '按需连接 ERP、CRM、MES、OA 及内部数据库，构建端到端工作流',
          '协助完成分级权限架构、合规审计配置与安全红线验收',
          '覆盖一线业务培训与运营陪跑，确保试点后真正用起来',
        ],
      },
    ],
    modesTitle: '按企业数据密级与治理要求，灵活选择部署形态',
    modesSubtitle: '所有方案均保持数据资产归属企业自身，不强迫核心业务文件上传外部平台。',
    modes: [
      {
        id: 'cloud',
        badge: '快速试点',
        title: '企业托管组织版',
        summary: '快速开通企业统一组织空间、集中模型额度与分级授权管理，适合率先在单部门跑通试点。',
        points: [
          '企业统一管理成员权限与模型额度，员工无需各自购买外部账号',
          '原始业务文件在本地解析，不因解析文档而上传原文',
          '支持成员管理、用量预警与离职员工一键收回权限',
        ],
      },
      {
        id: 'private',
        badge: '企业首选',
        title: '企业内网私有化部署',
        summary:
          '将身份管理、长期记忆中台、模型通道、安全策略与审计日志全部部署在企业自有服务器或内网环境。',
        points: [
          '数据出口完全由企业掌控，可对接企业自建模型或获准的外部模型',
          '支持 FDE 深度集成 ERP / CRM / MES / OA 等内网业务系统',
          '人员离职或设备遗失时集中收回全部设备与数据访问权限',
        ],
      },
      {
        id: 'airgapped',
        badge: '高密级专项',
        title: '完全断网离线 + 本地模型部署',
        summary:
          '面向军工、高端制造、政企与高保密研发场景，客户端、知识库、智能体与推理模型全部运行在物理隔离内网。',
        points: [
          '彻底关闭所有公网依赖，核心数据 100% 不出企业边界',
          '支持内网独立分发安装包与经企业审核的专属技能库',
          '结合企业算力条件提供本地模型评估、部署与专项验收',
        ],
      },
    ],
    coreSecurityTitle: '企业核心数据安全与合规治理能力',
    coreSecuritySubtitle:
      '针对企业老板与信息安全团队最关心的泄密风险与审计要求，原生内置全栈防线：',
    coreSecurityCards: [
      {
        id: 'audit-logs',
        badge: '核心能力 · 01',
        title: '全量操作日志与企业合规审计',
        summary:
          '完整保留全流程操作日志，涵盖任务发起、文件读写、系统工具调用、审批决策及策略变更，满足企业长期留痕、责任追溯与内外部合规审计要求。',
        flowSteps: [
          '自动记录员工与管理员关键操作轨迹，支持按部门、成员与时间检索',
          '日志支持集中归档、防篡改留存与定期导出，便于审计核查',
          '异常访问与高危拦截实时留痕，帮助安全团队快速定位与复盘',
        ],
        highlight: '让每一次 AI 业务交付都有据可查、有迹可循',
      },
      {
        id: 'sensitive-masking',
        badge: '核心能力 · 02',
        title: '敏感信息检测与数据仿真脱敏还原',
        summary:
          '在数据发往大模型之前自动识别客户姓名、金额、合同主体、证件与账号等敏感信息，通过仿真技术替换为高保真仿真数据；模型返回结果后，在企业本地自动精准还原真实数据。',
        flowSteps: [
          '本地自动扫描文档与表格，识别企业自定义及通用敏感字段',
          '通过仿真技术替换为语义一致的仿真值，不向大模型暴露真实敏感数据',
          '大模型返回分析或文档结果后，客户端在本地无缝还原为真实业务数据',
        ],
        highlight: '大模型全程不见真实敏感数据，业务拿到的是完整准确的真实成果',
      },
    ],
    localModelOptional: {
      badge: '可选增强方案 · 机密场景',
      title: '本地化大模型 / 本地化小模型 + 本地化智能体',
      summary:
        '在涉及核心机密、数据严禁出内网的业务场景中，除标准脱敏与私有化方案外，我们也可协助评估并部署本地大模型或本地化小模型（必要时评估微调），配合本地化智能体实现端到端离线运行。',
      honestNote:
        '如实说明：受限于本地算力规模，本地化小模型的综合推理与复杂生成效果不如云端旗舰模型。我们在方案评估阶段会如实演示实测效果，帮助企业按密级与投入回报理性选型。',
    },
    statusTitle: '企业级能力全景清单',
    statusSubtitle: '涵盖组织资产沉淀、FDE 工程交付、安全脱敏、全量审计与灵活部署模式。',
    statusColumns: ['核心能力', '交付方式', '说明'],
    statusRows: [
      {
        capability: '企业长期记忆与专属技能中台',
        status: 'ready',
        statusLabel: '核心内置',
        detail: '持续沉淀知识、经验与做法，按岗位授权共享，人走带不走资产。',
      },
      {
        capability: 'FDE 场景梳理、定制开发与系统集成（ERP/CRM/MES/OA）',
        status: 'ready',
        statusLabel: 'FDE 工程交付',
        detail: '前线部署工程师协助完成业务适配、系统连接、权限设计与测试验收。',
      },
      {
        capability: '全量操作日志留存与企业合规审计',
        status: 'ready',
        statusLabel: '核心内置',
        detail: '保留全流程操作日志，支持企业集中归档、检索溯源与审计导出。',
      },
      {
        capability: '敏感信息检测与仿真脱敏还原',
        status: 'ready',
        statusLabel: '核心内置',
        detail: '调用云端模型前以仿真数据替换敏感信息，返回后在本地自动精准还原。',
      },
      {
        capability: '分级授权、租户管理后台与模型自主切换',
        status: 'ready',
        statusLabel: '核心内置',
        detail: '统一管理成员、部门额度、模型白名单与设备回收，不绑定单一模型商。',
      },
      {
        capability: '高密级本地化模型 / 本地小模型与微调评估',
        status: 'optional',
        statusLabel: '可选增强',
        detail: '针对严禁出网的机密场景按企业算力评估实施，售前如实实测效果边界。',
      },
    ],
    booking: {
      title: '预约现场演示或企业方案评估',
      subtitle:
        '欢迎提供企业脱敏业务资料，我们将安排前线工程与解决方案团队在 1–2 个工作日内联系你，现场跑到可验收成果。',
      expectationsTitle: '预约沟通中你可以获得',
      expectations: [
        '拿你所在企业的真实脱敏业务资料，现场演示从输入到交付成果',
        '单部门试点方案与可量化的投入回报（ROI）测算建议',
        'FDE 系统集成、数据安全脱敏、全量审计与私有化部署专项评估',
      ],
      directPhoneLabel: '预约演示与方案专线：',
      directEmailLabel: '也可以直接发邮件联系解决方案团队：',
      form: {
        nameLabel: '你的姓名',
        namePlaceholder: '例如：张总 / 林明',
        emailLabel: '工作邮箱',
        emailPlaceholder: 'name@company.com',
        companyLabel: '企业名称',
        companyPlaceholder: '例如：星河精密制造',
        teamSizeLabel: '企业规模',
        teamSizeOptions: ['50 人以下', '50 – 200 人', '200 – 1000 人', '1000 人以上'],
        interestsLabel: '你最关注的方向（可多选）',
        interestOptions: [
          '拿脱敏资料做现场演示',
          '部门试点与 ROI 评估',
          'FDE 定制开发与 ERP/CRM/OA 对接',
          '企业私有化部署 / 脱敏与审计日志',
          '机密场景本地模型评估',
        ],
        notesLabel: '业务场景与诉求说明（选填）',
        notesPlaceholder:
          '例如：我们希望把资深销售的报价经验和法务合同审查标准沉淀进企业 AI 大脑，并接入现有 CRM…',
        consentText: '我同意 EvoWork 团队使用上述信息就本次演示与方案评估与我联系。',
        submitLabel: '提交预约申请',
        submittingLabel: '正在提交…',
        previewModeNote: '提交后可直接确认预约信息，或通过下方联系邮箱快速对接。',
        validationName: '请填写你的姓名',
        validationEmail: '请填写有效的工作邮箱地址',
        validationCompany: '请填写企业名称',
        validationConsent: '请先勾选联系授权说明',
        successTitle: '预约信息已收到',
        successBody: '感谢联系！我们的企业方案与 FDE 团队将在 1–2 个工作日内通过工作邮箱回复你。',
        successPreviewBody:
          '你的预约信息已校验完成。点击下方邮箱按钮即可直接将需求发送给我们的企业顾问团队。',
        successReset: '提交另一条预约',
        successSecondaryCta: '了解渠道合作计划',
        errorTitle: '提交暂时没有成功',
        errorFallback: '你的填写内容已保留，请稍后重试，或直接发邮件至',
      },
    },
  },
  partners: {
    eyebrow: 'EvoWork 渠道与合作伙伴计划',
    title: '推通用 AI 工具做不动企业单？用定制化 AI 智慧中台赢下客户',
    subtitle:
      '企业客户不缺“个人聊天软件”，缺的是能接进自家业务、愿意做定制、有工程交付团队兜底的 AI 解决方案。我们面向区域渠道商、行业 ISV 与系统集成商开放深度合作。',
    primaryCta: '申请成为合作伙伴',
    secondaryCta: '查看已验证的 6 大行业案例',
    whyTitle: '为什么渠道伙伴从“推通用工具”转向“推 EvoWork”？',
    whySubtitle:
      '通用产品不做企业定制、缺乏原厂支持、客单薄且容易被替代；EvoWork 帮你把一笔软件转售，做成高粘性的企业解决方案。',
    whyCompare: [
      {
        topic: '面对企业定制诉求',
        genericTool: '只卖标准化账号，不给企业做场景定制和系统对接，客户不愿买单',
        evoworkPartner: '支持按客户业务深度定制知识库、技能与工作流，真正切中老板痛点',
      },
      {
        topic: '原厂售前与交付支持',
        genericTool: '缺少一线工程支持，渠道独自面对客户复杂场景，落地难、易烂尾',
        evoworkPartner: '原厂 FDE 前线工程团队联合支持现场演示、试点跑通与系统集成验收',
      },
      {
        topic: '客单价值与复购粘性',
        genericTool: '价格透明、客单价低，客户随时可换成别家通用工具',
        evoworkPartner:
          '平台 + 定制开发 + 系统集成 + 高密级本地化增强，客单空间大、资产沉淀粘性极高',
      },
    ],
    supportTitle: '我们为渠道与合作伙伴提供四重实打实的支持',
    supportSubtitle: '不只是给一套授权码，而是与合作伙伴并肩拿下标杆客户、复制行业打法。',
    supportCards: [
      {
        id: 'joint-presales',
        badge: '售前联合攻坚',
        title: '原厂 FDE 配合拿脱敏资料做现场演示',
        summary:
          '面对重点企业客户，原厂方案与 FDE 团队可直接配合渠道进场，用客户真实脱敏文件现场跑出可验收成果，大幅缩短成交周期。',
        points: [
          '提供标准化售前演示脚本、ROI 试点测算模板与行业方案包',
          '重点商机提供原厂技术顾问联合答疑与现场 Demo 支持',
        ],
      },
      {
        id: 'fde-delivery',
        badge: '交付工程兜底',
        title: '从单部门试点到 ERP/CRM/OA 深度集成',
        summary:
          '复杂场景定制、业务系统连接与权限审计架构由原厂 FDE 工程团队联合交付或赋能伙伴团队，确保每个项目稳妥验收。',
        points: [
          '清晰划分标准产品、FDE 场景化定制与系统集成交付边界',
          '提供合作伙伴工程赋能培训，帮伙伴逐步建立自有 AI 交付能力',
        ],
      },
      {
        id: 'tiered-margin',
        badge: '分层客单空间',
        title: '标准平台 + 定制服务 + 机密本地化增值',
        summary:
          '从单部门试点起步，随客户扩展至全公司多部门、系统对接及机密场景本地部署，形成持续扩单与长期服务收益。',
        points: [
          '高密级客户可选配私有化部署、脱敏审计及本地化模型评估专项',
          '企业长期记忆沉淀越多，客户续费与扩部门意愿越强',
        ],
      },
      {
        id: 'industry-playbooks',
        badge: '标杆案例背书',
        title: '制造、机电、消费、医疗、高校多行业验证',
        summary:
          '已有世界 500 强工业企业、机电报价、大型白酒集团、高端医疗与 985 高校等真实 AI 工程交付案例，降低客户决策门槛。',
        points: [
          '由来自 Google、麻省理工学院与 Airbyte 的核心工程团队提供底层保障',
          '共享脱敏行业案例库，助力区域伙伴快速切入当地支柱产业',
        ],
      },
    ],
    booking: {
      title: '申请渠道合作或商机联合评估',
      subtitle:
        '如果你手头已有企业客户意向，或希望成为区域/行业合作伙伴，欢迎留下信息，我们将在 1 个工作日内对接沟通。',
      expectationsTitle: '对接后你可以获得',
      expectations: [
        '渠道合作政策、分层报价与联合交付分工说明',
        '针对你所在区域重点行业（如制造、外贸、机电、政务、高校）的切入方案',
        '重点客户商机的原厂 FDE 售前演示排期支持',
      ],
      directPhoneLabel: '渠道合作咨询专线：',
      directEmailLabel: '渠道合作直连邮箱：',
      form: {
        nameLabel: '联系人姓名',
        namePlaceholder: '例如：陈经理',
        emailLabel: '工作邮箱',
        emailPlaceholder: 'partner@company.com',
        companyLabel: '公司 / 渠道名称',
        companyPlaceholder: '例如：温州星河科技',
        teamSizeLabel: '合作类型',
        teamSizeOptions: [
          '区域渠道代理商',
          '行业系统集成商 / ISV',
          '企业数字化咨询伙伴',
          '已有明确客户商机联合打单',
        ],
        interestsLabel: '希望获得的支持（可多选）',
        interestOptions: [
          '了解渠道政策与合作模式',
          '重点客户联合现场演示',
          'FDE 定制开发与系统集成支持',
          '获取脱敏行业方案与案例资料',
        ],
        notesLabel: '区域行业与客户情况简介（选填）',
        notesPlaceholder:
          '例如：我们在温州深耕制造与机电企业信息化，目前有 3 家客户需要做定制报价与合同审查落地…',
        consentText: '我同意 EvoWork 团队使用上述信息就渠道合作事宜与我联系。',
        submitLabel: '提交渠道合作申请',
        submittingLabel: '正在提交…',
        previewModeNote: '提交后可直接确认合作信息，或通过下方渠道邮箱快速联系我们。',
        validationName: '请填写联系人姓名',
        validationEmail: '请填写有效的工作邮箱地址',
        validationCompany: '请填写公司或渠道名称',
        validationConsent: '请先勾选联系授权说明',
        successTitle: '渠道合作申请已收到',
        successBody: '感谢你的关注！我们的渠道负责人将在 1 个工作日内通过工作邮箱与你联系。',
        successPreviewBody:
          '你的合作申请信息已校验完成。点击下方邮箱按钮即可直接发送给我们的渠道合作团队。',
        successReset: '提交另一条申请',
        successSecondaryCta: '查看企业定制方案',
        errorTitle: '提交暂时没有成功',
        errorFallback: '你的填写内容已保留，请稍后重试，或直接发邮件至',
      },
    },
  },
  download: {
    eyebrow: 'EvoWork · 桌面客户端下载',
    title: '获取 EvoWork 客户端，开启团队试点体验',
    subtitle:
      '用于企业试点团队与方案评估人员快速安装接入，支持接入企业部署或使用自有模型密钥先行体验。',
    detectedLabel: '已为你推荐当前系统',
    downloadButton: '立即下载',
    requirementsLabel: '系统要求',
    checksumLabel: '安装说明',
    unavailableNotice:
      '说明：当前提供 Apple 芯片（M1–M4）macOS 与 Windows（64 位）安装包，Intel Mac 与 Linux 版本可按企业交付需求评估提供。',
    platforms: [
      {
        id: 'macos',
        name: 'macOS（Apple 芯片）',
        arch: 'Apple Silicon · DMG 安装包',
        badge: 'Apple Silicon (M 系列)',
        fileName: 'EvoWork-mac-arm64.dmg',
        sizeText: '约 295 MB（安装后即开即用）',
        requirements: 'macOS 13 及以上 · Apple M1 / M2 / M3 / M4',
        url: SITE_CONFIG.links.macArm64Dmg,
        sha256Hint: '首次打开若提示未签名，请按下方一行指引放行即可',
        highlights: [
          '支持接入企业统一策略、知识库与专属技能包',
          '文件在本地解析，支持扫描件识别与操作留痕',
          '支持应用内检查更新，版本策略由企业自主掌控',
        ],
      },
      {
        id: 'windows',
        name: 'Windows（64 位）',
        arch: '64 位 · 向导安装程序',
        badge: 'Windows 10 / 11',
        fileName: 'EvoWork-win-x64-setup.exe',
        sizeText: '向导式安装包（支持自定义安装目录）',
        requirements: 'Windows 10 / 11（64 位）',
        url: SITE_CONFIG.links.windowsSetupExe,
        sha256Hint: '支持选择安装路径、静默更新与企业内网分发',
        highlights: [
          '适配企业主流 Windows 办公电脑，向导式快速部署',
          '支持对接企业私有部署环境与统一模型网关',
          '本地文档解析与标准办公成果交付开箱可用',
        ],
      },
    ],
    unsignedGuide: {
      badge: 'macOS 首次打开必看（临时指引）',
      title: '如果 macOS 提示「已损坏，无法打开」怎么办？',
      subtitle:
        '安装包本身完全正常。因当前测试分发包尚未接入 Apple 正式公证签名，macOS 会拦截首次打开；在「终端」粘贴运行下面这一行即可正常使用（完成正式签名后将取消这一步）。',
      command: 'xattr -cr /Applications/EvoWork.app',
      note: '请先将 EvoWork 拖入「应用程序」文件夹，再打开「终端」粘贴并回车。',
      steps: [
        '双击下载的 .dmg 文件，将 EvoWork 图标拖进「应用程序」文件夹。',
        '打开系统自带的「终端（Terminal）」，复制右侧命令并粘贴回车。',
        '回到「应用程序」双击 EvoWork 即可直接进入工作台。',
      ],
    },
    windowsTip: {
      badge: 'Windows 安装提示',
      title: '遇到系统安全提示时点击「更多信息 → 仍要运行」',
      body: '双击安装向导后可自由选择安装目录和快捷方式；企业批量分发可联系 FDE 团队获取静默部署方案。',
    },
    quickStartTitle: '3 步开启单部门试点体验',
    quickStartSubtitle: '既可直接接入企业部署环境，也可先用自有模型密钥在本地体验核心能力。',
    quickStartSteps: [
      {
        number: '01',
        title: '安装并打开 EvoWork',
        description:
          '安装完成后直接进入工作台，任务资料默认保存在本地独立目录，可在「设置 → 常规」按企业规范调整路径。',
      },
      {
        number: '02',
        title: '连接企业模型通道或模型密钥',
        description:
          '试点阶段可在「设置 → 模型」快速接入企业指定模型服务（支持 DeepSeek、Kimi、GLM 等主流模型），凭据加密存于本机钥匙串。',
        action: {
          label: '查看模型接入配置指南',
          page: 'docs',
          docSlug: 'api-key-setup',
        },
      },
      {
        number: '03',
        title: '用脱敏业务资料跑通首个场景',
        description:
          '导入公司脱敏的招标书、合同或经营报表，验证交付口径与质量；需要多部门落地与系统集成可直接预约 FDE 团队。',
        action: {
          label: '预约 FDE 现场演示与试点支持',
          page: 'enterprise',
          anchor: 'booking',
        },
      },
    ],
  },
  docs: {
    title: '文档中心',
    subtitle:
      '面向企业试点负责人、管理员与业务团队的实用说明：涵盖快速试点、模型接入、业务场景配置与数据安全边界。',
    searchPlaceholder: '搜索文档标题或关键词（如 试点、模型、脱敏、审计、技能）…',
    emptySearch: '没有找到匹配的文档，试试换个关键词，如「试点」「模型」「安全」。',
    onThisPage: '本页目录',
    previousLabel: '上一篇',
    nextLabel: '下一篇',
    groups: [
      { id: 'getting-started', label: '试点与快速开始' },
      { id: 'enterprise-workflows', label: '企业大脑与业务落地' },
      { id: 'security', label: '数据安全与合规治理' },
    ],
    articles: [
      {
        slug: 'quick-start',
        groupId: 'getting-started',
        title: '企业三步试点与客户端安装',
        summary: '如何从单部门、两三个高频场景起步，用真实数据验证企业 AI 大脑的投入回报。',
        readingTime: '约 3 分钟',
        sections: [
          {
            id: 'three-steps',
            heading: '1. 推荐的企业三步落地路径',
            paragraphs: [
              '企业引入 AI 最忌讳一次性盲目铺开。我们推荐按“现场演示 → 团队试点 → 系统接入与推广”的节奏稳步推进：',
            ],
            bullets: [
              '第一步（现场演示）：准备 2–3 份企业脱敏业务资料，由 EvoWork 团队现场从原始资料跑到标准成果。',
              '第二步（团队试点）：选定 1 个核心部门的 2–3 个高频任务，对比试点前后的交付耗时、返工率与复核成本。',
              '第三步（全面推广）：验证 ROI 后扩展至更多部门，并由 FDE 团队按需对接 ERP / CRM / MES / OA。',
            ],
          },
          {
            id: 'install',
            heading: '2. 客户端安装与目录授权',
            paragraphs: [
              '前往「下载」页获取 macOS（Apple 芯片）或 Windows（64 位）安装包。安装后直接进入工作台，业务文件默认仅在本地授权目录中处理。',
            ],
            callout: {
              tone: 'tip',
              title: '先让骨干跑通，再把做法复制给全员',
              body: '试点阶段建议先由 1–2 位业务骨干配置审查清单、报价口径与报告规范，沉淀成企业技能后，再让部门新人按同一标准复用。',
            },
          },
        ],
      },
      {
        slug: 'api-key-setup',
        groupId: 'getting-started',
        title: '模型自主选择与接入配置（DeepSeek / Kimi / GLM）',
        summary: 'EvoWork 不绑定单一模型厂商，企业可按场景与预算自由配置主流大模型或私有模型通道。',
        readingTime: '约 4 分钟',
        sections: [
          {
            id: 'model-freedom',
            heading: '为什么强调模型自主可控？',
            paragraphs: [
              '大模型演进极快，企业不应把自己的知识与流程锁死在某一家模型商上。EvoWork 支持统一接入企业模型网关或自有密钥，随模型迭代随时切换更优底座，同时保留企业积累的全部长期记忆与技能资产。',
            ],
          },
          {
            id: 'deepseek-steps',
            heading: '试点快速接入示例（以 DeepSeek 为例）',
            paragraphs: [
              '企业版通常由管理员在后台统一配置模型与额度；个人评估或前期单机试跑时，也可在「设置 → 模型」直接填入自有密钥：',
            ],
            bullets: [
              '第 1 步：在模型开放平台（如 platform.deepseek.com）创建并复制一把 API 密钥。',
              '第 2 步：确认账户余额充足。',
              '第 3 步：打开 EvoWork「设置 → 模型」，选择对应服务商粘贴密钥并保存。',
              '第 4 步：凭据加密保存在本机系统钥匙串中，界面仅显示后四位。',
            ],
            code: '服务地址: https://api.deepseek.com\n常用模型: deepseek-flash（含图文识别） / deepseek-v4-pro（复杂长文分析）',
          },
          {
            id: 'other-models',
            heading: '支持 Kimi、GLM 及企业私有模型',
            paragraphs: [
              '除 DeepSeek 外，EvoWork 同样适配 Kimi（Moonshot）、GLM（智谱）及兼容接口的企业私有部署模型。机密场景还可联系 FDE 团队评估本地化模型部署。',
            ],
          },
        ],
      },
      {
        slug: 'brain-and-skills',
        groupId: 'enterprise-workflows',
        title: '沉淀长期记忆、定制技能与五部门交付标准',
        summary:
          '如何把骨干经验沉淀为企业长期资产，并在管理、销售、质量、售后与采购法务部门统一落地。',
        readingTime: '约 4 分钟',
        sections: [
          {
            id: 'memory-and-skills',
            heading: '把个人经验转化为可复制的组织资产',
            paragraphs: [
              '员工在 EvoWork 中完成一次高质量的标书响应、合同审查或经营分析后，可将沉淀的规则、检查口径与交付结构提炼为专属技能并按授权共享给部门。新人入职后直接调用，按老员工标准交付，从根本上降低人员流动带来的业务波动。',
            ],
          },
          {
            id: 'five-departments',
            heading: '五大高频业务部门落地点',
            paragraphs: ['以下是企业客户最常率先试点并跑出明确 ROI 的五类业务场景：'],
            bullets: [
              '管理层：汇总各部门报表，输出统一口径的经营分析报告与高层汇报 PPT。',
              '销售：依据招标文件与产品参数库，生成逐条技术响应表与偏离表。',
              '质量：依据客诉、生产与来料记录，形成 8D 报告初稿与质量周报。',
              '售后：分析售后工单导出表，产出高频故障聚类与产品改进建议。',
              '采购 / 法务：对照公司审查清单，生成风险条款表与带批注修订稿。',
            ],
          },
          {
            id: 'scheduled-and-fde',
            heading: '定时任务与 FDE 系统集成',
            paragraphs: [
              '周报、经营简报、合同到期提醒等周期性工作可配置为定时任务自动执行。需要对接 ERP、CRM、MES、OA 等业务系统的企业，可由 FDE 工程团队完成系统连接、权限设计与测试验收。',
            ],
          },
        ],
      },
      {
        slug: 'security-and-boundaries',
        groupId: 'security',
        title: '数据安全架构、脱敏审计与本地模型说明',
        summary:
          '全面说明 EvoWork 的本地化解析、分级授权、仿真脱敏、全量日志审计及本地模型可选增强边界。',
        readingTime: '约 4 分钟',
        sections: [
          {
            id: 'privacy-statement',
            heading: '1. 文件本地解析与明确的数据流向',
            paragraphs: [
              'EvoWork 支持本地化部署，文档解析、扫描件识别、本地整理与定时任务均在员工电脑或企业内网完成，原始文件不会为解析而上传外部平台。',
              '如实说明：当企业选用云端大模型时，提问与必要上下文会发送至企业选定的模型服务商；对于含敏感字段的业务数据，可启用敏感信息检测与仿真脱敏还原。',
            ],
          },
          {
            id: 'masking-and-audit',
            heading: '2. 敏感信息仿真脱敏与全量操作审计',
            paragraphs: [
              '发往大模型前，系统在本地检测客户名、金额、账号、证件等敏感信息，并通过仿真技术替换为仿真数据（大模型全程不接触真实数据）；结果返回后在本地自动精准还原。',
              '所有任务发起、文件访问、工具调用、审批决策与策略变更均保留全量操作日志，满足企业内部风控与合规审计。',
            ],
          },
          {
            id: 'approval-tiers',
            heading: '3. 分级授权与高危操作先问再做',
            paragraphs: [
              '按岗位与数据密级设定访问权限；默认启用「请求批准」机制，删除或覆盖文件前明确提示目标路径并需人工确认；系统敏感目录与密钥路径始终硬拦截。',
            ],
          },
          {
            id: 'local-models-honest',
            heading: '4. 机密场景可选增强：本地化模型说明',
            paragraphs: [
              '核心数据严禁出内网的机密场景，可评估部署本地大模型或本地化小模型 + 本地化智能体，必要时结合业务数据评估微调。受限于本地算力，本地小模型的复杂推理效果弱于云端旗舰模型，售前阶段将使用脱敏资料现场实测并如实说明边界。',
            ],
            callout: {
              tone: 'info',
              title: '审慎应用边界',
              body: 'EvoWork 的分析与审查结论为辅助意见，由相关负责人复核后采用；不直接控制生产设备。',
            },
          },
        ],
      },
    ],
  },
  footer: {
    copyright: '© 2026 EvoWork',
    companyEntity: '核蚁（北京）智能科技有限公司',
    regionalPartnerNote: '浙江区域运营与服务：昊宸（温州）教育科技',
    licenseNote: '企业级 AI 智慧中台 · 为企业量身定制的 AI 解决方案',
    links: [
      { label: '企业方案', page: 'enterprise' },
      { label: '渠道合作', page: 'partners' },
      { label: '下载', page: 'download' },
      { label: '文档中心', page: 'docs', docSlug: 'quick-start' },
      { label: '数据安全', page: 'docs', docSlug: 'security-and-boundaries' },
    ],
  },
  mobileBar: {
    ariaLabel: '快捷联系与预约操作',
    demoLabel: '预约产品演示',
    callLabel: '电话咨询',
  },
};
