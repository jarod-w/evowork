/** 原生 Helper 读取的目标语义；不接受模型声明的风险或许可。 */
export interface ComputerUseActionTarget {
  app: string;
  role: string;
  label: string;
  editable: boolean;
}
export type ComputerUseActionCategory =
  | 'local-edit'
  | 'navigation'
  | 'send'
  | 'delete'
  | 'payment'
  | 'appointment'
  | 'upload'
  | 'account'
  | 'install'
  | 'high-impact'
  | 'unknown'
  | 'captcha';
export interface ComputerUseActionRisk {
  category: ComputerUseActionCategory;
  title: string;
  confirmation: boolean;
  blocked: boolean;
}
const RULES: readonly [ComputerUseActionCategory, string, RegExp][] = [
  ['captcha', '验证码需要你手动处理', /captcha|验证码|人机验证|verify you are human/i],
  [
    'high-impact',
    '高影响提交',
    /报税|税务|医疗|处方|诉讼|法律|求职|应聘|tax|medical|prescription|legal|apply for job/i,
  ],
  [
    'payment',
    '付款或金融交易',
    /付款|支付|购买|订阅|转账|交易|下单|结算|pay\b|purchase|buy\b|subscribe|transfer|checkout/i,
  ],
  [
    'appointment',
    '创建、修改或取消预约',
    /预约|预订|取消会议|appointment|booking|reservation|schedule meeting/i,
  ],
  ['delete', '删除数据', /删除|移到废纸篓|清空|移除|注销|delete|trash|erase|remove|clear all/i],
  ['upload', '上传文件', /上传|upload/i],
  [
    'account',
    '账号权限或敏感凭据',
    /登录|授权|权限|密钥|密码|银行卡|sign\s*in|log\s*in|authorize|permission|access token|api key|password|credit card/i,
  ],
  ['install', '安装或修改安全设置', /安装|扩展|安全设置|install|extension|security setting/i],
  [
    'send',
    '发送或提交内容',
    /发送|提交|发布|分享|评论|转发|回复|send|submit|publish|share|post\b|comment|reply|forward/i,
  ],
];

const EDITABLE_ROLES = new Set([
  'AXTextArea',
  'AXTextField',
  'AXSearchField',
  'AXComboBox',
  'AXCell',
]);

const SAFE_NAVIGATION_CLICK_ROLES = new Set([
  'AXTab',
  'AXTabGroup',
  'AXRadioButton',
  'AXCheckBox',
  'AXPopUpButton',
  'AXComboBox',
  'AXDisclosureTriangle',
  'AXRow',
  'AXOutlineRow',
  'AXCell',
  'AXColumn',
  'AXTextField',
  'AXTextArea',
  'AXSearchField',
  'AXToolbarButton',
  'AXIncrementor',
  'AXSlider',
  'AXStepper',
  'AXStaticText',
]);

const SAFE_BUTTON_LABEL =
  /^(?:查找|搜索|筛选|过滤|排序|刷新|新建|打开|返回|上一页|下一页|上一步|展开|收起|折叠|关闭|取消|视图|目录|切换|复制|粘贴|撤销|重做|全选|放大|缩小|居中|加粗|斜体|下划线|search|find|filter|sort|refresh|reload|new|open|back|previous|next|expand|collapse|close|cancel|view|copy|paste|undo|redo|select all)$/i;

/** 启发式仅用来说明风险；安全边界是「无法识别也确认」，不是关键词匹配的准确率。 */
export function assessComputerUseAction(
  name: string,
  args: Readonly<Record<string, unknown>>,
  target: ComputerUseActionTarget,
): ComputerUseActionRisk {
  const result = (category: ComputerUseActionCategory, title: string, confirmation = true) => ({
    category,
    title,
    confirmation,
    blocked: category === 'captcha',
  });
  for (const [category, title, expression] of RULES)
    if (expression.test(target.label)) return result(category, title);
  if (name === 'press_key' && ['Delete', 'Backspace', 'Meta+X'].includes(String(args.key)))
    return result('delete', '删除或剪切内容');
  if (name === 'press_key' && args.key === 'Enter') return result('send', '可能提交内容');
  if (name === 'type_text' && /[\r\n]/.test(String(args.text ?? '')))
    return result('send', '带换行输入可能提交内容');
  if (name === 'scroll' || name === 'select_text')
    return result('navigation', '移动视图或选择文本', false);
  if (
    name === 'press_key' &&
    [
      'Tab',
      'Shift+Tab',
      'Escape',
      'ArrowUp',
      'ArrowDown',
      'ArrowLeft',
      'ArrowRight',
      'Home',
      'End',
      'PageUp',
      'PageDown',
      'Meta+A',
      'Meta+C',
    ].includes(String(args.key))
  )
    return result('navigation', '移动焦点、视图或只读选择', false);
  if (
    name === 'press_key' &&
    ['Meta+Z', 'Meta+Shift+Z'].includes(String(args.key)) &&
    target.editable
  )
    return result('local-edit', '本地撤销或重做', false);
  // 任意已准入应用内的明确可编辑控件常规输入（不含换行/提交键/敏感标签）按常规编辑处理，
  // 避免常规填表与草稿撰写被步步弹窗；真正提交、发送、按 Enter 或删除仍强制单次确认。
  if (
    target.editable &&
    EDITABLE_ROLES.has(target.role) &&
    ['set_value', 'paste', 'type_text'].includes(name)
  )
    return result('local-edit', '本地文本或表单编辑', false);
  // 仅当基于明确 AX 元素（非纯坐标盲点）点击无害导航/选择控件或明确无害按钮标签时，免除额外业务确认；
  // 未知用途的按钮（如“继续”“确定”）或坐标点击继续保守确认。
  if (name === 'click' && args.element_index !== undefined && args.x === undefined) {
    if (SAFE_NAVIGATION_CLICK_ROLES.has(target.role))
      return result('navigation', '选择控件或切换视图', false);
    const trimmed = target.label.trim();
    if (
      ['AXButton', 'AXMenuItem', 'AXMenuButton'].includes(target.role) &&
      trimmed.length > 0 &&
      trimmed.split(/\s*·\s*/).some((segment) => SAFE_BUTTON_LABEL.test(segment.trim()))
    )
      return result('navigation', '常规视图或只读操作', false);
  }
  return result('unknown', '无法可靠判断用途的界面操作');
}
