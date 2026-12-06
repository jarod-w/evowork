import { SITE_CONFIG } from '../config.js';
import type { SiteContent } from '../types.js';

export const EN_CONTENT: SiteContent = {
  locale: 'en',
  htmlLang: 'en',
  meta: {
    siteName: 'EvoWork',
    tagline: 'An Enterprise, Continuously Growing AI Brain & Intelligence Platform',
    pageTitles: {
      home: 'EvoWork — Enterprise AI Brain & Tailored Intelligence Platform',
      enterprise: 'Enterprise Solutions & FDE Delivery — EvoWork',
      partners: 'Channel & Partner Program — EvoWork',
      download: 'Download — EvoWork',
      docs: 'Documentation — EvoWork',
    },
  },
  common: {
    copied: 'Copied',
    copyCommand: 'Copy command',
    switchLocaleLabel: '中文',
    menuOpen: 'Open navigation menu',
    menuClose: 'Close navigation menu',
  },
  nav: {
    items: [
      { page: 'home', label: 'Home' },
      { page: 'enterprise', label: 'Enterprise' },
      { page: 'partners', label: 'Partners' },
      { page: 'download', label: 'Download' },
      { page: 'docs', label: 'Docs' },
    ],
    partnerCta: 'Partner With Us',
    bookDemo: 'Book Executive Demo',
  },
  home: {
    eyebrow: 'EvoWork · Enterprise AI Intelligence Platform & Tailored Delivery',
    headline: 'An enterprise AI Brain tailored to your business—and growing every day',
    subheadline:
      'EvoWork is not another generic productivity tool. It is a continuously growing enterprise AI Intelligence Platform that captures long-term institutional memory, keeps expertise and client know-how inside your company, and replicates top performers across every team.',
    primaryCta: 'Book a Live Demo & Assessment',
    secondaryCta: 'Become a Channel Partner',
    ledgerCta: 'Calculate Your 3 Business Ledgers',
    trustStrip: [
      'Retains enterprise long-term memory',
      'Replicates top talent across the company',
      'Tailored FDE engineering & system integration',
      'Local-first security, masking & full audit logs',
    ],
    stageCaption:
      'Switch views to see how the Enterprise AI Brain compounds organizational assets across core departments',
    heroViews: [
      {
        id: 'brain-assets',
        tabLabel: 'Enterprise AI Brain · Asset Growth',
        windowTitle: 'EvoWork Enterprise AI Intelligence Platform — Organization Overview',
        statusBadge: 'Compounding · Role-Governed',
        summaryBanner:
          'Not 500 employees using 500 isolated AIs—500 people feeding and sharing one growing corporate intelligence.',
        metrics: [
          {
            label: 'Institutional Memory',
            value: 'Compounding',
            note: 'Products, standards & client know-how retained',
          },
          {
            label: 'Capability Replication',
            value: 'Day-1 Ready',
            note: 'Best practices shared across new & existing staff',
          },
          {
            label: 'Risk & Compliance',
            value: 'Full Audit',
            note: 'Role permissions · synthetic masking · traceable logs',
          },
        ],
        rows: [
          {
            col1: 'Knowledge Retention',
            col2: 'Playbooks, review checklists & pricing logic captured',
            col3: 'Expertise stays when staff leave',
            tone: 'good',
          },
          {
            col1: 'System Integration',
            col2: 'FDE engineers connect ERP, CRM, MES & OA workflows',
            col3: 'Works the way your business runs',
            tone: 'good',
          },
          {
            col1: 'Data Governance',
            col2: 'Local parsing + synthetic masking + full audit logs',
            col3: 'Controlled enough for executives to trust',
            tone: 'neutral',
          },
        ],
        footnote:
          'Every workflow, skill, and standard configured today remains a compounding corporate asset tomorrow.',
      },
      {
        id: 'dept-delivery',
        tabLabel: '5 Core Departments · Standardized Delivery',
        windowTitle: 'EvoWork Departmental Delivery Matrix — Unified Company Standards',
        statusBadge: 'Consistent Output · Manager Reviewed',
        summaryBanner:
          'Embed company pricing rules, quality frameworks, and legal checklists into your AI Brain so every output matches corporate standards.',
        metrics: [
          {
            label: 'Proven Functions',
            value: '5 Core Depts',
            note: 'Management, Sales, Quality, After-Sales, Legal',
          },
          {
            label: 'Output Standard',
            value: 'Unified',
            note: 'Eliminates inconsistent ad-hoc AI outputs',
          },
          {
            label: 'ROI Verification',
            value: 'Measured Pilot',
            note: 'Validated by time, rework & review-hour reductions',
          },
        ],
        rows: [
          {
            col1: 'Sales · Bid Responses',
            col2: 'RFP documents & product spec sheets',
            col3: 'Clause-by-clause response & deviation tables',
            tone: 'good',
          },
          {
            col1: 'Quality · Incidents',
            col2: 'Complaints, production & incoming logs',
            col3: 'Draft 8D reports & weekly quality briefs',
            tone: 'good',
          },
          {
            col1: 'Procurement / Legal',
            col2: 'Vendor contracts & company review checklists',
            col3: 'Risk clause tables & redlined drafts',
            tone: 'warn',
          },
        ],
        footnote:
          'EvoWork outputs serve as decision-support drafts reviewed by responsible managers; it never directly controls production machinery.',
      },
    ],
    painSection: {
      title: 'When employees use personal AI tools, your company builds zero lasting value',
      subtitle:
        'Ad-hoc consumer AI leaves data fragmented, creates inconsistent quality, and exposes your business to talent turnover and compliance risk.',
      fiveProblemsTitle: 'Five recurring problems executives face with ad-hoc AI adoption',
      fiveProblems: [
        'Employees experiment with separate consumer tools—few use them well, and outputs vary wildly',
        'Generic chat answers still leave staff manually reformatting reports, bids, and spreadsheets',
        'Veteran expertise stays inside individual heads—when key people leave, know-how leaves with them',
        'Confidential contracts, pricing, and financials cannot safely be handed to external public platforms',
        'Off-the-shelf software gets purchased without customization or engineering support—and never enters real workflows',
      ],
      comparisonHeading: 'Personal AI Tools vs. EvoWork Enterprise AI Brain',
      columns: ['Dimension', 'Employees Using Personal AI', 'Building with EvoWork AI Brain'],
      rows: [
        {
          dimension: 'Data & Knowledge Asset',
          personalAi:
            'Data stays scattered across individuals, discarded after each chat, never becoming corporate intelligence',
          evoworkBrain:
            'Every task feeds a continuously growing Enterprise AI Brain with long-term memory that learns your business',
          keyTakeaway: 'Knows your business deeper over time',
        },
        {
          dimension: 'Key Talent & Client Retention',
          personalAi:
            'When top performers leave, accumulated know-how and client context walk out the door',
          evoworkBrain:
            'Knowledge, playbooks, capabilities, and client records stay inside your system—turnover cannot take them away',
          keyTakeaway: 'Retain know-how & client context',
        },
        {
          dimension: 'Scaling Organizational Capability',
          personalAi:
            'Critical workflows depend on a handful of senior specialists; onboarding new hires takes months',
          evoworkBrain:
            'New hires step in immediately; one star performer’s method can be replicated across the entire company',
          keyTakeaway: 'Replicate top talent company-wide',
        },
        {
          dimension: 'Long-Term Return on Investment',
          personalAi: 'Generic tools depreciate and reset to zero whenever you switch vendors',
          evoworkBrain:
            'The more your organization uses EvoWork, the smarter your proprietary AI Intelligence Platform becomes',
          keyTakeaway: 'Compounding AI Intelligence Platform',
        },
      ],
      quote:
        'Personal AI optimizes one individual. Enterprises need to accumulate, replicate, and scale institutional intelligence.',
    },
    ledgerSection: {
      badge: 'Executive ROI Calculator · Local Browser Only',
      title: 'Run Your Three Business Ledgers: Cost, Growth & Institutional Assets',
      subtitle:
        'Individual friction compounds into company-level P&L leakage. Enter your own team figures to quantify annual repetitive cost and missed revenue.',
      privacyNote: 'Calculated locally inside your browser—your numbers are never uploaded.',
      unitPerYear: 'K USD / yr',
      kpis: {
        costLabel: 'Cost Ledger',
        costNote: 'Annual labor spent on repetitive work',
        revenueLabel: 'Growth Ledger',
        revenueNote: 'Annual missed revenue from capacity gaps',
        marginLabel: 'Missed Gross Margin',
        marginNote: 'Direct annual gross profit left on the table',
      },
      costLedger: {
        number: '01',
        title: 'Cost Ledger: Labor Absorbed by Low-Value Repetitive Work',
        description:
          'Manual data compilation, report formatting, contract pre-checks, quote cross-checking, and repeated cross-team revisions.',
        headcountLabel: 'Management & office staff',
        headcountUnit: 'people',
        annualCostLabel: 'Avg. loaded annual cost',
        annualCostUnit: 'K USD',
        weeklyHoursLabel: 'Repetitive work per week',
        weeklyHoursUnit: 'hrs',
        backOfficeLabel: 'Back-office headcount',
        backOfficeUnit: 'people',
        tenPercentPrefix: 'Every 10% cut in repetitive work frees ~',
        tenPercentSuffix: ' K USD / yr of capacity; ',
        scalePrefix: 'doubling revenue with linear back-office hiring adds ',
        scaleSuffix: ' K USD / yr in overhead.',
        aiRoleLabel: 'What AI handles: ',
        aiRoleText:
          'Rule-bound work is prepared first by AI to company standards and confirmed by managers—so overhead no longer scales linearly.',
      },
      growthLedger: {
        number: '02',
        title: 'Growth Ledger: Business Missed Due to Team Bottlenecks',
        description:
          'Unfollowed inquiries, slow bid/RFP turnaround, and growth initiatives stalled because analysis depends on a few senior specialists.',
        missedLeadsLabel: 'Unfollowed inquiries / month',
        missedLeadsUnit: 'leads',
        winRateLabel: 'Win rate when followed up',
        winRateUnit: '%',
        dealSizeLabel: 'Average deal size',
        dealSizeUnit: 'K USD',
        marginRateLabel: 'Gross margin',
        marginRateUnit: '%',
        missedSummaryPrefix: 'That equals ',
        missedSummaryMid: ' missed inquiries per year—about ',
        missedSummarySuffix: ' lost deals.',
        aiRoleLabel: 'What AI handles: ',
        aiRoleText:
          'Equips lean teams with veteran-grade market research, customer follow-up, bid drafting, and operating analysis.',
      },
      assetLedger: {
        number: '03',
        title: 'Asset Ledger: Expertise Not Yet Retained Inside Your Company',
        prompt: 'Beyond short-term cash flow, ask three decisive questions:',
        questions: [
          'When a top performer leaves, do their playbooks and client judgment stay inside your company?',
          'Can a new hire immediately apply a veteran finance or legal lead’s review standards?',
          'Are separate departments repeatedly solving the exact same problems from scratch?',
        ],
        aiRoleLabel: 'What AI handles: ',
        aiRoleText:
          'Turns veteran workflows, policies, and domain standards into durable corporate memory and reusable skills.',
      },
      quote:
        'The real value of enterprise AI is decoupling revenue growth from linear headcount and management cost.',
    },
    brainSection: {
      title: 'How your Enterprise AI Brain compounds and scales across every team',
      subtitle:
        'Built as one platform with two surfaces—connecting frontline desktop execution with centralized enterprise governance and memory.',
      twoSurfacesTitle: 'One Platform, Two Surfaces: Frontline Execution + Central Governance',
      twoSurfacesSubtitle:
        'Employees complete real deliverables on their desktop while your organization manages knowledge, skills, permissions, and audit logs centrally.',
      twoSurfaces: [
        {
          id: 'employee-desktop',
          badge: 'Employee Surface · Delivery',
          title: 'Desktop Agent Workspace',
          description:
            'Installed on employee machines. Assign a task in plain language, parse local files, invoke company-approved skills, and deliver ready-to-use Word, Excel, and PowerPoint files.',
          previewTitle: 'EvoWork Desktop · Task & Deliverable View',
          previewStatus: 'Local Parsing · Approved Skills',
          previewItems: [
            {
              label: 'Unified Task Entry',
              detail: 'Reads authorized local folders and runs standardized company skills',
            },
            {
              label: 'Finished Deliverables',
              detail: 'Outputs formatted Word briefs, Excel workbooks, and executive decks',
            },
            {
              label: 'Ask-Before-Acting',
              detail: 'Prompts explicitly before overwriting or deleting any local file',
            },
          ],
        },
        {
          id: 'enterprise-admin',
          badge: 'Enterprise Surface · Control',
          title: 'Enterprise AI Platform Admin Console',
          description:
            'Deployed on-prem or in your private cloud. Centrally manage knowledge bases, skills, role permissions, synthetic masking, full audit trails, and model routing.',
          previewTitle: 'EvoWork Admin · Governance & Asset Console',
          previewStatus: 'Role-Scoped · Full Audit',
          previewItems: [
            {
              label: 'Institutional Memory',
              detail: 'Department-isolated knowledge bases and authorized company-wide skills',
            },
            {
              label: 'Masking & Audit Logs',
              detail:
                'Synthetic replacement for sensitive fields with exportable compliance trails',
            },
            {
              label: 'Models & Quotas',
              detail: 'Vendor-independent model allowlists, budgets, and one-click offboarding',
            },
          ],
        },
      ],
      steps: [
        {
          step: '01',
          title: 'Fed by Real Daily Operations',
          description:
            'As teams handle bids, contract reviews, financial analysis, and quality reports inside EvoWork, every interaction enriches real business context.',
          assetNote: 'Operations continuously nourish the platform',
        },
        {
          step: '02',
          title: 'Retained as Long-Term Memory',
          description:
            'Product specs, internal policies, pricing standards, review checklists, and proven veteran workflows become structured enterprise memory and skills.',
          assetNote: 'Institutional assets remain company-owned',
        },
        {
          step: '03',
          title: 'Smarter About Your Business',
          description:
            'Public LLMs know the internet, not your company. As corporate memory deepens, EvoWork executes strictly according to your rules and standards.',
          assetNote: 'Consistent external quotes, bids & reviews',
        },
        {
          step: '04',
          title: 'Replicated Across Every Employee',
          description:
            'One top specialist’s proven methodology becomes an authorized skill accessible to the whole organization—so new hires deliver at senior standards fast.',
          assetNote: 'Eliminates single-person bottlenecks',
        },
      ],
      quote:
        'Not 500 isolated assistants—one continuously growing corporate intelligence shared across 500 roles.',
      deptTitle: 'Proven Standardized Deliverables Across Five Core Departments',
      deptSubtitle:
        'Configured around each department’s actual data, checklists, and output templates—with scheduled execution for recurring reports.',
      deptColumns: ['Department', 'Business Inputs', 'Enterprise AI Brain Deliverables'],
      departments: [
        {
          department: 'Management',
          input: 'Cross-department operating reports',
          output: 'Executive analysis reports & leadership decks',
        },
        {
          department: 'Sales',
          input: 'RFPs & product spec catalogs',
          output: 'Point-by-point technical response & deviation tables',
        },
        {
          department: 'Quality',
          input: 'Complaints, production & incoming logs',
          output: 'Draft 8D reports & weekly quality summaries',
        },
        {
          department: 'After-Sales',
          input: 'Exported service ticket ledgers',
          output: 'High-frequency fault clustering & improvement proposals',
        },
        {
          department: 'Procurement / Legal',
          input: 'Contract drafts & company checklists',
          output: 'Risk clause tables & annotated redline drafts',
        },
      ],
      scheduleNote:
        'Weekly summaries, management briefs, and renewal reminders can be scheduled to run automatically on cadence.',
      realWorkTitle:
        'How AI Executes Real Work Safely: Inputs, Deliverables, Boundaries & Acceptance',
      realWorkSubtitle:
        'Enterprise AI is not vague prompting—before execution begins, every workflow specifies required inputs, expected outputs, strict red lines, and verification criteria.',
      realWorkLabels: {
        input: 'Inputs',
        deliverable: 'Deliverable',
        boundary: 'Hard Boundary',
        acceptance: 'Acceptance',
      },
      realWorkCases: [
        {
          id: 'travel-reimbursement',
          title: 'Travel Expense Pre-Audit & Triage',
          flowSteps: ['5 Source Docs', 'AI Verification', 'Triaged Ledger', 'Human Sign-off'],
          input:
            'Staff roster, approved travel forms, expense breakdown, invoice list, and company travel policy—refuses to run if any is missing',
          deliverable:
            'Classifies every claim into compliant, over-limit pending approval, or missing/flagged evidence, plus an exception summary',
          boundary:
            'Read-only on source files; never approves, rejects, or pays; immediately halts for human review if duplicate invoices appear',
          acceptance:
            'Every line traces back to source rows; over-limit math reconciles 100%; category counts sum exactly to total claims',
        },
        {
          id: 'ticket-root-cause',
          title: 'Support Ticket Root-Cause Diagnostics',
          flowSteps: ['Tickets & Archive', 'AI Matching', 'Diagnostic List', 'Tier-2 Review'],
          input: 'Current batch of customer support tickets and historical resolved-ticket archive',
          deliverable:
            'Matches each ticket to three closest historical cases with root-cause tags, resolution guidance, and reference IDs',
          boundary:
            'Tags must originate strictly from the archive—zero hallucinated causes; never edits, closes, or dispatches tickets automatically',
          acceptance:
            'Total output count equals deduplicated ticket count; three consecutive runs on the same batch yield consistent results',
        },
      ],
      methodology: {
        badge: 'Controlled Delivery Method',
        title: 'Task Definition Standard: 10 Delegation Questions & 5 Non-Negotiable Guardrails',
        summary:
          'Every workflow assigned to your Enterprise AI Brain passes a clear pre-launch boundary checklist so execution stays predictable and auditable.',
        toggleLabel: 'Inspect the 10 Delegation Questions & 5 Guardrails',
        tenQuestionsLabel: '10 Questions Answered Before Launch',
        tenQuestions:
          'What is the objective, who can trigger it, what inputs are mandatory, which policies govern it, what are the steps, what can be read/written, what is the exact deliverable format, what defines acceptance, when must it stop and ask a human, and how are errors traced.',
        fiveRulesLabel: '5 Non-Negotiable Guardrails',
        fiveRules: [
          'Never start with incomplete inputs',
          'Read-only—never mutate source files',
          'Stop immediately outside defined rules',
          'Reject unauthorized requests',
          'End-to-end traceable audit trail',
        ],
      },
    },
    diffSection: {
      title: 'Why not just buy a generic AI tool?',
      subtitle:
        'Generic subscriptions refuse enterprise customization, skip system integration, and leave adoption to chance.',
      cards: [
        {
          id: 'scene-adaptation',
          badge: 'Differentiator · 01',
          title: 'Tailored Business Adaptation—Built Around Your Rules',
          summary:
            'We configure corporate knowledge bases, role-specific skills, and system connectors around your product catalogs, internal policies, review checklists, and reporting standards.',
          points: [
            'Role-scoped knowledge bases prevent inconsistent external messaging and unauthorized data exposure',
            'Encodes your proven templates, pricing logic, and compliance checklists into reusable company skills',
            'Starts cleanly with one high-value department and scales smoothly across the organization',
          ],
        },
        {
          id: 'fde-engineering',
          badge: 'Flagship Advantage · FDE Engineering',
          title: 'Custom Delivery + Forward Deployed Engineers (FDE)',
          summary:
            'Unlike off-the-shelf vendors that stop at license sales, our Forward Deployed Engineers work side-by-side with your business and IT teams to make AI operational.',
          points: [
            'Workflow & skill engineering tailored directly to your highest-leverage operational bottlenecks',
            'Direct integration with internal ERP, CRM, MES, OA, and proprietary databases',
            'End-to-end delivery covering permission architecture, acceptance testing, and team enablement',
          ],
        },
      ],
      conclusion:
        'A future-ready AI solution tailored to your enterprise—never a one-size-fits-all generic tool.',
      partnerPrompt:
        'Are you a regional reseller or system integrator whose clients demand customization and real engineering support?',
      partnerActionLabel: 'Explore Channel & Partner Program',
    },
    securitySection: {
      title: 'Data Security & Sovereignty: Governable Enough to Trust',
      subtitle:
        'Comprehensive protection spanning local file parsing, synthetic data masking, full compliance audit logs, and full model freedom.',
      pillars: [
        {
          id: 'local-deploy',
          badge: 'Local-First',
          title: 'Local Deployment & On-Device File Parsing',
          description:
            'Supports private enterprise deployment. Documents are parsed locally on employee machines or inside your intranet—never uploaded externally just to be read.',
          highlights: [
            'Flexible deployment: managed cloud, private VPC/on-prem, or air-gapped intranet',
            'Sensitive system folders and credential paths are hard-blocked at all times',
          ],
        },
        {
          id: 'audit-auth',
          badge: 'Auditable Governance',
          title: 'Role-Based Access, Confirmations & Full Audit Logs',
          description:
            'Define who can access what and what AI is allowed to do by role and data sensitivity, with complete operational trails retained for audit.',
          highlights: [
            'Three-tier approval controls with explicit confirmation before file deletion or overwrite',
            'Full operational audit logging for internal risk reviews and external compliance',
          ],
        },
        {
          id: 'synthetic-masking',
          badge: 'Zero-Leakage Layer',
          title: 'Sensitive Data Detection & Synthetic Masking',
          description:
            'Detects sensitive names, financials, contract entities, IDs, and accounts before calling external LLMs—replacing them with realistic synthetic values and restoring real data locally upon return.',
          highlights: [
            'External LLMs never see your genuine confidential business values',
            'Teams receive 100% accurate, locally restored final deliverables',
          ],
        },
        {
          id: 'model-freedom',
          badge: 'No Lock-In',
          title: 'Model Independence—Never Locked to One Vendor',
          description:
            'Select freely across leading domestic, global, or internal LLMs by department and cost tier, switching smoothly as models evolve.',
          highlights: [
            'Full transparency: cloud model calls send only prompts and necessary context to your chosen provider',
            'Centralized model allowlists and departmental quota budgets keep spend predictable',
          ],
        },
      ],
      localModelOptional: {
        badge: 'Optional Enhancement · Classified Workloads',
        title: 'For Strict Confidential Scenarios: Local LLMs / Local Small Models + Local Agents',
        summary:
          'When sensitive R&D, pricing, or legal data must never leave your intranet, we can evaluate and deploy local large or small models alongside local agents—and assess domain fine-tuning where appropriate.',
        honestNote:
          'Transparent note: Due to local hardware constraints, smaller on-premise models deliver lower reasoning depth than flagship cloud models. We benchmark live with your sanitized files before deployment so performance and hardware costs are clear upfront.',
      },
      governanceRules: [
        'Role-based authorization by department and data sensitivity',
        'Ask-before-acting guardrails on destructive or cross-boundary steps',
        'Complete traceable logs built for enterprise compliance audits',
      ],
    },
    rolloutAndCasesSection: {
      rolloutTitle: 'How to Start & Measure ROI in Three Controlled Steps',
      rolloutSubtitle:
        'No blind multi-year gamble—prove measurable return in one department before scaling company-wide.',
      rolloutSteps: [
        {
          step: 'Step 1',
          title: 'Live Demo With Your Sanitized Files',
          description:
            'Skip abstract slides. Bring real sanitized company files and watch EvoWork run from raw inputs to verifiable outputs live.',
          metricTag: 'Zero-Risk Validation',
        },
        {
          step: 'Step 2',
          title: 'Single-Department Parallel Pilot',
          description:
            'Never rip and replace—run 2–3 recurring tasks side-by-side with current methods, measuring cycle time, rework, and review hours before standardizing.',
          metricTag: 'Quantified ROI',
        },
        {
          step: 'Step 3',
          title: 'System Integration & Company-Wide Rollout',
          description:
            'Once ROI is proven, our FDE team expands across departments and connects ERP, CRM, MES, and OA to scale your AI Intelligence Platform.',
          metricTag: 'Compounding Asset',
        },
      ],
      casesTitle: 'AI Engineering Delivery Case Studies',
      casesSubtitle:
        'Client names are anonymized under NDA; each case reflects real operational transformation after delivery.',
      caseLabels: {
        before: 'Previous Workflow',
        bottleneck: 'Bottleneck',
        built: 'What We Built',
        impact: 'Operational Change',
      },
      cases: [
        {
          id: 'german-industrial',
          industry: 'Fortune 500 Manufacturing',
          client: 'Fortune 500 German Industrial Enterprise',
          before: 'Manual person-to-person coordination for cross-department data requests',
          bottleneck: 'Long communication chains and hard-to-coordinate data resources',
          built: 'Enterprise agent platform + custom workflows',
          impact:
            'Cross-department data retrieval and routing executed directly by agent workflows; humans handle exceptions only.',
        },
        {
          id: 'electromechanical',
          industry: 'Industrial Services',
          client: 'Electromechanical Technical Services Company',
          before: 'Senior engineers manually searching 50,000+ SKUs to prepare quotes',
          bottleneck: 'Quoting depended entirely on veteran memory and could not be retained',
          built: 'Intelligent quoting system',
          impact:
            'Natural-language specs yield candidate parts and draft quotes immediately; veterans perform final review only.',
        },
        {
          id: 'liquor-group',
          industry: 'Listed Consumer Group',
          client: 'Major Listed Spirits Group',
          before: 'In-store pitches varied by individual promoter; online pages felt generic',
          bottleneck: 'Customer experience plateaued with no scalable brand carrier',
          built: 'Brand IP Agent',
          impact:
            'Recommends products and tells brand stories tailored to budget and occasion with unified online/offline messaging.',
        },
        {
          id: 'medical',
          industry: 'Premium Healthcare',
          client: 'Cross-Border High-End Medical Institution',
          before: 'Manual patient intake consultations and manual specialist scheduling',
          bottleneck: 'Inconsistent intake details and specialist booking bottlenecks',
          built: 'Medical planner agent + specialist digital twin',
          impact:
            'Routine consultations and intake scoping handled by agents; specialists focus solely on complex cases.',
        },
        {
          id: 'univ-1',
          industry: 'Top 985 University (I)',
          client: 'Leading 985 Research University (I)',
          before: 'Admissions, academic affairs, and admin inquiries scattered across offices',
          bottleneck: 'Heavy staff workload; students and faculty lacked a unified entry point',
          built: 'Campus agent: digital human + RAG knowledge base + AI platform',
          impact:
            'Single entry point answering questions and guiding procedures from admissions to daily campus services.',
        },
        {
          id: 'univ-2',
          industry: 'Top 985 University (II)',
          client: 'Leading 985 Research University (II)',
          before: 'Campus regulations and procedures scattered across departments',
          bottleneck: 'Teaching, research, and admin lacked unified digital guidance',
          built: 'Local LLM + campus knowledge base',
          impact:
            'Unified Q&A and procedure guidance enabling students and faculty to self-serve routine matters.',
        },
      ],
      teamBadge: 'Core Team Background',
      teamTitle: 'Deep Data Infrastructure Pedigree Meets Frontline Enterprise Delivery',
      teamBody:
        'Our core team brings experience from Google, Massachusetts Institute of Technology, and Silicon Valley data infrastructure unicorn Airbyte—spanning data infrastructure, machine learning, software engineering, enterprise products, and forward-deployed delivery.',
      disclaimer:
        'Note: EvoWork analyses and reviews are decision-support recommendations subject to manager sign-off; it does not directly control production equipment.',
    },
    bottomCta: {
      title: 'Don’t just rent AI tools—own your company’s AI capability',
      subtitle:
        'Bring one real business task—we will run your sanitized files live to show verifiable results and turn daily work into lasting corporate assets.',
      primaryLabel: 'Book a Live Demo & Assessment',
      secondaryLabel: 'Explore Channel Partnerships',
      callLabel: `Call ${SITE_CONFIG.contactPhoneDisplay}`,
    },
  },
  enterprise: {
    eyebrow: 'EvoWork Enterprise · Tailored Solutions & FDE Delivery',
    title: 'A Future-Ready AI Intelligence Platform Built Around Your Business',
    subtitle:
      'Beyond the enterprise AI Brain platform itself, our Forward Deployed Engineers partner directly with your business and IT teams on workflow customization, ERP/CRM/MES/OA integration, data security, and ROI-driven pilot acceptance.',
    primaryCta: 'Book Executive Demo & Assessment',
    secondaryCta: 'Review Security & Deployment Options',
    fdeSectionTitle: 'Why Enterprises Choose EvoWork + FDE Engineering Delivery',
    fdeSectionSubtitle:
      'Closing the gap between buying AI software and generating measurable business impact.',
    fdeCards: [
      {
        id: 'fde-custom',
        badge: 'Flagship · Tailored Adaptation',
        title: 'Configured to Your Standards, Terminology & Workflows',
        summary:
          'Encode product specs, pricing logic, legal checklists, and reporting formats into corporate long-term memory and role-specific skills.',
        points: [
          'Rolls out cleanly across Management, Sales, Quality, After-Sales, and Legal/Procurement',
          'Captures veteran know-how permanently so new hires perform at company standards',
          'Enforces consistent corporate quality on every external quote, bid, and document',
        ],
      },
      {
        id: 'fde-integration',
        badge: 'Flagship · FDE Engineering',
        title: 'System Integration, Permission Design & Acceptance Testing',
        summary:
          'Forward Deployed Engineers work directly with your teams to connect internal systems and deliver verified ROI.',
        points: [
          'Integrates ERP, CRM, MES, OA, and internal data repositories into agent workflows',
          'Implements role-based permissions, synthetic masking, and audit logging architecture',
          'Includes hands-on acceptance testing and frontline team enablement training',
        ],
      },
    ],
    modesTitle: 'Deployment Architectures Matched to Your Security Posture',
    modesSubtitle:
      'Every deployment keeps institutional memory and core files under your organization’s control.',
    modes: [
      {
        id: 'cloud',
        badge: 'Fastest Pilot',
        title: 'Managed Enterprise Cloud',
        summary:
          'Launch a governed organization workspace with unified model quotas and role permissions—ideal for fast single-department pilots.',
        points: [
          'Centralized model routing and quotas—no fragmented personal employee accounts',
          'Raw business files are parsed locally on-device rather than uploaded for parsing',
          'Instant member management, spend alerts, and offboarding revocation',
        ],
      },
      {
        id: 'private',
        badge: 'Most Popular',
        title: 'Private On-Prem / VPC Deployment',
        summary:
          'Host identity, corporate long-term memory, model gateway, policy engine, and audit logs entirely inside your own infrastructure.',
        points: [
          'Complete egress control—connect internal LLMs or approved commercial endpoints',
          'Supports deep FDE integration with internal ERP, CRM, MES, and OA systems',
          'Centralized device and session revocation for strict offboarding compliance',
        ],
      },
      {
        id: 'airgapped',
        badge: 'High-Classification',
        title: 'Air-Gapped Intranet + Local Models',
        summary:
          'Designed for classified manufacturing, R&D, and regulated sectors where installers, skills, agents, and inference models stay 100% offline.',
        points: [
          'All external network dependencies disabled with zero fallback to public internet',
          'Internal distribution of desktop packages and vetted enterprise skill catalogs',
          'Hardware sizing, local model deployment, and joint acceptance testing',
        ],
      },
    ],
    coreSecurityTitle: 'Core Enterprise Security & Audit Capabilities',
    coreSecuritySubtitle:
      'Built natively to eliminate data-leakage anxiety and satisfy strict corporate compliance:',
    coreSecurityCards: [
      {
        id: 'audit-logs',
        badge: 'Core Capability · 01',
        title: 'Comprehensive Logging & Enterprise Audit',
        summary:
          'Capture and retain complete operational logs—covering task launches, file access, system tool calls, approval decisions, and policy changes—for full accountability and compliance audits.',
        flowSteps: [
          'Records complete employee and admin activity searchable by department, user, and date',
          'Supports centralized archiving, tamper-evident retention, and scheduled audit exports',
          'Captures blocked high-risk actions and approvals for rapid security reviews',
        ],
        highlight: 'Every AI-assisted business output is traceable and audit-ready',
      },
      {
        id: 'sensitive-masking',
        badge: 'Core Capability · 02',
        title: 'Sensitive Data Detection & Synthetic Masking',
        summary:
          'Automatically detects client names, financials, contract entities, IDs, and accounts before calling external LLMs, replacing them with realistic synthetic values and accurately restoring real values locally upon return.',
        flowSteps: [
          'Scans documents and spreadsheets locally for built-in and custom enterprise sensitive fields',
          'Replaces authentic values with semantically consistent synthetic placeholders before LLM calls',
          'Restores exact original business values seamlessly on-device when results return',
        ],
        highlight:
          'Zero genuine sensitive data exposed to external LLMs—100% accurate real outputs returned',
      },
    ],
    localModelOptional: {
      badge: 'Optional Enhancement · Classified Scenarios',
      title: 'Local Large / Small Models + Local Agents',
      summary:
        'For strictly classified workloads where data must never exit your intranet, we also evaluate and deploy local large or small models alongside local agents, assessing targeted fine-tuning when needed.',
      honestNote:
        'Honest engineering note: Bounded by local hardware compute, smaller local models offer weaker complex reasoning than flagship cloud models. We benchmark live with your sanitized data upfront so tradeoffs and ROI stay transparent.',
    },
    statusTitle: 'Enterprise Capabilities Overview',
    statusSubtitle:
      'End-to-end corporate AI Brain covering institutional memory, FDE engineering, security masking, audit logging, and flexible deployment.',
    statusColumns: ['Capability', 'Delivery', 'Details'],
    statusRows: [
      {
        capability: 'Enterprise Long-Term Memory & Role-Scoped Skills',
        status: 'ready',
        statusLabel: 'Core Platform',
        detail:
          'Retains company expertise and playbooks permanently so turnover never drains capability.',
      },
      {
        capability: 'FDE Workflow Customization & System Integration (ERP/CRM/MES/OA)',
        status: 'ready',
        statusLabel: 'FDE Engineering',
        detail:
          'Forward-deployed engineers deliver custom workflows, system connectors, permissions, and acceptance testing.',
      },
      {
        capability: 'Comprehensive Activity Logging & Enterprise Audit',
        status: 'ready',
        statusLabel: 'Core Platform',
        detail:
          'Complete operational logs retained for centralized archiving, traceability, and audit export.',
      },
      {
        capability: 'Sensitive Data Detection & Synthetic Masking/Restoration',
        status: 'ready',
        statusLabel: 'Core Platform',
        detail:
          'Substitutes synthetic values before cloud LLM calls and restores authentic data locally on return.',
      },
      {
        capability: 'Role Permissions, Admin Console & Model Independence',
        status: 'ready',
        statusLabel: 'Core Platform',
        detail:
          'Unified quota budgets, model allowlists, and device revocation without single-vendor lock-in.',
      },
      {
        capability: 'On-Prem Local LLMs / Small Models & Fine-Tuning Assessment',
        status: 'optional',
        statusLabel: 'Optional Add-On',
        detail:
          'Evaluated and deployed for strictly classified offline workloads with transparent pre-sales benchmarking.',
      },
    ],
    booking: {
      title: 'Book a Live Executive Demo or Solution Assessment',
      subtitle:
        'Bring sanitized business files—our solution and FDE teams will respond within 1–2 business days to demonstrate live end-to-end delivery.',
      expectationsTitle: 'What you will receive',
      expectations: [
        'A live demonstration running your sanitized company files to real deliverables',
        'A single-department pilot blueprint with clear ROI tracking metrics',
        'Architecture review covering FDE integration, synthetic masking, audit logging, and deployment options',
      ],
      directPhoneLabel: 'Direct executive hotline:',
      directEmailLabel: 'Or email our enterprise solutions team directly:',
      form: {
        nameLabel: 'Your name',
        namePlaceholder: 'e.g. Alex Chen',
        emailLabel: 'Work email',
        emailPlaceholder: 'alex@company.com',
        companyLabel: 'Company name',
        companyPlaceholder: 'e.g. Acme Precision Manufacturing',
        teamSizeLabel: 'Company size',
        teamSizeOptions: ['Under 50', '50 – 200', '200 – 1,000', '1,000+'],
        interestsLabel: 'Primary areas of interest',
        interestOptions: [
          'Live demo with sanitized company files',
          'Single-department ROI pilot',
          'FDE customization & ERP/CRM/OA integration',
          'Private deployment, masking & audit logs',
          'Classified local model evaluation',
        ],
        notesLabel: 'Business goals & workflows (optional)',
        notesPlaceholder:
          'e.g. We want to retain veteran quoting expertise and standardize contract reviews across our sales and legal teams…',
        consentText:
          'I agree that the EvoWork team may use these details to respond to my inquiry.',
        submitLabel: 'Request Executive Demo',
        submittingLabel: 'Submitting…',
        previewModeNote:
          'Submit to confirm your details or reach our enterprise team directly via email below.',
        validationName: 'Please enter your name',
        validationEmail: 'Please enter a valid work email address',
        validationCompany: 'Please enter your company name',
        validationConsent: 'Please confirm permission for us to contact you',
        successTitle: 'Request received',
        successBody:
          'Thank you! Our enterprise solutions and FDE team will reply via email within 1–2 business days.',
        successPreviewBody:
          'Your request details are validated. Click the email button below to send your inquiry directly to our enterprise advisors.',
        successReset: 'Submit another request',
        successSecondaryCta: 'Explore Partner Program',
        errorTitle: 'Could not submit right now',
        errorFallback:
          'Your entries are still saved above. Please retry shortly or email us directly at',
      },
    },
  },
  partners: {
    eyebrow: 'EvoWork Channel & Partner Program',
    title: 'Win Enterprise Deals That Generic AI Tools Cannot Close',
    subtitle:
      'Enterprise buyers don’t need another consumer chat license—they pay for tailored solutions that integrate into real operations and come with engineering backing. Partner with EvoWork to deliver high-value corporate AI Intelligence Platforms.',
    primaryCta: 'Apply to Become a Partner',
    secondaryCta: 'See 6 Proven Delivery Cases',
    whyTitle: 'Why Channel Partners Switch From Generic AI Tools to EvoWork',
    whySubtitle:
      'Generic vendors refuse customization, offer thin margins, and leave partners unsupported. EvoWork turns software resale into sticky, high-margin solution delivery.',
    whyCompare: [
      {
        topic: 'Enterprise Customization',
        genericTool:
          'Standardized seats only—no workflow adaptation or system integration, making enterprise deals stall',
        evoworkPartner:
          'Tailors knowledge bases, role skills, and business workflows directly to executive priorities',
      },
      {
        topic: 'Vendor Engineering Backing',
        genericTool: 'Minimal pre-sales or delivery support; partners absorb project risk alone',
        evoworkPartner:
          'Vendor FDE engineers co-deliver live demos, ROI pilots, and complex ERP/CRM/OA integrations',
      },
      {
        topic: 'Deal Size & Account Retention',
        genericTool: 'Commoditized pricing and low switching costs lead to high churn',
        evoworkPartner:
          'Platform + custom engineering + integrations + classified local options drive higher ACV and deep retention',
      },
    ],
    supportTitle: 'Four Pillars of Concrete Partner Enablement',
    supportSubtitle:
      'We work shoulder-to-shoulder with regional resellers, industry ISVs, and integrators to close flagship accounts.',
    supportCards: [
      {
        id: 'joint-presales',
        badge: 'Joint Pre-Sales',
        title: 'Vendor FDE Support for Live Customer Demos',
        summary:
          'For key opportunities, our solution architects and FDEs join you on-site or remotely to run live demos on the customer’s sanitized files.',
        points: [
          'Ready-to-use executive pitch decks, ROI pilot templates, and vertical solution kits',
          'Direct engineering Q&A and live proof-of-value sessions for priority deals',
        ],
      },
      {
        id: 'fde-delivery',
        badge: 'Delivery Assurance',
        title: 'Backed From Pilot to Full System Integration',
        summary:
          'Our FDE team co-delivers complex workflow engineering, permission architecture, and internal system integration—or trains your delivery team.',
        points: [
          'Clear delivery division across core platform, customization, and system integration',
          'Structured enablement to help partners build recurring AI delivery practices',
        ],
      },
      {
        id: 'tiered-margin',
        badge: 'Expanding ACV',
        title: 'Land With One Department, Expand Across the Enterprise',
        summary:
          'Start with a focused pilot and grow naturally into multi-department rollouts, system connectors, and high-classification local enhancements.',
        points: [
          'High-value add-on options for private deployment, synthetic masking, audit, and local models',
          'Compounding institutional memory drives strong multi-year renewals and expansion',
        ],
      },
      {
        id: 'industry-playbooks',
        badge: 'Proven Credibility',
        title: 'Validated Across Manufacturing, Services, Consumer, Medical & Higher Ed',
        summary:
          'Leverage anonymized delivery case studies spanning Fortune 500 manufacturing, industrial quoting, listed consumer groups, healthcare, and top universities.',
        points: [
          'Backed by a core team from Google, Massachusetts Institute of Technology, and Airbyte',
          'Shared anonymized vertical playbooks to penetrate regional anchor industries fast',
        ],
      },
    ],
    booking: {
      title: 'Apply for Channel Partnership or Co-Sell Support',
      subtitle:
        'Have active enterprise opportunities or want to become a regional/vertical partner? Share your details and our partner lead will connect within 1 business day.',
      expectationsTitle: 'What happens next',
      expectations: [
        'Overview of partner tiers, commercial structure, and joint delivery model',
        'Vertical go-to-market playbooks tailored to your regional target industries',
        'Scheduling vendor FDE support for your active customer demo opportunities',
      ],
      directPhoneLabel: 'Partner inquiry hotline:',
      directEmailLabel: 'Direct partner inquiry email:',
      form: {
        nameLabel: 'Contact name',
        namePlaceholder: 'e.g. Jordan Lin',
        emailLabel: 'Work email',
        emailPlaceholder: 'partner@company.com',
        companyLabel: 'Partner / Company name',
        companyPlaceholder: 'e.g. EastTech Solutions',
        teamSizeLabel: 'Partnership type',
        teamSizeOptions: [
          'Regional Reseller',
          'System Integrator / ISV',
          'Digital Consultancy',
          'Active Co-Sell Deal',
        ],
        interestsLabel: 'How can we support you?',
        interestOptions: [
          'Partner program & commercial terms',
          'Joint executive demo for an active lead',
          'FDE customization & ERP/CRM/OA delivery',
          'Industry case studies & sales enablement',
        ],
        notesLabel: 'Region, vertical focus & opportunity notes (optional)',
        notesPlaceholder:
          'e.g. We serve manufacturing and industrial distributors and have 3 clients seeking custom quoting and contract audit workflows…',
        consentText:
          'I agree that the EvoWork team may use these details to discuss partnership opportunities.',
        submitLabel: 'Submit Partner Application',
        submittingLabel: 'Submitting…',
        previewModeNote:
          'Submit to confirm your details or reach our partner team directly via email below.',
        validationName: 'Please enter your name',
        validationEmail: 'Please enter a valid work email address',
        validationCompany: 'Please enter your company name',
        validationConsent: 'Please confirm permission for us to contact you',
        successTitle: 'Partner inquiry received',
        successBody:
          'Thank you! Our partner lead will contact you via email within 1 business day.',
        successPreviewBody:
          'Your partner application details are validated. Click the email button below to send them directly to our partner team.',
        successReset: 'Submit another application',
        successSecondaryCta: 'View Enterprise Solutions',
        errorTitle: 'Could not submit right now',
        errorFallback:
          'Your entries are still saved above. Please retry shortly or email us directly at',
      },
    },
  },
  download: {
    eyebrow: 'EvoWork · Desktop Client Download',
    title: 'Download the EvoWork Client for Team Pilots',
    subtitle:
      'For enterprise pilot teams and evaluators—connect to your corporate deployment or evaluate locally with your chosen model key.',
    detectedLabel: 'Recommended for your system',
    downloadButton: 'Download Now',
    requirementsLabel: 'Requirements',
    checksumLabel: 'Setup note',
    unavailableNotice:
      'Note: Standard installers cover Apple Silicon Macs (M1–M4) and 64-bit Windows. Intel Mac and Linux packages are evaluated on request for enterprise deliveries.',
    platforms: [
      {
        id: 'macos',
        name: 'macOS (Apple Silicon)',
        arch: 'Apple Silicon · DMG Installer',
        badge: 'Apple Silicon (M-Series)',
        fileName: 'EvoWork-mac-arm64.dmg',
        sizeText: '~295 MB (ready to launch)',
        requirements: 'macOS 13 or later · Apple M1 / M2 / M3 / M4',
        url: SITE_CONFIG.links.macArm64Dmg,
        sha256Hint:
          'Unsigned preview build — see the one-line Terminal step below for first launch',
        highlights: [
          'Connects to corporate policies, knowledge bases, and role-scoped skills',
          'On-device document parsing, scan reading, and full activity tracing',
          'Update policy controlled by your enterprise administrator',
        ],
      },
      {
        id: 'windows',
        name: 'Windows (64-bit)',
        arch: '64-bit · Guided Installer',
        badge: 'Windows 10 / 11',
        fileName: 'EvoWork-win-x64-setup.exe',
        sizeText: 'Guided installer with custom directory & shortcuts',
        requirements: 'Windows 10 / 11 (64-bit)',
        url: SITE_CONFIG.links.windowsSetupExe,
        sha256Hint: 'Supports custom folders, silent upgrades, and intranet distribution',
        highlights: [
          'Built for standard enterprise Windows workstations with guided setup',
          'Connects cleanly to private enterprise deployments and model gateways',
          'Local file parsing and standardized corporate outputs ready immediately',
        ],
      },
    ],
    unsignedGuide: {
      badge: 'macOS First Launch Note (Temporary)',
      title: 'Seeing “EvoWork is damaged and can’t be opened” on macOS?',
      subtitle:
        'The installer is completely intact. Because preview builds await formal Apple notarization, macOS blocks the first launch. Run this single command in Terminal after dragging EvoWork into Applications (removed once notarized).',
      command: 'xattr -cr /Applications/EvoWork.app',
      note: 'Drag EvoWork into Applications first, then paste and run this command in Terminal.',
      steps: [
        'Open the downloaded .dmg and drag EvoWork into Applications.',
        'Open Terminal, copy the command on the right, paste it, and press Return.',
        'Open EvoWork from Applications to enter the workspace.',
      ],
    },
    windowsTip: {
      badge: 'Windows Setup Note',
      title: 'Click “More info → Run anyway” if Windows prompts',
      body: 'Pick your folder and shortcuts in the setup wizard; contact our FDE team for enterprise silent rollout packages.',
    },
    quickStartTitle: '3 Steps to Kick Off a Single-Department Pilot',
    quickStartSubtitle:
      'Connect to your enterprise deployment or test locally with your chosen model key.',
    quickStartSteps: [
      {
        number: '01',
        title: 'Install and launch EvoWork',
        description:
          'Open directly into the workspace. Task directories stay neatly isolated locally and can be configured under Settings → General.',
      },
      {
        number: '02',
        title: 'Connect your enterprise model gateway or key',
        description:
          'Configure your approved model provider (DeepSeek, Kimi, GLM, or internal LLM) in Settings → Models; credentials stay encrypted in the OS keychain.',
        action: {
          label: 'Read the model configuration guide',
          page: 'docs',
          docSlug: 'api-key-setup',
        },
      },
      {
        number: '03',
        title: 'Validate with sanitized business files',
        description:
          'Run a sanitized RFP, contract, or operating ledger to evaluate output standards, or book our FDE team for guided multi-department rollout.',
        action: {
          label: 'Book FDE Live Demo & Pilot Support',
          page: 'enterprise',
          anchor: 'booking',
        },
      },
    ],
  },
  docs: {
    title: 'Documentation',
    subtitle:
      'Practical guides for enterprise pilot leads, administrators, and operational teams covering pilots, model freedom, institutional skills, and data governance.',
    searchPlaceholder: 'Search guides (e.g. pilot, model, masking, audit, skills)…',
    emptySearch: 'No matching guides found. Try searching for “pilot”, “model”, or “security”.',
    onThisPage: 'On this page',
    previousLabel: 'Previous',
    nextLabel: 'Next',
    groups: [
      { id: 'getting-started', label: 'Pilot & Getting Started' },
      { id: 'enterprise-workflows', label: 'AI Brain & Department Rollout' },
      { id: 'security', label: 'Data Security & Compliance' },
    ],
    articles: [
      {
        slug: 'quick-start',
        groupId: 'getting-started',
        title: 'Three-Step Enterprise Pilot & Installation',
        summary:
          'How to launch a measurable single-department pilot and prove ROI before company-wide expansion.',
        readingTime: '3 min read',
        sections: [
          {
            id: 'three-steps',
            heading: '1. Proven Three-Step Rollout Path',
            paragraphs: [
              'Start focused and validate real numbers before scaling across the enterprise:',
            ],
            bullets: [
              'Step 1 (Live Demo): Bring 2–3 sanitized company documents and verify end-to-end delivery live.',
              'Step 2 (Measured Pilot): Pick one department and 2–3 recurring tasks; track cycle time, rework rate, and manual review hours.',
              'Step 3 (Scale & Integrate): Expand across departments and let our FDE team integrate ERP, CRM, MES, and OA systems.',
            ],
          },
          {
            id: 'install',
            heading: '2. Desktop Client Setup & Authorized Folders',
            paragraphs: [
              'Download the macOS (Apple Silicon) or Windows (64-bit) installer from the Download page. Local business files are processed strictly inside folders authorized by your policy.',
            ],
            callout: {
              tone: 'tip',
              title: 'Capture veteran expertise first, then replicate',
              body: 'Have 1–2 senior specialists configure your review checklists, pricing logic, and report standards into company skills first—then grant team-wide access so new hires immediately execute to the same standard.',
            },
          },
        ],
      },
      {
        slug: 'api-key-setup',
        groupId: 'getting-started',
        title: 'Model Independence & Setup (DeepSeek / Kimi / GLM)',
        summary:
          'EvoWork avoids single-vendor lock-in—choose commercial or private models freely while retaining all enterprise memory and skills.',
        readingTime: '4 min read',
        sections: [
          {
            id: 'model-freedom',
            heading: 'Why Model Independence Matters for Enterprises',
            paragraphs: [
              'Models advance rapidly, but your institutional knowledge and workflows should belong to you permanently. EvoWork separates your AI Brain assets from any single model vendor so you can upgrade or switch models anytime.',
            ],
          },
          {
            id: 'deepseek-steps',
            heading: 'Quick Evaluation Setup (DeepSeek Example)',
            paragraphs: [
              'In production, tenant admins configure corporate model gateways centrally. For standalone evaluation, paste a key directly under Settings → Models:',
            ],
            bullets: [
              'Step 1: Create an API key in your provider console (e.g. platform.deepseek.com).',
              'Step 2: Confirm account balance is active.',
              'Step 3: Paste the key under EvoWork Settings → Models and save.',
              'Step 4: Keys remain encrypted in your OS keychain and show only the last four digits.',
            ],
            code: 'Service URL: https://api.deepseek.com\nModels: deepseek-flash (vision & daily analysis) / deepseek-v4-pro (complex reasoning)',
          },
          {
            id: 'other-models',
            heading: 'Kimi, GLM, and Private Enterprise Models',
            paragraphs: [
              'EvoWork also supports Kimi (Moonshot), GLM (Zhipu), and compatible internal enterprise models. For air-gapped classified workloads, contact our FDE team for local model evaluation.',
            ],
          },
        ],
      },
      {
        slug: 'brain-and-skills',
        groupId: 'enterprise-workflows',
        title: 'Long-Term Memory, Custom Skills & 5-Department Rollout',
        summary:
          'Turn veteran judgment into shared institutional assets across Management, Sales, Quality, After-Sales, and Legal.',
        readingTime: '4 min read',
        sections: [
          {
            id: 'memory-and-skills',
            heading: 'Convert Individual Know-How Into Shared Corporate Assets',
            paragraphs: [
              'Once a specialist refines a bid response, contract review, or financial report workflow, save those rules and checklists into an enterprise skill shared by role authorization. New employees ramp immediately and turnover no longer disrupts operations.',
            ],
          },
          {
            id: 'five-departments',
            heading: 'Five High-ROI Departmental Scenarios',
            paragraphs: ['Most enterprise pilots start in one of these five proven departments:'],
            bullets: [
              'Management: Cross-department operating reports → executive analysis & leadership decks.',
              'Sales: RFPs & spec sheets → clause-by-clause technical response & deviation tables.',
              'Quality: Complaints & production logs → draft 8D reports & weekly quality briefs.',
              'After-Sales: Service ticket exports → high-frequency fault clustering & improvement proposals.',
              'Procurement / Legal: Contracts & checklists → tiered risk tables & annotated redlines.',
            ],
          },
          {
            id: 'scheduled-and-fde',
            heading: 'Scheduled Cadence & FDE System Integration',
            paragraphs: [
              'Weekly summaries and compliance reminders run automatically on schedule. When teams need direct integration with ERP, CRM, MES, or OA, our FDE engineers deliver the connectors, permission design, and acceptance testing.',
            ],
          },
        ],
      },
      {
        slug: 'security-and-boundaries',
        groupId: 'security',
        title: 'Data Security, Synthetic Masking, Audit Logs & Local Models',
        summary:
          'Complete overview of local parsing, role governance, synthetic masking, full audit logs, and optional local model enhancements.',
        readingTime: '4 min read',
        sections: [
          {
            id: 'privacy-statement',
            heading: '1. Local File Parsing & Transparent Data Flow',
            paragraphs: [
              'EvoWork supports private deployment with on-device or intranet file parsing—raw files are never uploaded externally just to be read.',
              'Transparent note: When using cloud models, prompts and necessary context go to the enterprise’s chosen model provider; enable synthetic masking whenever sensitive fields are involved.',
            ],
          },
          {
            id: 'masking-and-audit',
            heading: '2. Synthetic Data Masking & Comprehensive Audit Logs',
            paragraphs: [
              'Before cloud inference, sensitive names, financials, IDs, and accounts are detected locally and replaced with consistent synthetic values—then automatically restored locally upon return.',
              'Every task, file access, tool action, approval decision, and policy change is logged for enterprise compliance auditing.',
            ],
          },
          {
            id: 'approval-tiers',
            heading: '3. Role-Based Authorization & Ask-Before-Acting',
            paragraphs: [
              'Permissions are governed by role and data classification. Destructive actions prompt explicitly with target paths, and sensitive system/credential paths remain hard-blocked.',
            ],
          },
          {
            id: 'local-models-honest',
            heading: '4. Optional Enhancement: Local Models for Classified Workloads',
            paragraphs: [
              'For strictly offline confidential environments, we assess and deploy local large or small models with local agents and evaluate fine-tuning where appropriate. Because smaller local models trail flagship cloud models on complex reasoning, we benchmark live on sanitized files during pre-sales so expectations stay realistic.',
            ],
            callout: {
              tone: 'info',
              title: 'Responsible Usage Scope',
              body: 'EvoWork analyses and reviews are advisory outputs reviewed by responsible managers; it never directly controls production machinery.',
            },
          },
        ],
      },
    ],
  },
  footer: {
    copyright: '© 2026 EvoWork',
    companyEntity: 'Nucleant (Beijing) AI Technology Co., Ltd.',
    regionalPartnerNote: 'Zhejiang Regional Ops: Haochen (Wenzhou) EdTech',
    licenseNote: 'Enterprise AI Intelligence Platform · Tailored AI Solutions',
    links: [
      { label: 'Enterprise', page: 'enterprise' },
      { label: 'Partners', page: 'partners' },
      { label: 'Download', page: 'download' },
      { label: 'Docs', page: 'docs', docSlug: 'quick-start' },
      { label: 'Data Security', page: 'docs', docSlug: 'security-and-boundaries' },
    ],
  },
  mobileBar: {
    ariaLabel: 'Quick contact actions',
    demoLabel: 'Book Demo',
    callLabel: 'Call Sales',
  },
};
