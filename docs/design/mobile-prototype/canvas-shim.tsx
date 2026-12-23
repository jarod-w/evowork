import {
  createContext,
  useContext,
  useEffect,
  useState as reactUseState,
  type CSSProperties,
  type ReactNode,
} from "react";

export { useEffect, useMemo, useRef } from "react";
export type { CSSProperties, RefObject } from "react";
export const useState = reactUseState;

type Tokens = {
  kind: "light" | "dark";
  bg: { editor: string; chrome: string; elevated: string };
  text: { primary: string; secondary: string; tertiary: string; quaternary: string; link: string; onAccent: string };
  stroke: { primary: string; secondary: string; tertiary: string; focused: string };
  fill: { primary: string; secondary: string; tertiary: string; quaternary: string };
  accent: { primary: string; control: string; controlHover: string };
  category: Record<"gray" | "purple" | "green" | "yellow" | "cyan" | "pink" | "blue" | "orange" | "red", string>;
};

const light: Tokens = {
  kind: "light",
  bg: { editor: "#FCFCFC", chrome: "#F3F3F3", elevated: "#FFFFFF" },
  text: {
    primary: "#141414",
    secondary: "#141414BD",
    tertiary: "#1414149E",
    quaternary: "#1414145C",
    link: "#2E6BD6",
    onAccent: "#FFFFFF",
  },
  stroke: { primary: "#14141433", secondary: "#1414141F", tertiary: "#14141414", focused: "#2E6BD6" },
  fill: { primary: "#14141433", secondary: "#14141424", tertiary: "#14141414", quaternary: "#1414140F" },
  accent: { primary: "#2E6BD6", control: "#2E6BD6", controlHover: "#2A60C0" },
  category: {
    gray: "#8A8A8A",
    purple: "#7B64B8",
    green: "#1F8A65",
    yellow: "#C08A10",
    cyan: "#2A9A8A",
    pink: "#C85898",
    blue: "#2E79B5",
    orange: "#C06028",
    red: "#C04848",
  },
};

const dark: Tokens = {
  kind: "dark",
  bg: { editor: "#181818", chrome: "#141414", elevated: "#1F1F1F" },
  text: {
    primary: "#F0F0F0",
    secondary: "#F0F0F0BD",
    tertiary: "#F0F0F09E",
    quaternary: "#F0F0F05C",
    link: "#6CA4F8",
    onAccent: "#FFFFFF",
  },
  stroke: { primary: "#F0F0F033", secondary: "#F0F0F01F", tertiary: "#F0F0F014", focused: "#6CA4F8" },
  fill: { primary: "#F0F0F033", secondary: "#F0F0F024", tertiary: "#F0F0F014", quaternary: "#F0F0F00F" },
  accent: { primary: "#6CA4F8", control: "#3A7BE8", controlHover: "#4A88F0" },
  category: {
    gray: "#8888A8",
    purple: "#AA98D8",
    green: "#52B896",
    yellow: "#E8C030",
    cyan: "#2A9A8A",
    pink: "#E8A0C4",
    blue: "#70B0D8",
    orange: "#F0A040",
    red: "#E06060",
  },
};

function usePrefersDark() {
  const q = typeof window !== "undefined" ? window.matchMedia("(prefers-color-scheme: dark)") : null;
  const [isDark, setDark] = reactUseState(q ? q.matches : false);
  useEffect(() => {
    if (!q) return;
    const on = (e: MediaQueryListEvent) => setDark(e.matches);
    q.addEventListener("change", on);
    return () => q.removeEventListener("change", on);
  }, []);
  return isDark;
}

const ThemeCtx = createContext<Tokens>(light);

export function ThemeRoot({ children }: { children: ReactNode }) {
  const t = usePrefersDark() ? dark : light;
  useEffect(() => {
    document.body.style.background = t.bg.editor;
    document.body.style.color = t.text.primary;
  }, [t]);
  return <ThemeCtx.Provider value={t}>{children}</ThemeCtx.Provider>;
}

export function useHostTheme() {
  return useContext(ThemeCtx);
}

function useNarrow() {
  const [narrow, setNarrow] = reactUseState(typeof window !== "undefined" && window.innerWidth < 860);
  useEffect(() => {
    const on = () => setNarrow(window.innerWidth < 860);
    window.addEventListener("resize", on);
    return () => window.removeEventListener("resize", on);
  }, []);
  return narrow;
}

export function Stack({ children, gap = 12, style }: { children?: ReactNode; gap?: number; style?: CSSProperties }) {
  return <div style={{ display: "flex", flexDirection: "column", gap, minWidth: 0, ...style }}>{children}</div>;
}

export function Row({
  children,
  gap = 8,
  align = "center",
  justify = "start",
  wrap,
  style,
}: {
  children?: ReactNode;
  gap?: number;
  align?: "start" | "center" | "end" | "stretch";
  justify?: "start" | "center" | "end" | "space-between";
  wrap?: boolean;
  style?: CSSProperties;
}) {
  const a = { start: "flex-start", center: "center", end: "flex-end", stretch: "stretch" }[align];
  const j = { start: "flex-start", center: "center", end: "flex-end", "space-between": "space-between" }[justify];
  return (
    <div style={{ display: "flex", gap, alignItems: a, justifyContent: j, flexWrap: wrap ? "wrap" : "nowrap", ...style }}>
      {children}
    </div>
  );
}

