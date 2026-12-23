import {
  Callout,
  Divider,
  Grid,
  H1,
  H2,
  H3,
  Pill,
  Row,
  Stack,
  Table,
  Text,
  useHostTheme,
  useState,
} from "cursor/canvas";
import type { CSSProperties, TextProps } from "cursor/canvas";

type ReactNode = TextProps["children"];

type Screen =
  | "home"
  | "capture"
  | "album"
  | "confirm"
  | "form"
  | "tasks"
  | "task"
  | "artifact"
  | "inbox"
  | "me";
type Approval = "pending" | "approved" | "denied";
type Tab = "home" | "tasks" | "inbox" | "me";

const SCREEN_TAB: Record<Screen, Tab> = {
  home: "home",
  capture: "home",
  album: "home",
  confirm: "home",
  form: "home",
  tasks: "tasks",
  task: "tasks",
  artifact: "tasks",
  inbox: "inbox",
  me: "me",
};

const SCREEN_LABEL: Record<Screen, string> = {
  home: "首页 · 新任务",
  capture: "拍照",
  album: "相册",
  confirm: "确认照片 · 选表单",
  form: "识别结果 · 填表",
  tasks: "任务列表",
  task: "任务详情 · 审批",
  artifact: "产物预览",
  inbox: "收件箱",
  me: "我的 · 设备",
};

const NOTES: Record<
  Screen,
  { purpose: string; points: string[]; source: string }
> = {
  home: {
    purpose: "在手机上发起一个任务，交给指定的电脑执行。",
    points: [
      "输入框上方固定显示执行设备。手机自己不跑任务，必须让用户一眼看到任务会在哪台电脑上执行。",
      "项目默认“不使用项目”，与桌面首页的默认值一致。",
      "权限档默认“请求批准”。手机端不提供“完全放行”，高风险操作一律回到手机上确认。",
      "语音输入是主要输入方式，麦克风放在发送按钮旁。",
      "拍照和相册只放在输入框的“+”里，与文件并列，首页不另设大按钮。选了照片后再决定填表，或作为普通附件随问题一起发送。",
      "执行设备离线时禁用发送，并说明原因，不把任务排进队列后静默等待。",
    ],
    source: "对应桌面 03 首页与 Composer、14 语音输入",
  },
  capture: {
    purpose: "从输入框的“+”进入，调起摄像头拍摄单据。",
    points: [
      "拍摄模式分为文档、票据、名片、普通照片。前三种自动找边、矫正透视、增强对比度，普通照片保持原样。",
      "支持连拍多页，例如一张报销单附三张发票。底部显示已拍张数，拍完统一确认。",
      "拍摄的照片不写入系统相册。照片只在这次任务里使用，避免单据照片散落在手机上。",
      "首次调用摄像头时，系统权限弹窗之前先说明用途。用户拒绝后，入口改为“去设置开启”，不反复弹窗。",
    ],
    source: "新增，手机端特有。图像预处理规则沿用桌面 16 §5.3：有界、确定性处理，不反复重试",
  },
  album: {
    purpose: "从相册选已有的单据照片或截图。",
    points: [
      "使用系统受限相册选择器（iOS PHPicker、Android Photo Picker），只拿到用户选中的照片，不申请整个相册的读取权限。",
      "可多选，最多 9 张。选中顺序就是识别和填表的顺序。",
      "发送前去掉照片里的 GPS 等 EXIF 信息，只保留拍摄时间，供填写日期时参考。",
    ],
    source: "新增，手机端特有",
  },
  confirm: {
    purpose: "确认照片，并选择要填的表单。这一步决定照片发往哪里、由谁识别。",
    points: [
      "表单模板来自已安装的技能（已确认）。技能声明字段、必填项、校验规则和写入目标。选“自动判断”时由模型推荐模板，用户确认后才开始填写。",
      "明确显示识别路径：照片先传到执行设备，存为这次任务的附件，再由电脑上配置的读图模型识别。",
      "识别路径有三种，都在这里说清（已确认）：可读图时直接发照片，并明示照片不做脱敏；模型不支持读图时改用本地 OCR；组织开启“拦截含图片请求”时也改用本地 OCR，识别出的文字按现有规则替换敏感信息。",
      "照片默认不加入资料库。“加入资料库，供以后检索”单独勾选，默认不勾选。",
    ],
    source: "对应桌面 03 §8 模型能力缺失、15 §4.3 读图、16 §3.1 扫描件、26 blockImages",
  },
  form: {
    purpose: "核对模型填好的表单，确认后交给电脑写入目标表格或系统。",
    points: [
      "每个字段标明来源：“识别”表示从图里读到，“推断”表示模型根据内容判断（如费用类别），“需核对”表示识别分数低。",
      "图里没有的必填项留空并标“需要你填写”，不让模型编造内容。",
      "点字段旁的“原图”，可以看到该字段在照片里对应的区域，方便逐项核对金额和编号。",
      "存在“需核对”或空的必填项时，不能提交。提交后由电脑写入 报销台账.xlsx，这一步和其他写文件操作一样需要确认。",
      "表单规则在本地校验，例如合计是否一致、日期是否在报销期限内。校验结果单独显示，不混进模型的回答。",
    ],
    source: "对应桌面 16 §5.3 需核对、10 安全与权限审批；表单模板为新增的技能能力",
  },
  tasks: {
    purpose: "查看所有设备上的任务进度，优先显示需要处理的任务。",
    points: [
      "排序：待你确认在最前，其后是执行中，再按最近活动排序。",
      "每行显示状态、所属项目和执行设备。来自离线设备的任务只显示标题和状态。",
      "筛选只保留四个：全部、执行中、待确认、已完成。项目在桌面上管理，手机只读。",
    ],
    source: "对应桌面 02 §4.3 项目与最近任务、04 任务工作台",
  },
  task: {
    purpose: "在手机上跟进任务、批准操作、追问或中断。这是手机端最重要的一屏。",
    points: [
      "工具调用折叠成一行摘要，例如“读取 3 个文件 · 运行 2 条命令”。手机屏幕放不下完整过程，点开后再看。",
      "审批卡固定在底部输入框上方，说清要执行什么、在哪个目录执行。只提供“拒绝”和“允许本次”。",
      "“本任务内始终允许”留在桌面上设置，避免在手机上误触后放宽权限。",
      "执行中显示“停止”，对应桌面的中断当前回合。",
    ],
    source: "对应桌面 04 任务工作台、10 安全与权限、22 下一步建议",
  },
  artifact: {
    purpose: "查看任务产物，但文件不离开电脑。",
    points: [
      "打开时由电脑生成一份只读预览，手机不缓存原文件。",
      "“转发”只生成分享链接，沿用桌面现有的分享机制。手机相册和文件 App 里不会多出一份副本。",
      "修改文件要在任务里提出要求，由电脑执行。手机端不提供文档编辑器。",
    ],
    source: "对应桌面 08 产物与导入、19 文件生命周期",
  },
  inbox: {
    purpose: "集中显示需要处理的事件，也是推送通知的落地页。",
    points: [
      "事件类型沿用桌面通知中心：待确认、完成或失败、自动化暂停、预算耗尽、触发跳过。",
      "推送只包含标题，不包含对话正文或文件名，与桌面系统通知的规则一致。",
      "每条事件带一个直接操作，例如“追加预算”或“恢复自动化”，不必先进入任务。",
    ],
    source: "对应桌面 02 §5.1 通知中心、07 自动化",
  },
  me: {
    purpose: "管理执行设备、自动化开关和用量。",
    points: [
      "设备是手机端的核心概念：显示哪台电脑在线，以及每台电脑上绑定了哪些自动化。",
      "自动化只支持暂停和恢复。新建或编辑规则在桌面上完成。",
      "用量与预算只读，与桌面“用量与预算”页使用同一份数据。",
    ],
    source: "对应桌面 02 §5.2 设备中心、07 自动化、11 账号与模型",
  },
};

