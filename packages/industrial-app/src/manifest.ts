export type IndustrialDomain =
  'sales' | 'inventory' | 'purchase' | 'plan' | 'mes' | 'qms' | 'finance' | 'boss';

export type DataClassificationLevel =
  | 'public' // 公开产品资料
  | 'office' // 普通办公文件
  | 'contract' // 采购合同
  | 'cost' // 成本明细
  | 'payroll'; // 薪酬资料

export interface RuleParamSpec {
  readonly key: string; // 如 "lens_loss_rate" | "margin_approval_floor" | "price_increase_warn"
  readonly label: string; // 如 "镜片损耗率"
  readonly unit: '%' | 'yuan' | 'days' | 'qty';
  readonly defaultValue: number;
  readonly min: number;
  readonly max: number;
  readonly description: string;
}

export interface ApprovalTriggerSpec {
  readonly id: string;
  readonly metricKey: string; // 如 "marginRatePct" | "priceIncreasePct"
  readonly operator: '<' | '<=' | '>' | '>=';
  readonly thresholdRuleKey: string; // 关联 RuleParamSpec.key
  readonly approverRole: 'boss' | 'dept_lead' | 'finance';
  readonly blockAction: string; // 被阻断动作，如 "export_customer_quote" | "confirm_purchase"
  readonly reasonTemplate: string; // 如 "差额率 {actual}% 低于审批线 {threshold}%，需负责人审批"
}

export interface EntityBindingSpec {
  readonly entity:
    | 'style'
    | 'sku'
    | 'material'
    | 'bom'
    | 'customer'
    | 'supplier'
    | 'subcontractor'
    | 'inventory'
    | 'stock_doc'
    | 'quotation'
    | 'sales_order'
    | 'purchase_order'
    | 'ar'
    | 'ap'
    | 'cash_flow'
    | 'expense'
    | 'fiscal_period';
  readonly access: 'read' | 'read_write';
  readonly sourceMode: 'builtin-ledger' | 'erp-mcp'; // Phase 1 恒为 builtin-ledger
}

export interface IndustrialAppManifest {
  readonly id: string; // 如 "psi.sales-quote" | "psi.inventory" | "psi.purchase" | "psi.finance"
  readonly version: string;
  readonly packId: string; // 商业权益包 ID，如 "pack.psi-core"
  readonly domain: IndustrialDomain;
  readonly name: string;
  readonly summary: string;
  readonly icon: string;
  readonly defaultPositions: readonly string[]; // 默认岗位模板映射：sales / buyer / warehouse / finance / boss
  readonly dataClassification: DataClassificationLevel;
  readonly entities: readonly EntityBindingSpec[];
  readonly ruleParams: readonly RuleParamSpec[];
  readonly engineId: string; // 确定性计算内核 ID（快通道与 MCP 共用）
  readonly skillId: string; // plugins/skills/<skillId>
  readonly agentRoleId: string; // plugins/agents/<agentRoleId>.toml
  readonly approvalTriggers: readonly ApprovalTriggerSpec[];
  readonly workbenchViewId: string; // 注册式业务视图组件 ID
}
export interface EntityFieldExtension {
  readonly key: string; // 存入 PostgreSQL ext_attrs JSONB 的键名
  readonly label: string; // 如 "架型" | "口径 DN" | "批号"
  readonly type: 'string' | 'number' | 'enum' | 'date' | 'boolean';
  readonly enumOptions?: readonly string[] | undefined;
  readonly required?: boolean | undefined;
  readonly showInTable?: boolean | undefined; // 是否自动出现在台账列表列
  readonly includeInExcel?: boolean | undefined; // 是否自动纳入 Excel 导入/导出表头
}

export interface IndustryPackManifest {
  readonly id: string; // 如 "industry.general-psi" | "industry.eyewear-mfg" | "industry.valve-mfg"
  readonly version: string;
  readonly name: string; // 如 "通用进销存" | "眼镜制造" | "阀门制造"
  readonly glossary: {
    readonly itemLabel: string; // 商品 / 款号(SKU) / 图号
    readonly specLabel: string; // 规格 / 镜宽-鼻梁-镜腿 / 口径·压力
    readonly defaultUnit: string; // 件 / 副 / 台 / 双
  };
  /** 零 DDL 扩展：声明各实体的 ext_attrs 字段，由底座自动渲染表单/表格与校验 */
  readonly entityExtensions: Partial<
    Record<'item' | 'partner' | 'quotation_line' | 'purchase_line', readonly EntityFieldExtension[]>
  >;
  /** 确定性策略路由 ID（未指定时回退到 general 默认策略，严禁散落 if(industry===...)） */
  readonly strategies: {
    readonly quoteCalculatorId: string; // 如 "eyewear.quote-calc" | "general.quote-calc"
    readonly purchaseCompareId: string; // 如 "general.purchase-compare"
    readonly inventoryPolicyId: string; // 如 "eyewear.kitting-stock" | "pharma.fefo-stock" | "general.basic-stock"
    readonly defaultCostingMethod:
      'moving_weighted_avg' | 'fifo' | 'fefo' | 'period_weighted_avg' | 'specific_id'; // L1 默认存货计价法，L2 建账时可覆写并锁定
  };
  readonly defaultRules: Readonly<Record<string, number>>; // 行业默认红线与参数初值
  readonly skillIds: readonly string[]; // 行业黑话解析与编排 Skill 列表
  readonly agentRoleIds: readonly string[]; // 行业岗位专家定义
  readonly docTemplates: Readonly<Record<'customer_quote' | 'purchase_order', string>>;
  /** 80/20 原则：仅复杂行业交互按需注册专属视图组件，其余自动走底座通用视图 */
  readonly viewOverrides?:
    | Partial<Record<'psi.sales-quote' | 'psi.inventory' | 'psi.purchase' | 'psi.finance', string>>
    | undefined;
}