export function Grid({
  children,
  columns,
  gap = 12,
  align = "stretch",
  style,
}: {
  children?: ReactNode;
  columns: number | string;
  gap?: number;
  align?: "start" | "center" | "end" | "stretch";
  style?: CSSProperties;
}) {
  const narrow = useNarrow();
  const tpl = narrow ? "minmax(0, 1fr)" : typeof columns === "number" ? `repeat(${columns}, minmax(0, 1fr))` : columns;
  return (
    <div style={{ display: "grid", gridTemplateColumns: tpl, gap, alignItems: align, justifyItems: narrow ? "center" : undefined, ...style }}>
      {children}
    </div>
  );
}

export function Divider({ style }: { style?: CSSProperties }) {
  const t = useHostTheme();
  return <div style={{ height: 1, background: t.stroke.tertiary, ...style }} />;
}

export function Spacer() {
  return <div style={{ flex: 1 }} />;
}

const NestedText = createContext(false);

export type TextProps = {
  children?: ReactNode;
  tone?: "primary" | "secondary" | "tertiary" | "quaternary";
  size?: "body" | "small";
  as?: "p" | "span";
  weight?: "normal" | "medium" | "semibold" | "bold";
  italic?: boolean;
  truncate?: boolean | "start" | "end";
  style?: CSSProperties;
};

export function Text({ children, tone = "primary", size = "body", as, weight = "normal", italic, style }: TextProps) {
  const t = useHostTheme();
  const nested = useContext(NestedText);
  const Tag = as ?? (nested ? "span" : "p");
  const w = { normal: 400, medium: 500, semibold: 600, bold: 700 }[weight];
  const s: CSSProperties = nested
    ? { fontWeight: w, fontStyle: italic ? "italic" : undefined, ...style }
    : {
        margin: 0,
        color: t.text[tone],
        fontSize: size === "small" ? 12 : 14,
        lineHeight: size === "small" ? "16px" : "21px",
        fontWeight: w,
        fontStyle: italic ? "italic" : undefined,
        ...style,
      };
  return (
    <NestedText.Provider value={true}>
      <Tag style={s}>{children}</Tag>
    </NestedText.Provider>
  );
}

function heading(size: number, line: number) {
  return function H({ children, style }: { children?: ReactNode; style?: CSSProperties }) {
    const t = useHostTheme();
    return (
      <div style={{ fontSize: size, lineHeight: `${line}px`, fontWeight: 600, color: t.text.primary, ...style }}>
        {children}
      </div>
    );
  };
}
export const H1 = heading(24, 30);
export const H2 = heading(18, 24);
export const H3 = heading(16, 22);

export function Pill({
  children,
  active,
  size = "md",
  onClick,
  style,
}: {
  children?: ReactNode;
  active?: boolean;
  size?: "sm" | "md";
  onClick?: () => void;
  style?: CSSProperties;
}) {
  const t = useHostTheme();
  return (
    <button
      onClick={onClick}
      style={{
        height: size === "sm" ? 24 : 28,
        padding: size === "sm" ? "0 9px" : "0 12px",
        borderRadius: 9999,
        border: `1px solid ${active ? "transparent" : t.stroke.secondary}`,
        background: active ? t.fill.primary : "transparent",
        color: active ? t.text.primary : t.text.secondary,
        fontSize: size === "sm" ? 12 : 13,
        cursor: onClick ? "pointer" : "default",
        fontFamily: "inherit",
        ...style,
      }}
    >
      {children}
    </button>
  );
}

export function Table({ headers = [], rows = [] }: { headers?: ReactNode[]; rows?: ReactNode[][] }) {
  const t = useHostTheme();
  const cell: CSSProperties = {
    padding: "8px 10px",
    borderBottom: `1px solid ${t.stroke.tertiary}`,
    textAlign: "left",
    verticalAlign: "top",
    fontSize: 13,
    lineHeight: "19px",
  };
  return (
    <div style={{ border: `1px solid ${t.stroke.secondary}`, borderRadius: 8, overflowX: "auto" }}>
      <table style={{ borderCollapse: "collapse", width: "100%" }}>
        <thead>
          <tr>
            {headers.map((h, i) => (
              <th key={i} style={{ ...cell, color: t.text.tertiary, fontWeight: 500, fontSize: 12 }}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {headers.map((_, j) => (
                <td key={j} style={{ ...cell, color: t.text.primary, borderBottom: i === rows.length - 1 ? "none" : cell.borderBottom }}>
                  {r[j]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Callout({
  children,
  tone = "info",
  title,
  style,
}: {
  children?: ReactNode;
  tone?: "info" | "success" | "warning" | "danger" | "neutral";
  title?: ReactNode;
  style?: CSSProperties;
}) {
  const t = useHostTheme();
  const c = {
    info: t.category.blue,
    success: t.category.green,
    warning: t.category.yellow,
    danger: t.category.red,
    neutral: t.stroke.primary,
  }[tone];
  return (
    <div
      style={{
        borderLeft: `3px solid ${c}`,
        background: t.fill.quaternary,
        borderRadius: 6,
        padding: "10px 14px",
        fontSize: 14,
        lineHeight: "21px",
        color: t.text.primary,
        ...style,
      }}
    >
      {title && <div style={{ fontWeight: 600, marginBottom: 4 }}>{title}</div>}
      <div style={{ color: t.text.secondary }}>{children}</div>
    </div>
  );
}