function Icon({ name, size = 20 }: { name: string; size?: number }) {
  const common = {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.7,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  switch (name) {
    case "home":
      return (
        <svg {...common}>
          <path d="M4 11l8-6 8 6v8a1 1 0 0 1-1 1h-4v-5h-6v5H5a1 1 0 0 1-1-1z" />
        </svg>
      );
    case "tasks":
      return (
        <svg {...common}>
          <path d="M9 6h11M9 12h11M9 18h11" />
          <circle cx="4.5" cy="6" r="1" />
          <circle cx="4.5" cy="12" r="1" />
          <circle cx="4.5" cy="18" r="1" />
        </svg>
      );
    case "inbox":
      return (
        <svg {...common}>
          <path d="M6 9a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6" />
          <path d="M10 19a2 2 0 0 0 4 0" />
        </svg>
      );
    case "me":
      return (
        <svg {...common}>
          <circle cx="12" cy="8" r="4" />
          <path d="M4 20c1.5-4 4.5-5 8-5s6.5 1 8 5" />
        </svg>
      );
    case "mic":
      return (
        <svg {...common}>
          <rect x="9" y="3" width="6" height="11" rx="3" />
          <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
        </svg>
      );
    case "send":
      return (
        <svg {...common}>
          <path d="M12 19V5M6 11l6-6 6 6" />
        </svg>
      );
    case "plus":
      return (
        <svg {...common}>
          <path d="M12 5v14M5 12h14" />
        </svg>
      );
    case "back":
      return (
        <svg {...common}>
          <path d="M15 5l-7 7 7 7" />
        </svg>
      );
    case "stop":
      return (
        <svg {...common}>
          <rect x="7" y="7" width="10" height="10" rx="1.5" />
        </svg>
      );
    case "file":
      return (
        <svg {...common}>
          <path d="M14 3H7a1 1 0 0 0-1 1v16a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V7z" />
          <path d="M14 3v4h4" />
        </svg>
      );
    case "laptop":
      return (
        <svg {...common}>
          <rect x="4" y="5" width="16" height="11" rx="1" />
          <path d="M2 19h20" />
        </svg>
      );
    case "camera":
      return (
        <svg {...common}>
          <path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z" />
          <circle cx="12" cy="13" r="3.5" />
        </svg>
      );
    case "image":
      return (
        <svg {...common}>
          <rect x="3" y="5" width="18" height="14" rx="2" />
          <circle cx="9" cy="10" r="1.5" />
          <path d="M21 16l-5-5-8 8" />
        </svg>
      );
    case "close":
      return (
        <svg {...common}>
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      );
    case "check":
      return (
        <svg {...common}>
          <path d="M5 12l5 5 9-10" />
        </svg>
      );
    case "chevron":
      return (
        <svg {...common}>
          <path d="M9 5l7 7-7 7" />
        </svg>
      );
    default:
      return null;
  }
}

function Dot({ color }: { color: string }) {
  return (
    <span
      style={{
        width: 7,
        height: 7,
        borderRadius: 9999,
        background: color,
        display: "inline-block",
        flexShrink: 0,
      }}
    />
  );
}

function Phone({
  screen,
  go,
  approval,
  setApproval,
  running,
  setRunning,
}: {
  screen: Screen;
  go: (s: Screen) => void;
  approval: Approval;
  setApproval: (a: Approval) => void;
  running: boolean;
  setRunning: (r: boolean) => void;
}) {
  const t = useHostTheme();
  const tab = SCREEN_TAB[screen];

  const frame: CSSProperties = {
    width: 360,
    height: 740,
    borderRadius: 44,
    border: `10px solid ${t.fill.secondary}`,
    background: t.bg.editor,
    overflow: "hidden",
    display: "flex",
    flexDirection: "column",
    color: t.text.primary,
    fontSize: 14,
  };

  const tabs: { id: Tab; label: string; target: Screen; badge?: number }[] = [
    { id: "home", label: "首页", target: "home" },
    { id: "tasks", label: "任务", target: "tasks" },
    {
      id: "inbox",
      label: "收件箱",
      target: "inbox",
      badge: approval === "pending" && running ? 3 : 2,
    },
    { id: "me", label: "我的", target: "me" },
  ];

  const showTabBar = screen === "home" || screen === "tasks" || screen === "inbox" || screen === "me";

  return (
    <div style={frame}>
      <div
        style={{
          height: 40,
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "0 24px",
          fontSize: 12,
          fontWeight: 600,
          flexShrink: 0,
        }}
      >
        <span>14:23</span>
        <span
          style={{
            width: 90,
            height: 24,
            borderRadius: 9999,
            background: t.fill.primary,
          }}
        />
        <span style={{ color: t.text.secondary }}>5G 82%</span>
      </div>

      <div style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column" }}>
        {screen === "home" && <HomeScreen go={go} />}
        {screen === "capture" && <CaptureScreen go={go} />}
        {screen === "album" && <AlbumScreen go={go} />}
        {screen === "confirm" && <ConfirmScreen go={go} />}
        {screen === "form" && <FormScreen go={go} />}
        {screen === "tasks" && <TasksScreen go={go} approval={approval} running={running} />}
        {screen === "task" && (
          <TaskScreen
            go={go}
            approval={approval}
            setApproval={setApproval}
            running={running}
            setRunning={setRunning}
          />
        )}
        {screen === "artifact" && <ArtifactScreen go={go} />}
        {screen === "inbox" && <InboxScreen go={go} pending={approval === "pending" && running} />}
        {screen === "me" && <MeScreen />}
      </div>

      {showTabBar && (
        <div
          style={{
            height: 64,
            borderTop: `1px solid ${t.stroke.tertiary}`,
            display: "grid",
            gridTemplateColumns: "repeat(4, 1fr)",
            flexShrink: 0,
            background: t.bg.chrome,
          }}
        >
          {tabs.map((item) => {
            const active = item.id === tab;
            return (
              <button
                key={item.id}
                onClick={() => go(item.target)}
                style={{
                  background: "transparent",
                  border: "none",
                  color: active ? t.accent.primary : t.text.tertiary,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 3,
                  cursor: "pointer",
                  fontSize: 11,
                  position: "relative",
                }}
              >
                <Icon name={item.id} size={22} />
                {item.label}
                {item.badge ? (
                  <span
                    style={{
                      position: "absolute",
                      top: 8,
                      left: "56%",
                      minWidth: 16,
                      height: 16,
                      borderRadius: 9999,
                      background: t.category.red,
                      color: t.text.onAccent,
                      fontSize: 10,
                      lineHeight: "16px",
                      textAlign: "center",
                      padding: "0 4px",
                    }}
                  >
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function NavBar({
  title,
  onBack,
  trailing,
}: {
  title: string;
  onBack?: () => void;
  trailing?: ReactNode;
}) {
  const t = useHostTheme();
  return (
    <div
      style={{
        height: 48,
        display: "flex",
        alignItems: "center",
        padding: "0 12px",
        gap: 6,
        borderBottom: `1px solid ${t.stroke.tertiary}`,
        flexShrink: 0,
      }}
    >
      {onBack && (
        <button
          onClick={onBack}
          style={{
            background: "transparent",
            border: "none",
            color: t.text.primary,
            cursor: "pointer",
            padding: 4,
            display: "flex",
          }}
        >
          <Icon name="back" />
        </button>
      )}
      <span
        style={{
          fontWeight: 600,
          fontSize: onBack ? 15 : 20,
          paddingLeft: onBack ? 0 : 6,
          flex: 1,
          overflow: "hidden",
          textOverflow: "ellipsis",
          whiteSpace: "nowrap",
        }}
      >
        {title}
      </span>
      {trailing}
    </div>
  );
}

function Chip({ children, strong }: { children: ReactNode; strong?: boolean }) {
  const t = useHostTheme();
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 5,
        height: 26,
        padding: "0 10px",
        borderRadius: 9999,
        border: `1px solid ${t.stroke.secondary}`,
        fontSize: 12,
        color: strong ? t.text.primary : t.text.secondary,
        whiteSpace: "nowrap",
      }}
    >
      {children}
    </span>
  );
}

function RoundButton({
  icon,
  filled,
  onClick,
}: {
  icon: string;
  filled?: boolean;
  onClick?: () => void;
}) {
  const t = useHostTheme();
  return (
    <button
      onClick={onClick}
      style={{
        width: 34,
        height: 34,
        borderRadius: 9999,
        border: filled ? "none" : `1px solid ${t.stroke.secondary}`,
        background: filled ? t.accent.control : "transparent",
        color: filled ? t.text.onAccent : t.text.secondary,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        cursor: "pointer",
        flexShrink: 0,
      }}
    >
      <Icon name={icon} size={18} />
    </button>
  );
}

function HomeScreen({ go }: { go: (s: Screen) => void }) {
  const t = useHostTheme();
  const [sheet, setSheet] = useState(false);
  const suggestions = [
    "把今天收到的合同整理成要点清单",
    "对比采购分析里三家供应商的报价",
    "帮我起草明天周会的议程",
  ];
  return (
    <div style={{ position: "relative", flex: 1, display: "flex", flexDirection: "column" }}>
    <div style={{ padding: "28px 18px 18px", display: "flex", flexDirection: "column", gap: 20 }}>
      <div>
        <div style={{ fontSize: 22, fontWeight: 600 }}>下午好，Jarod</div>
        <div style={{ color: t.text.secondary, marginTop: 4, fontSize: 13 }}>
          任务会在你的电脑上执行，结果回到这里。
        </div>
      </div>

      <div
        style={{
          border: `1px solid ${t.stroke.secondary}`,
          borderRadius: 18,
          padding: 12,
          display: "flex",
          flexDirection: "column",
          gap: 12,
          background: t.bg.elevated,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: t.text.secondary }}>
          <Dot color={t.category.green} />
          在 <span style={{ color: t.text.primary, fontWeight: 600 }}>MacBook-Pro-J</span> 上执行
          <span style={{ marginLeft: "auto", color: t.text.link }}>切换</span>
        </div>
        <div style={{ minHeight: 72, color: t.text.tertiary, fontSize: 15, lineHeight: "22px" }}>
          让 EvoWork 在你的电脑上做点什么…
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <RoundButton icon="plus" onClick={() => setSheet(true)} />
          <Chip>不使用项目</Chip>
          <Chip>请求批准</Chip>
          <span style={{ flex: 1 }} />
          <RoundButton icon="mic" />
          <RoundButton icon="send" filled onClick={() => go("task")} />
        </div>
      </div>

      <div>
        <div style={{ fontSize: 12, color: t.text.tertiary, marginBottom: 6 }}>建议</div>
        {suggestions.map((s) => (
          <div
            key={s}
            style={{
              padding: "12px 2px",
              borderBottom: `1px solid ${t.stroke.tertiary}`,
              display: "flex",
              alignItems: "center",
              gap: 8,
              color: t.text.secondary,
            }}
          >
            <span style={{ flex: 1 }}>{s}</span>
            <Icon name="chevron" size={14} />
          </div>
        ))}
      </div>
    </div>

    {sheet && (
      <div
        onClick={() => setSheet(false)}
        style={{
          position: "absolute",
          inset: 0,
          background: t.fill.primary,
          display: "flex",
          alignItems: "flex-end",
        }}
      >
        <div
          onClick={(e) => e.stopPropagation()}
          style={{
            width: "100%",
            background: t.bg.elevated,
            borderTop: `1px solid ${t.stroke.secondary}`,
            borderRadius: "18px 18px 0 0",
            padding: "8px 0 12px",
          }}
        >
          <div style={{ width: 36, height: 4, borderRadius: 9999, background: t.fill.primary, margin: "0 auto 8px" }} />
          {[
            { icon: "camera", label: "拍照", target: "capture" as Screen },
            { icon: "image", label: "从相册选择", target: "album" as Screen },
            { icon: "file", label: "文件", target: "home" as Screen },
          ].map((a) => (
            <div
              key={a.label}
              onClick={() => {
                setSheet(false);
                go(a.target);
              }}
              style={{ display: "flex", alignItems: "center", gap: 12, padding: "13px 20px", cursor: "pointer" }}
            >
              <Icon name={a.icon} />
              {a.label}
            </div>
          ))}
        </div>
      </div>
    )}
    </div>
  );
}

function PhotoThumb({ kind, w, h }: { kind: "invoice" | "card" | "form" | "scene"; w: number | string; h: number }) {
  const t = useHostTheme();
  const line = (width: string, strong?: boolean) => (
    <div
      style={{
        height: strong ? 5 : 3,
        width,
        borderRadius: 2,
        background: strong ? t.text.tertiary : t.fill.primary,
      }}
    />
  );
  if (kind === "scene") {
    return (
      <div style={{ width: w, height: h, background: t.fill.secondary, display: "flex", alignItems: "flex-end" }}>
        <svg width="100%" height="55%" viewBox="0 0 100 40" preserveAspectRatio="none">
          <path d="M0 40 L30 10 L50 28 L70 14 L100 40 Z" fill={t.fill.primary} />
        </svg>
      </div>
    );
  }
  return (
    <div
      style={{
        width: w,
        height: h,
        background: t.fill.tertiary,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div
        style={{
          width: kind === "card" ? "80%" : "64%",
          height: kind === "card" ? "48%" : "82%",
          background: t.bg.editor,
          border: `1px solid ${t.stroke.secondary}`,
          borderRadius: 2,
          padding: 5,
          display: "flex",
          flexDirection: "column",
          gap: 4,
        }}
      >
        {line("60%", true)}
        {line("90%")}
        {line("75%")}
        {kind !== "card" && line("85%")}
        {kind !== "card" && line("50%")}
        {kind === "invoice" && <div style={{ flex: 1 }} />}
        {kind === "invoice" && line("40%", true)}
      </div>
    </div>
  );
}

function CaptureScreen({ go }: { go: (s: Screen) => void }) {
  const t = useHostTheme();
  const [mode, setMode] = useState("票据");
  const [shots, setShots] = useState(0);
  return (
    <div style={{ flex: 1, display: "flex", flexDirection: "column", background: t.bg.chrome }}>
      <div style={{ display: "flex", alignItems: "center", padding: "8px 14px" }}>
        <button
          onClick={() => go("home")}
          style={{ background: "transparent", border: "none", color: t.text.primary, cursor: "pointer", display: "flex" }}
        >
          <Icon name="close" />
        </button>
        <span style={{ flex: 1, textAlign: "center", fontSize: 12, color: t.text.secondary }}>
          {mode === "普通照片" ? "原样拍摄" : "自动找边 · 矫正透视"}
        </span>
        <span style={{ fontSize: 12, color: t.text.secondary, width: 24 }}>闪光</span>
      </div>

      <div
        style={{
          flex: 1,
          margin: "0 14px",
          borderRadius: 14,
          background: t.fill.secondary,
          position: "relative",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
        }}
      >
        <div style={{ width: "78%", height: "76%", position: "relative" }}>
          <PhotoThumb kind="invoice" w="100%" h={360} />
          {[
            { top: -2, left: -2, b: "borderTop", s: "borderLeft" },
            { top: -2, right: -2, b: "borderTop", s: "borderRight" },
            { bottom: -2, left: -2, b: "borderBottom", s: "borderLeft" },
            { bottom: -2, right: -2, b: "borderBottom", s: "borderRight" },
          ].map((c, i) => {
            const { b, s, ...pos } = c;
            return (
              <span
                key={i}
                style={{
                  position: "absolute",
                  width: 22,
                  height: 22,
                  ...pos,
                  [b]: `3px solid ${t.accent.primary}`,
                  [s]: `3px solid ${t.accent.primary}`,
                }}
              />
            );
          })}
        </div>
        <span
          style={{
            position: "absolute",
            bottom: 10,
            fontSize: 12,
            color: t.text.primary,
            background: t.bg.elevated,
            padding: "3px 10px",
            borderRadius: 9999,
          }}
        >
          已识别到单据边缘，保持稳定
        </span>
      </div>

      <div style={{ display: "flex", justifyContent: "center", gap: 14, padding: "12px 0 6px", fontSize: 12 }}>
        {["文档", "票据", "名片", "普通照片"].map((m) => (
          <span
            key={m}
            onClick={() => setMode(m)}
            style={{
              cursor: "pointer",
              color: m === mode ? t.accent.primary : t.text.tertiary,
              fontWeight: m === mode ? 600 : 400,
            }}
          >
            {m}
          </span>
        ))}
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "1fr auto 1fr",
          alignItems: "center",
          padding: "8px 24px 22px",
        }}
      >
        <div
          onClick={() => go("album")}
          style={{
            width: 40,
            height: 40,
            borderRadius: 8,
            overflow: "hidden",
            border: `1px solid ${t.stroke.secondary}`,
            cursor: "pointer",
          }}
        >
          <PhotoThumb kind="scene" w={40} h={40} />
        </div>
        <button
          onClick={() => setShots(shots + 1)}
          style={{
            width: 66,
            height: 66,
            borderRadius: 9999,
            border: `4px solid ${t.text.primary}`,
            background: "transparent",
            padding: 4,
            cursor: "pointer",
          }}
        >
          <span style={{ display: "block", width: "100%", height: "100%", borderRadius: 9999, background: t.text.primary }} />
        </button>
        <div style={{ justifySelf: "end" }}>
          {shots > 0 ? (
            <span
              onClick={() => go("confirm")}
              style={{
                fontSize: 13,
                fontWeight: 600,
                color: t.text.onAccent,
                background: t.accent.control,
                borderRadius: 9999,
                padding: "8px 14px",
                cursor: "pointer",
                whiteSpace: "nowrap",
              }}
            >
              完成 {shots}
            </span>
          ) : (
            <span style={{ fontSize: 11, color: t.text.tertiary }}>可连拍多页</span>
          )}
        </div>
      </div>
    </div>
  );
}

function AlbumScreen({ go }: { go: (s: Screen) => void }) {
  const t = useHostTheme();
  const photos: ("invoice" | "card" | "form" | "scene")[] = [
    "invoice", "scene", "card", "form", "scene", "invoice", "scene", "form", "scene", "card", "scene", "invoice",
  ];
  const [picked, setPicked] = useState<number[]>([0]);
  const toggle = (i: number) =>
    setPicked(picked.includes(i) ? picked.filter((p: number) => p !== i) : [...picked, i]);
  return (
    <>
      <NavBar
        title="选择照片"
        onBack={() => go("home")}
        trailing={
          <span
            onClick={() => picked.length && go("confirm")}
            style={{
              fontSize: 13,
              fontWeight: 600,
              color: picked.length ? t.text.link : t.text.quaternary,
              cursor: "pointer",
            }}
          >
            添加 {picked.length}
          </span>
        }
      />
      <div style={{ fontSize: 11, color: t.text.tertiary, padding: "8px 14px" }}>
        仅可访问你选中的照片 · 发送前移除位置信息
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 2, padding: "0 2px" }}>
        {photos.map((k, i) => {
          const order = picked.indexOf(i);
          return (
            <div key={i} onClick={() => toggle(i)} style={{ position: "relative", cursor: "pointer" }}>
              <PhotoThumb kind={k} w="100%" h={112} />
              <span
                style={{
                  position: "absolute",
                  top: 6,
                  right: 6,
                  width: 20,
                  height: 20,
                  borderRadius: 9999,
                  border: `1.5px solid ${order >= 0 ? "transparent" : t.text.secondary}`,
                  background: order >= 0 ? t.accent.control : t.bg.elevated,
                  color: t.text.onAccent,
                  fontSize: 11,
                  fontWeight: 600,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {order >= 0 ? order + 1 : ""}
              </span>
            </div>
          );
        })}
      </div>
    </>
  );
}

function ConfirmScreen({ go }: { go: (s: Screen) => void }) {
  const t = useHostTheme();
  const templates = ["自动判断", "差旅报销单", "访客登记表", "供应商名片入库", "不填表，作为附件"];
  const [tpl, setTpl] = useState("差旅报销单");
  const [route, setRoute] = useState<"vision" | "noVision" | "blocked">("vision");
  const [library, setLibrary] = useState(false);
  return (
    <>
      <NavBar title="确认照片" onBack={() => go("capture")} />
      <div style={{ flex: 1, overflowY: "auto", padding: 14, display: "flex", flexDirection: "column", gap: 16 }}>
        <div style={{ display: "flex", gap: 8 }}>
          <div style={{ width: 120, borderRadius: 10, overflow: "hidden", border: `1px solid ${t.stroke.secondary}` }}>
            <PhotoThumb kind="invoice" w={120} h={150} />
          </div>
          <div
            style={{
              width: 60,
              height: 150,
              borderRadius: 10,
              border: `1px dashed ${t.stroke.primary}`,
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 4,
              color: t.text.tertiary,
              fontSize: 11,
              cursor: "pointer",
            }}
            onClick={() => go("capture")}
          >
            <Icon name="plus" size={18} />
            再拍
          </div>
          <div style={{ flex: 1, fontSize: 11, color: t.text.tertiary, alignSelf: "flex-end", lineHeight: "16px" }}>
            点照片可裁剪、旋转
          </div>
        </div>

        <div>
          <div style={{ fontSize: 12, color: t.text.tertiary, marginBottom: 8 }}>填写到</div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {templates.map((x) => (
              <span
                key={x}
                onClick={() => setTpl(x)}
                style={{
                  height: 30,
                  padding: "0 12px",
                  borderRadius: 9999,
                  display: "inline-flex",
                  alignItems: "center",
                  fontSize: 13,
                  cursor: "pointer",
                  border: `1px solid ${x === tpl ? t.accent.primary : t.stroke.secondary}`,
                  color: x === tpl ? t.accent.primary : t.text.secondary,
                }}
              >
                {x}
              </span>
            ))}
          </div>
          <div style={{ fontSize: 11, color: t.text.tertiary, marginTop: 6 }}>
            {tpl === "自动判断"
              ? "模型先判断单据类型并推荐表单，你确认后才开始填写"
              : tpl === "不填表，作为附件"
                ? "照片放进输入框，和你的问题一起发送"
                : `来自技能“财务报销助手” · 9 个字段，其中 5 个必填`}
          </div>
        </div>

        <div style={{ borderTop: `1px solid ${t.stroke.tertiary}`, paddingTop: 12, display: "flex", flexDirection: "column", gap: 8 }}>
          <div style={{ fontSize: 12, color: t.text.tertiary }}>识别方式</div>
          <div style={{ display: "flex", alignItems: "flex-start", gap: 8, fontSize: 13 }}>
            <span style={{ color: t.text.secondary, display: "flex", paddingTop: 1 }}>
              <Icon name="laptop" size={16} />
            </span>
            <div style={{ flex: 1, lineHeight: "19px" }}>
              照片传到 MacBook-Pro-J，存为任务附件，
              {route === "vision" ? "由当前读图模型识别并填表" : "由电脑上的本地 OCR 识别文字，再交给当前模型填表"}
            </div>
          </div>
          <div
            style={{
              fontSize: 12,
              lineHeight: "17px",
              color: route === "vision" ? t.text.secondary : t.text.primary,
              border: `1px solid ${route === "vision" ? t.stroke.secondary : t.category.yellow}`,
              borderRadius: 10,
              padding: "8px 10px",
            }}
          >
            {route === "vision" &&
              "照片会原样发送给模型。敏感数据保护不检查图片内容，照片里的身份证号、银行卡号不会被替换。"}
            {route === "noVision" &&
              "当前模型不支持读图，已改用本地 OCR。手写内容和印章可能识别不出，会标为“需核对”。"}
            {route === "blocked" &&
              "组织的数据保护策略不允许向模型发送图片，已改用本地 OCR。照片留在电脑上，识别出的文字按规则替换敏感信息后再发给模型。"}
          </div>
          <div style={{ display: "flex", gap: 10, fontSize: 11 }}>
            <span style={{ color: t.text.tertiary }}>演示：</span>
            {(
              [
                ["vision", "可读图"],
                ["noVision", "模型不支持读图"],
                ["blocked", "组织拦截图片"],
              ] as const
            ).map(([id, label]) => (
              <span
                key={id}
                onClick={() => setRoute(id)}
                style={{ cursor: "pointer", color: route === id ? t.text.primary : t.text.link }}
              >
                {label}
              </span>
            ))}
          </div>
          <div
            onClick={() => setLibrary(!library)}
            style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer", marginTop: 4 }}
          >
            <span
              style={{
                width: 18,
                height: 18,
                borderRadius: 4,
                border: `1.5px solid ${library ? "transparent" : t.stroke.primary}`,
                background: library ? t.accent.control : "transparent",
                color: t.text.onAccent,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {library && <Icon name="check" size={13} />}
            </span>
            加入资料库，供以后检索
          </div>
        </div>
      </div>
      <div style={{ padding: "10px 14px 16px", borderTop: `1px solid ${t.stroke.tertiary}` }}>
        <button
          onClick={() => go(tpl === "不填表，作为附件" ? "home" : "form")}
          style={{
            width: "100%",
            height: 44,
            borderRadius: 12,
            border: "none",
            background: t.accent.control,
            color: t.text.onAccent,
            fontSize: 15,
            fontWeight: 600,
            cursor: "pointer",
          }}
        >
          {tpl === "不填表，作为附件" ? "添加到输入框" : "开始识别"}
        </button>
      </div>
    </>
  );
}

type FieldSource = "识别" | "推断" | "需核对" | "需要你填写";

function FormScreen({ go }: { go: (s: Screen) => void }) {
  const t = useHostTheme();
  const initial: { label: string; value: string; source: FieldSource; required?: boolean }[] = [
    { label: "票据类型", value: "增值税电子普通发票", source: "识别" },
    { label: "开票日期", value: "2026-12-18", source: "识别", required: true },
    { label: "销售方", value: "上海锦江之星酒店管理有限公司", source: "识别", required: true },
    { label: "发票号码", value: "24312000000012345?78", source: "需核对", required: true },
    { label: "金额（不含税）", value: "566.04", source: "识别" },
    { label: "税额", value: "33.96", source: "识别" },
    { label: "价税合计", value: "600.00", source: "识别", required: true },
    { label: "费用类别", value: "住宿费", source: "推断" },
    { label: "出差事由", value: "", source: "需要你填写", required: true },
  ];
  const [fields, setFields] = useState(initial);
  const [peek, setPeek] = useState<number | null>(3);
  const [stage, setStage] = useState<"edit" | "approve" | "done">("edit");
  const blocking = fields.filter(
    (f: (typeof initial)[number]) => f.source === "需核对" || (f.required && !f.value),
  ).length;

  const fix = (i: number) => {
    const next = fields.slice();
    const f = fields[i];
    if (f.source === "需核对") next[i] = { ...f, value: "24312000000012345678", source: "识别" };
    if (f.source === "需要你填写") next[i] = { ...f, value: "杭州客户现场实施", source: "识别" };
    setFields(next);
    setPeek(null);
  };

  const tag = (s: FieldSource) => {
    const warn = s === "需核对" || s === "需要你填写";
    return (
      <span
        style={{
          fontSize: 10,
          padding: "1px 6px",
          borderRadius: 4,
          border: `1px solid ${warn ? t.category.yellow : t.stroke.secondary}`,
          color: warn ? t.text.primary : t.text.tertiary,
          whiteSpace: "nowrap",
        }}
      >
        {s}
      </span>
    );
  };

  return (
    <>
      <NavBar title="差旅报销单" onBack={() => go("confirm")} trailing={<span style={{ fontSize: 11, color: t.text.tertiary }}>第 1/1 张</span>} />
      <div style={{ flex: 1, overflowY: "auto" }}>
        <div style={{ padding: "10px 14px", display: "flex", gap: 10, alignItems: "center", borderBottom: `1px solid ${t.stroke.tertiary}` }}>
          <div style={{ width: 44, borderRadius: 6, overflow: "hidden", border: `1px solid ${t.stroke.secondary}`, flexShrink: 0 }}>
            <PhotoThumb kind="invoice" w={44} h={56} />
          </div>
          <div style={{ fontSize: 12, lineHeight: "17px", color: t.text.secondary }}>
            已确认 {fields.filter((f: (typeof initial)[number]) => f.value && f.source !== "需核对").length}/{fields.length} 项 · 读图识别
            <br />
            <span style={{ color: t.category.green }}>本地校验：金额 + 税额 = 价税合计</span>
          </div>
        </div>

        {fields.map((f: (typeof initial)[number], i: number) => {
          const warn = f.source === "需核对" || f.source === "需要你填写";
          return (
            <div key={f.label} style={{ padding: "10px 14px", borderBottom: `1px solid ${t.stroke.tertiary}` }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: t.text.tertiary }}>
                <span>
                  {f.label}
                  {f.required && <span style={{ color: t.category.red }}> *</span>}
                </span>
                {tag(f.source)}
                <span style={{ flex: 1 }} />
                {f.source !== "需要你填写" && (
                  <span
                    onClick={() => setPeek(peek === i ? null : i)}
                    style={{ color: t.text.link, cursor: "pointer", fontSize: 11 }}
                  >
                    原图
                  </span>
                )}
              </div>
              <div
                onClick={warn ? () => fix(i) : undefined}
                style={{
                  marginTop: 5,
                  fontSize: 14,
                  fontFamily: /号码|金额|税额|合计/.test(f.label) ? "ui-monospace, Menlo, monospace" : undefined,
                  color: f.value ? t.text.primary : t.text.quaternary,
                  border: warn ? `1px solid ${t.category.yellow}` : "1px solid transparent",
                  borderRadius: 8,
                  padding: warn ? "6px 8px" : "0",
                  cursor: warn ? "pointer" : "default",
                  wordBreak: "break-all",
                }}
              >
                {f.value || "图中没有这一项，点此填写"}
              </div>
              {peek === i && (
                <div
                  style={{
                    marginTop: 8,
                    height: 46,
                    borderRadius: 6,
                    background: t.fill.tertiary,
                    border: `1px solid ${t.stroke.secondary}`,
                    display: "flex",
                    alignItems: "center",
                    padding: "0 10px",
                    fontFamily: "ui-monospace, Menlo, monospace",
                    fontSize: 13,
                    letterSpacing: 1,
                    color: t.text.secondary,
                  }}
                >
                  {f.source === "需核对" ? (
                    <>
                      24312000000012345
                      <span style={{ background: t.category.yellow, color: t.text.onAccent, padding: "0 2px", borderRadius: 2 }}>6</span>
                      78
                      <span style={{ fontSize: 10, marginLeft: "auto", fontFamily: "inherit", letterSpacing: 0 }}>
                        这一位模糊，点上方确认
                      </span>
                    </>
                  ) : (
                    <>原图裁剪区域：{f.value}</>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {stage === "approve" && (
        <div
          style={{
            margin: "8px 12px 0",
            border: `1px solid ${t.category.yellow}`,
            borderRadius: 14,
            padding: 12,
            display: "flex",
            flexDirection: "column",
            gap: 8,
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 600, display: "flex", alignItems: "center", gap: 6 }}>
            <Dot color={t.category.yellow} />
            需要你确认：写入文件
          </div>
          <div style={{ fontSize: 12, color: t.text.secondary }}>在 ~/财务/报销台账.xlsx 末尾追加 1 行（第 15 行）</div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              onClick={() => setStage("edit")}
              style={{ flex: 1, height: 36, borderRadius: 10, border: `1px solid ${t.stroke.secondary}`, background: "transparent", color: t.text.primary, cursor: "pointer" }}
            >
              取消
            </button>
            <button
              onClick={() => setStage("done")}
              style={{ flex: 1, height: 36, borderRadius: 10, border: "none", background: t.accent.control, color: t.text.onAccent, fontWeight: 600, cursor: "pointer" }}
            >
              允许本次
            </button>
          </div>
        </div>
      )}

      <div style={{ padding: "10px 14px 16px", borderTop: stage === "approve" ? "none" : `1px solid ${t.stroke.tertiary}` }}>
        {stage === "done" ? (
          <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
            <span style={{ color: t.category.green, display: "flex" }}>
              <Icon name="check" />
            </span>
            <span style={{ flex: 1 }}>已写入报销台账.xlsx 第 15 行</span>
            <span onClick={() => go("capture")} style={{ color: t.text.link, cursor: "pointer" }}>
              再拍一张
            </span>
          </div>
        ) : stage === "edit" ? (
          <button
            onClick={() => blocking === 0 && setStage("approve")}
            style={{
              width: "100%",
              height: 44,
              borderRadius: 12,
              border: "none",
              background: blocking ? t.fill.secondary : t.accent.control,
              color: blocking ? t.text.tertiary : t.text.onAccent,
              fontSize: 15,
              fontWeight: 600,
              cursor: blocking ? "not-allowed" : "pointer",
            }}
          >
            {blocking ? `还有 ${blocking} 项需要处理` : "确认并写入报销台账"}
          </button>
        ) : null}
      </div>
    </>
  );
}

type TaskRow = {
  title: string;
  status: string;
  color: "yellow" | "blue" | "green" | "red" | "gray";
  meta: string;
  time: string;
  open?: boolean;
};

function TasksScreen({
  go,
  approval,
  running,
}: {
  go: (s: Screen) => void;
  approval: Approval;
  running: boolean;
}) {
  const t = useHostTheme();
  const [filter, setFilter] = useState("全部");
  const mainStatus: Pick<TaskRow, "status" | "color"> =
    !running
      ? { status: "已停止", color: "gray" }
      : approval === "pending"
        ? { status: "待你确认", color: "yellow" }
        : approval === "approved"
          ? { status: "已完成", color: "green" }
          : { status: "等待你的指示", color: "gray" };
  const rows: TaskRow[] = [
    {
      title: "整理 Q4 供应商报价对比表",
      ...mainStatus,
      meta: "采购分析 · MacBook-Pro-J",
      time: "3 分钟前",
      open: true,
    },
    {
      title: "清理下载目录里的重复文件",
      status: "预算耗尽，已暂停",
      color: "red",
      meta: "无项目 · MacBook-Pro-J",
      time: "1 小时前",
    },
    {
      title: "会议录音转成纪要",
      status: "已完成",
      color: "green",
      meta: "产品周会 · MacBook-Pro-J",
      time: "今天 10:12",
    },
    {
      title: "每周一汇总行业新闻",
      status: "已完成 · 自动化",
      color: "green",
      meta: "无项目 · MacBook-Pro-J",
      time: "周一 09:00",
    },
    {
      title: "核对 11 月报销单",
      status: "设备离线",
      color: "gray",
      meta: "财务 · Windows-Office",
      time: "12 月 11 日",
    },
  ];
  return (
    <>
      <NavBar title="任务" trailing={<RoundButton icon="plus" onClick={() => go("home")} />} />
      <div style={{ display: "flex", gap: 6, padding: "10px 14px" }}>
        {["全部", "执行中", "待确认", "已完成"].map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            style={{
              height: 28,
              padding: "0 12px",
              borderRadius: 9999,
              border: `1px solid ${f === filter ? "transparent" : t.stroke.secondary}`,
              background: f === filter ? t.fill.primary : "transparent",
              color: f === filter ? t.text.primary : t.text.secondary,
              fontSize: 12,
              cursor: "pointer",
            }}
          >
            {f}
          </button>
        ))}
      </div>
      {rows.map((r) => (
        <div
          key={r.title}
          onClick={r.open ? () => go("task") : undefined}
          style={{
            padding: "12px 16px",
            borderBottom: `1px solid ${t.stroke.tertiary}`,
            cursor: r.open ? "pointer" : "default",
            opacity: r.color === "gray" && !r.open ? 0.6 : 1,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ flex: 1, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {r.title}
            </span>
            <span style={{ fontSize: 11, color: t.text.tertiary }}>{r.time}</span>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 5, fontSize: 12 }}>
            <Dot color={t.category[r.color]} />
            <span style={{ color: r.color === "yellow" || r.color === "red" ? t.text.primary : t.text.secondary }}>
              {r.status}
            </span>
            <span style={{ color: t.text.tertiary }}>· {r.meta}</span>
          </div>
        </div>
      ))}
    </>
  );
}

function Bubble({ children, mine }: { children: ReactNode; mine?: boolean }) {
  const t = useHostTheme();
  return (
    <div
      style={{
        alignSelf: mine ? "flex-end" : "stretch",
        maxWidth: mine ? "82%" : "100%",
        background: mine ? t.fill.secondary : "transparent",
        borderRadius: 16,
        padding: mine ? "9px 13px" : "2px 0",
        lineHeight: "21px",
      }}
    >
      {children}
    </div>
  );
}

function TaskScreen({
  go,
  approval,
  setApproval,
  running,
  setRunning,
}: {
  go: (s: Screen) => void;
  approval: Approval;
  setApproval: (a: Approval) => void;
  running: boolean;
  setRunning: (r: boolean) => void;
}) {
  const t = useHostTheme();
  const [expanded, setExpanded] = useState(false);
  const active = running && approval !== "denied";
  return (
    <>
      <NavBar
        title="整理 Q4 供应商报价对比表"
        onBack={() => go("tasks")}
        trailing={<span style={{ fontSize: 11, color: t.text.tertiary }}>MacBook-Pro-J</span>}
      />
      <div style={{ flex: 1, overflowY: "auto", padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
        <Bubble mine>把采购分析文件夹里三家供应商的报价合并成一张对比表，标出每项最低价。</Bubble>

        <div
          onClick={() => setExpanded(!expanded)}
          style={{ fontSize: 12, color: t.text.tertiary, cursor: "pointer", display: "flex", alignItems: "center", gap: 4 }}
        >
          <span style={{ transform: expanded ? "rotate(90deg)" : "none", display: "flex" }}>
            <Icon name="chevron" size={12} />
          </span>
          读取 3 个文件 · 运行 1 条命令
        </div>
        {expanded && (
          <div style={{ fontSize: 12, color: t.text.secondary, paddingLeft: 16, display: "flex", flexDirection: "column", gap: 4 }}>
            <span>读取 供应商A报价.xlsx</span>
            <span>读取 供应商B报价.pdf</span>
            <span>读取 供应商C报价.docx</span>
            <span>运行 python inspect_quotes.py</span>
          </div>
        )}

        <Bubble>三份报价共 42 个物料，其中 B 的报价是 PDF 扫描件，我已识别表格。接下来运行合并脚本生成对比表。</Bubble>

        {approval === "approved" && (
          <>
            <div style={{ fontSize: 12, color: t.text.tertiary }}>已允许 · 运行 1 条命令 · 写入 1 个文件</div>
            <Bubble>
              对比表已生成。42 个物料中 A 最低价 19 项，B 15 项，C 8 项；有 3 项 B 未报价，已标灰。
            </Bubble>
            <div
              onClick={() => go("artifact")}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                border: `1px solid ${t.stroke.secondary}`,
                borderRadius: 12,
                padding: "10px 12px",
                cursor: "pointer",
              }}
            >
              <span style={{ color: t.category.green, display: "flex" }}>
                <Icon name="file" />
              </span>
              <div style={{ flex: 1 }}>
                <div style={{ fontWeight: 500 }}>报价对比.xlsx</div>
                <div style={{ fontSize: 11, color: t.text.tertiary }}>~/采购分析 · 新建</div>
              </div>
              <Icon name="chevron" size={14} />
            </div>
          </>
        )}
        {approval === "denied" && (
          <div style={{ fontSize: 12, color: t.text.tertiary }}>你拒绝了这条命令，任务已停下，等待你的下一步指示。</div>
        )}
        {!running && approval === "pending" && (
          <div style={{ fontSize: 12, color: t.text.tertiary }}>你在手机上停止了这个任务，待确认的命令已取消。</div>
        )}
      </div>

      {approval === "pending" && running && (
        <div
          style={{
            margin: "0 12px 10px",
            border: `1px solid ${t.category.yellow}`,
            borderRadius: 14,
            padding: 12,
            display: "flex",
            flexDirection: "column",
            gap: 8,
            background: t.bg.elevated,
          }}
        >
          <div style={{ fontSize: 12, fontWeight: 600, display: "flex", alignItems: "center", gap: 6 }}>
            <Dot color={t.category.yellow} />
            需要你确认：运行命令
          </div>
          <div
            style={{
              fontFamily: "ui-monospace, Menlo, monospace",
              fontSize: 12,
              background: t.fill.tertiary,
              borderRadius: 8,
              padding: "8px 10px",
              wordBreak: "break-all",
            }}
          >
            python merge_quotes.py --out 报价对比.xlsx
          </div>
          <div style={{ fontSize: 11, color: t.text.tertiary }}>在 ~/采购分析 中执行 · 会新建 1 个文件</div>
          <div style={{ display: "flex", gap: 8 }}>
            <button
              onClick={() => setApproval("denied")}
              style={{
                flex: 1,
                height: 38,
                borderRadius: 10,
                border: `1px solid ${t.stroke.secondary}`,
                background: "transparent",
                color: t.text.primary,
                cursor: "pointer",
                fontSize: 14,
              }}
            >
              拒绝
            </button>
            <button
              onClick={() => setApproval("approved")}
              style={{
                flex: 1,
                height: 38,
                borderRadius: 10,
                border: "none",
                background: t.accent.control,
                color: t.text.onAccent,
                cursor: "pointer",
                fontSize: 14,
                fontWeight: 600,
              }}
            >
              允许本次
            </button>
          </div>
        </div>
      )}

      <div
        style={{
          borderTop: `1px solid ${t.stroke.tertiary}`,
          padding: "10px 12px 14px",
          display: "flex",
          alignItems: "center",
          gap: 8,
          flexShrink: 0,
        }}
      >
        <div
          style={{
            flex: 1,
            height: 36,
            borderRadius: 9999,
            border: `1px solid ${t.stroke.secondary}`,
            display: "flex",
            alignItems: "center",
            padding: "0 14px",
            color: t.text.tertiary,
            fontSize: 13,
          }}
        >
          {active && approval === "pending" ? "执行中，可以追加要求…" : "继续追问…"}
        </div>
        <RoundButton icon="mic" />
        {active && approval === "pending" ? (
          <RoundButton icon="stop" filled onClick={() => setRunning(false)} />
        ) : (
          <RoundButton icon="send" filled />
        )}
      </div>
    </>
  );
}

function ArtifactScreen({ go }: { go: (s: Screen) => void }) {
  const t = useHostTheme();
  const rows = [
    ["M-001 铝型材 6063", "12.40", "11.85", "12.10"],
    ["M-002 不锈钢螺栓 M8", "0.42", "0.39", "0.45"],
    ["M-003 PP 颗粒", "9.80", "—", "9.55"],
    ["M-004 包装纸箱 A3", "3.10", "3.25", "2.95"],
    ["M-005 密封圈 φ20", "0.18", "0.16", "0.17"],
  ];
  const min = (r: string[]) => {
    const nums = r.slice(1).map((v) => (v === "—" ? Infinity : Number(v)));
    return nums.indexOf(Math.min(...nums));
  };
  const cell: CSSProperties = { padding: "7px 6px", borderBottom: `1px solid ${t.stroke.tertiary}`, fontSize: 12 };
  return (
    <>
      <NavBar
        title="报价对比.xlsx"
        onBack={() => go("task")}
        trailing={<span style={{ fontSize: 13, color: t.text.link }}>转发</span>}
      />
      <div style={{ padding: "10px 14px", fontSize: 11, color: t.text.tertiary, display: "flex", alignItems: "center", gap: 6 }}>
        <Icon name="laptop" size={14} />
        只读预览，由 MacBook-Pro-J 生成，手机不保存文件
      </div>
      <div style={{ padding: "0 14px", overflowX: "auto" }}>
        <table style={{ borderCollapse: "collapse", width: "100%" }}>
          <thead>
            <tr style={{ color: t.text.tertiary, textAlign: "left" }}>
              {["物料", "A", "B", "C"].map((h, i) => (
                <th key={h} style={{ ...cell, fontWeight: 500, textAlign: i ? "right" : "left" }}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const m = min(r);
              return (
                <tr key={r[0]}>
                  {r.map((v, i) => (
                    <td
                      key={i}
                      style={{
                        ...cell,
                        textAlign: i ? "right" : "left",
                        color: v === "—" ? t.text.quaternary : i - 1 === m ? t.category.green : t.text.primary,
                        fontWeight: i - 1 === m ? 600 : 400,
                      }}
                    >
                      {v}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
        <div style={{ fontSize: 11, color: t.text.tertiary, padding: "10px 0" }}>显示前 5 行，共 42 行 · 单价 元</div>
      </div>
      <div style={{ marginTop: "auto", padding: 14, display: "flex", gap: 8, borderTop: `1px solid ${t.stroke.tertiary}` }}>
        <Chip strong>在电脑上打开</Chip>
        <Chip strong>让它修改…</Chip>
      </div>
    </>
  );
}

function InboxScreen({ go, pending }: { go: (s: Screen) => void; pending: boolean }) {
  const t = useHostTheme();
  const items: {
    kind: string;
    color: "yellow" | "red" | "gray" | "green";
    title: string;
    detail: string;
    action: string;
    time: string;
    onClick?: () => void;
  }[] = [
    ...(pending
      ? [
          {
            kind: "待你确认",
            color: "yellow" as const,
            title: "整理 Q4 供应商报价对比表",
            detail: "要运行 1 条命令",
            action: "去确认",
            time: "3 分钟前",
            onClick: () => go("task"),
          },
        ]
      : []),
    {
      kind: "预算耗尽，已暂停",
      color: "red",
      title: "清理下载目录里的重复文件",
      detail: "已用完本任务的 200k token 预算",
      action: "追加预算",
      time: "1 小时前",
    },
    {
      kind: "自动化已自动暂停",
      color: "gray",
      title: "每日同步销售日报",
      detail: "连续失败 3 次：找不到 ~/销售/日报 目录",
      action: "恢复",
      time: "今天 08:00",
    },
    {
      kind: "任务完成",
      color: "green",
      title: "会议录音转成纪要",
      detail: "生成 1 个文件",
      action: "查看",
      time: "今天 10:12",
    },
  ];
  return (
    <>
      <NavBar title="收件箱" />
      {items.map((it) => (
        <div
          key={it.title}
          onClick={it.onClick}
          style={{
            padding: "13px 16px",
            borderBottom: `1px solid ${t.stroke.tertiary}`,
            cursor: it.onClick ? "pointer" : "default",
            display: "flex",
            gap: 10,
          }}
        >
          <div style={{ paddingTop: 6 }}>
            <Dot color={t.category[it.color]} />
          </div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", fontSize: 12, color: t.text.secondary }}>
              <span style={{ flex: 1 }}>{it.kind}</span>
              <span style={{ color: t.text.tertiary, fontSize: 11 }}>{it.time}</span>
            </div>
            <div style={{ fontWeight: 500, marginTop: 3 }}>{it.title}</div>
            <div style={{ fontSize: 12, color: t.text.tertiary, marginTop: 2 }}>{it.detail}</div>
            <div style={{ marginTop: 8 }}>
              <span
                style={{
                  fontSize: 12,
                  color: it.color === "yellow" || it.color === "red" ? t.text.onAccent : t.text.primary,
                  background: it.color === "yellow" || it.color === "red" ? t.accent.control : "transparent",
                  border: it.color === "yellow" || it.color === "red" ? "none" : `1px solid ${t.stroke.secondary}`,
                  borderRadius: 8,
                  padding: "5px 12px",
                  display: "inline-block",
                }}
              >
                {it.action}
              </span>
            </div>
          </div>
        </div>
      ))}
    </>
  );
}

function Toggle({ on }: { on: boolean }) {
  const t = useHostTheme();
  return (
    <span
      style={{
        width: 40,
        height: 24,
        borderRadius: 9999,
        background: on ? t.category.green : t.fill.primary,
        position: "relative",
        display: "inline-block",
        flexShrink: 0,
      }}
    >
      <span
        style={{
          position: "absolute",
          top: 3,
          left: on ? 19 : 3,
          width: 18,
          height: 18,
          borderRadius: 9999,
          background: t.bg.editor,
        }}
      />
    </span>
  );
}

function MeScreen() {
  const t = useHostTheme();
  const section: CSSProperties = { fontSize: 12, color: t.text.tertiary, padding: "16px 16px 6px" };
  const row: CSSProperties = {
    padding: "11px 16px",
    borderBottom: `1px solid ${t.stroke.tertiary}`,
    display: "flex",
    alignItems: "center",
    gap: 10,
  };
  const [autos, setAutos] = useState([true, true, false]);
  const autoNames = ["每周一汇总行业新闻", "每天 18:00 备份合同目录", "每日同步销售日报"];
  return (
    <>
      <NavBar title="我的" />
      <div style={{ padding: "14px 16px", display: "flex", alignItems: "center", gap: 12 }}>
        <div
          style={{
            width: 44,
            height: 44,
            borderRadius: 9999,
            background: t.fill.secondary,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontWeight: 600,
          }}
        >
          J
        </div>
        <div>
          <div style={{ fontWeight: 600 }}>Jarod</div>
          <div style={{ fontSize: 12, color: t.text.tertiary }}>jarod@example.com · 企业版</div>
        </div>
      </div>

      <div style={section}>执行设备</div>
      <div style={row}>
        <Icon name="laptop" />
        <div style={{ flex: 1 }}>
          <div>MacBook-Pro-J</div>
          <div style={{ fontSize: 11, color: t.text.tertiary }}>在线 · 2 个自动化</div>
        </div>
        <Dot color={t.category.green} />
      </div>
      <div style={row}>
        <Icon name="laptop" />
        <div style={{ flex: 1 }}>
          <div>Windows-Office</div>
          <div style={{ fontSize: 11, color: t.text.tertiary }}>离线 9 天 · 1 个自动化</div>
        </div>
        <Dot color={t.category.gray} />
      </div>

      <div style={section}>自动化</div>
      {autoNames.map((n, i) => (
        <div
          key={n}
          style={{ ...row, cursor: "pointer" }}
          onClick={() => setAutos(autos.map((v: boolean, j: number) => (j === i ? !v : v)))}
        >
          <span style={{ flex: 1 }}>{n}</span>
          <Toggle on={autos[i]} />
        </div>
      ))}

      <div style={section}>本月用量</div>
      <div style={{ padding: "4px 16px 16px" }}>
        <div style={{ display: "flex", fontSize: 12, marginBottom: 6 }}>
          <span style={{ flex: 1 }}>1.24M / 3M token</span>
          <span style={{ color: t.text.tertiary }}>41%</span>
        </div>
        <div style={{ height: 6, borderRadius: 9999, background: t.fill.tertiary }}>
          <div style={{ width: "41%", height: 6, borderRadius: 9999, background: t.accent.primary }} />
        </div>
      </div>
    </>
  );
}

export default function MobilePrototype() {
  const t = useHostTheme();
  const [screen, setScreen]: [Screen, (s: Screen) => void] = useState<Screen>("home");
  const [approval, setApproval]: [Approval, (a: Approval) => void] = useState<Approval>("pending");
  const [running, setRunning]: [boolean, (r: boolean) => void] = useState(true);
  const note = NOTES[screen];
  const order: Screen[] = ["home", "capture", "album", "confirm", "form", "tasks", "task", "artifact", "inbox", "me"];

  return (
    <Stack gap={24} style={{ padding: 24, maxWidth: 1120 }}>
      <Stack gap={6}>
        <H1>EvoWork 手机端 · 基本原型</H1>
        <Text tone="secondary">
          手机端不执行任务，也不保存文件，用来远程操作桌面：发起任务、拍照填表、批准操作、查看结果。左边的手机可以直接点击，右边是当前屏的设计说明。
        </Text>
      </Stack>

      <Grid columns="380px minmax(0, 1fr)" gap={32} align="start">
        <Stack gap={12}>
          <Row gap={6} wrap>
            {order.map((s) => (
              <Pill key={s} size="sm" active={s === screen} onClick={() => setScreen(s)}>
                {SCREEN_LABEL[s]}
              </Pill>
            ))}
          </Row>
          <Phone
            screen={screen}
            go={setScreen}
            approval={approval}
            setApproval={setApproval}
            running={running}
            setRunning={setRunning}
          />
          <Row gap={8} align="center">
            <Text size="small" tone="tertiary">
              试一下：首页点输入框左下角的“+”，选“拍照”，按快门后点“完成”，开始识别，再点黄色框里的两项完成核对。
            </Text>
            <span
              onClick={() => {
                setApproval("pending");
                setRunning(true);
                setScreen("home");
              }}
              style={{ fontSize: 12, color: t.text.link, cursor: "pointer", whiteSpace: "nowrap" }}
            >
              重置
            </span>
          </Row>
        </Stack>

        <Stack gap={20}>
          <Stack gap={8}>
            <Text size="small" tone="tertiary">
              当前屏
            </Text>
            <H2>{SCREEN_LABEL[screen]}</H2>
            <Text>{note.purpose}</Text>
          </Stack>
          <Stack gap={10}>
            {note.points.map((p: string, i: number) => (
              <Row key={i} gap={10} align="start">
                <span
                  style={{
                    color: t.text.tertiary,
                    fontSize: 12,
                    width: 16,
                    paddingTop: 2,
                    flexShrink: 0,
                  }}
                >
                  {i + 1}
                </span>
                <Text>{p}</Text>
              </Row>
            ))}
          </Stack>
          <Text size="small" tone="tertiary">
            {note.source}
          </Text>

          <Divider />

          <H3>整体结构</H3>
          <Table
            headers={["底部标签", "内容", "对应桌面"]}
            rows={[
              ["首页", "发起任务；拍照或从相册选图，识别后填表", "首页 Composer + 附件 + OCR"],
              ["任务", "所有设备上的任务，进入详情后可审批、追问、停止", "最近任务 + 任务工作台"],
              ["收件箱", "待确认、完成、暂停、预算等事件，也是推送落地页", "通知中心（桌面尚未开放）"],
              ["我的", "设备、自动化开关、用量、账号", "设备中心 + 用户菜单"],
            ]}
          />

          <H3>第一版不做</H3>
          <Text tone="secondary">
            资料库浏览、插件安装、智能体编排、自动化规则编辑、项目管理、屏幕操控。这些功能都依赖大屏或本机文件系统，手机上只提供入口提示“请在电脑上操作”。
          </Text>

          <H3>拍照填表 · 已确认决策（2026-12-20）</H3>
          <Stack gap={8}>
            <Text>
              <Text weight="semibold">表单模板是技能的一部分。</Text>
              技能声明下面四项，企业通过插件中心分发“报销单”“访客登记”这类模板，手机端不另做表单管理。
            </Text>
            <Table
              headers={["技能里声明", "作用", "示例：差旅报销单"]}
              rows={[
                ["字段", "名称、类型、是否允许模型推断", "开票日期（日期）、费用类别（可推断）"],
                ["必填项", "空着或需核对时不能提交", "开票日期、销售方、发票号码、价税合计、出差事由"],
                ["校验规则", "在电脑上本地执行，结果与模型回答分开显示", "金额 + 税额 = 价税合计；开票日期在 90 天内"],
                ["写入目标", "表格的某个工作表，或某个连接器；写入前需要确认", "~/财务/报销台账.xlsx 的“明细”工作表"],
              ]}
            />
            <Text>
              <Text weight="semibold">照片沿用现有敏感数据保护，不新增图片扫描。</Text>
              组织开启“拦截含图片请求”时，照片不发给模型，改用本地 OCR，识别出的文字按现有规则替换敏感信息。未开启时照片原样发送，确认页明示“不检查图片内容”，与现有规则 SD-Q12 的“明示不覆盖”一致。
            </Text>
          </Stack>

          <Callout tone="warning" title="动手前要先定的一件事：手机怎么连到电脑">
            现有设计规定“云端不推送内容”（K6），产物和执行历史只保存在本机。手机要看到对话和预览，需要一条手机到电脑的通道。可以是账号服务只做配对和转发、内容端到端加密的中继，也可以限定只在同一局域网内直连。这条决定会影响收件箱推送能带什么内容，以及电脑离线时手机还能看到什么，需要先写进设计文档。
          </Callout>
        </Stack>
      </Grid>
    </Stack>
  );
}
