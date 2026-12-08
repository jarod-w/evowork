/**
 * 电脑操控侧边画中画（PiP）悬浮小窗（12 §10.3 第二阶段增强）。
 *
 * 在任务执行桌面操控期间提供可折叠的实时监控面板：显示当前被控应用、运行模式
 * （后台并行 / 前台控制）、最新窗口画面预览（仅内存态）、最近脱敏步骤流与一键停止按钮。
 */
import { useState } from 'react';
import type { ComputerUseStatusView } from '../../shared/ipc.js';

export interface ComputerUsePipProps {
  readonly status: ComputerUseStatusView;
  readonly onStop: () => void;
}

export function ComputerUsePip({ status, onStop }: ComputerUsePipProps) {
  const [collapsed, setCollapsed] = useState(false);
  const appLabel = status.activeAppName ?? status.activeApp ?? '桌面应用';
  const modeLabel = status.backgroundMode ? '后台并行' : '前台控制';
  const steps = status.recentSteps ?? [];

  if (collapsed) {
    return (
      <aside className="ew-cua-pip ew-cua-pip-collapsed" aria-label="电脑操控画中画">
        <span className="ew-cua-pip-dot" aria-hidden="true" />
        <span className="ew-cua-pip-title">{appLabel}</span>
        <span className="ew-cua-pip-badge">{modeLabel}</span>
        <span className="ew-cua-pip-count">{status.actionCount ?? 0}/100</span>
        <button
          type="button"
          className="ew-cua-pip-btn"
          onClick={() => setCollapsed(false)}
          aria-label="展开画中画"
        >
          展开
        </button>
        <button
          type="button"
          className="ew-cua-pip-btn ew-cua-pip-stop"
          onClick={onStop}
          aria-label="停止电脑操控"
        >
          停止
        </button>
      </aside>
    );
  }

  return (
    <aside className="ew-cua-pip" aria-label="电脑操控画中画">
      <header className="ew-cua-pip-header">
        <div className="ew-cua-pip-heading">
          <span className="ew-cua-pip-dot" aria-hidden="true" />
          <strong className="ew-cua-pip-title">{appLabel}</strong>
          <span className="ew-cua-pip-badge">{modeLabel}</span>
        </div>
        <div className="ew-cua-pip-header-actions">
          <span className="ew-cua-pip-count">{status.actionCount ?? 0} / 100</span>
          <button
            type="button"
            className="ew-cua-pip-btn"
            onClick={() => setCollapsed(true)}
            aria-label="收起画中画"
          >
            收起
          </button>
        </div>
      </header>

      <div className="ew-cua-pip-stage">
        {status.previewDataUrl ? (
          <img
            className="ew-cua-pip-preview"
            src={status.previewDataUrl}
            alt={`${appLabel} 实时窗口预览`}
          />
        ) : (
          <div className="ew-cua-pip-placeholder">
            <span>辅助功能实时监控中</span>
            <span className="ew-cua-pip-hint">
              {status.backgroundMode
                ? '当前为后台并行模式，可切换到其它应用继续工作'
                : '当前为辅助功能模式（未请求窗口截图）'}
            </span>
          </div>
        )}
      </div>

      {steps.length > 0 ? (
        <ol className="ew-cua-pip-steps" aria-label="最近操作步骤">
          {steps.map((step, index) => (
            <li
              key={`${step.tool}-${step.at}-${index}`}
              className="ew-cua-pip-step"
              data-ok={step.ok ? 'true' : 'false'}
            >
              <span className="ew-cua-pip-step-text">{step.summary}</span>
            </li>
          ))}
        </ol>
      ) : null}

      <footer className="ew-cua-pip-footer">
        <span className="ew-cua-pip-hint">按 Esc 或点击停止随时接管</span>
        <button
          type="button"
          className="ew-cua-pip-btn ew-cua-pip-stop"
          onClick={onStop}
          aria-label="停止电脑操控"
        >
          停止控制
        </button>
      </footer>
    </aside>
  );
}
