import { useState } from 'react';

import type { HeroStageView } from '../types.js';
import { BrandMark, SiteIcon } from './icons.js';

/**
 * 首页决策者视角大尺寸交互舞台：
 * 支持切换「企业 AI 大脑 · 组织资产沉淀」与「五大部门 · 标准化业务交付」双视角。
 */
export function HeroExecutiveStage({
  views,
  caption,
}: {
  readonly views: readonly HeroStageView[];
  readonly caption: string;
}) {
  const [activeIndex, setActiveIndex] = useState(0);
  const view = views[activeIndex] ?? views[0];
  if (!view) return null;

  return (
    <div className="ews-hero-stage-shell">
      <div className="ews-stage-scene-bar" role="tablist" aria-label={caption}>
        {views.map((item, idx) => {
          const active = idx === activeIndex;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              className={active ? 'ews-scene-chip is-active' : 'ews-scene-chip'}
              onClick={() => setActiveIndex(idx)}
            >
              <span className="ews-scene-dot" aria-hidden="true" />
              <span>{item.tabLabel}</span>
            </button>
          );
        })}
      </div>

      <div className="ews-stage-frame" role="tabpanel" aria-label={view.windowTitle}>
        <div className="ews-window-chrome">
          <div className="ews-window-dots" aria-hidden="true">
            <span className="ews-win-dot" />
            <span className="ews-win-dot" />
            <span className="ews-win-dot" />
          </div>
          <div className="ews-window-title">
            <BrandMark className="ews-brand-mark-xs" />
            <span>{view.windowTitle}</span>
          </div>
          <div className="ews-window-badges">
            <span className="ews-chip-soft">{view.statusBadge}</span>
          </div>
        </div>

        <div className="ews-exec-stage-body">
          <div className="ews-exec-summary-banner">
            <SiteIcon name="spark" />
            <span>{view.summaryBanner}</span>
          </div>

          <div className="ews-exec-metrics">
            {view.metrics.map((m) => (
              <div key={m.label} className="ews-exec-metric-card">
                <span className="ews-wb-metric-label">{m.label}</span>
                <strong className="ews-exec-metric-value">{m.value}</strong>
                <span className="ews-exec-metric-note">{m.note}</span>
              </div>
            ))}
          </div>

          <div className="ews-wb-table">
            {view.rows.map((row) => (
              <div key={row.col1} className="ews-wb-table-row">
                <span className="ews-wb-cell-main">{row.col1}</span>
                <span className="ews-wb-cell-mid">{row.col2}</span>
                <span
                  className={
                    row.tone === 'warn'
                      ? 'ews-wb-cell-tag is-warn'
                      : row.tone === 'good'
                        ? 'ews-wb-cell-tag is-good'
                        : 'ews-wb-cell-tag'
                  }
                >
                  {row.col3}
                </span>
              </div>
            ))}
          </div>

          <div className="ews-tab-stage-foot">
            <SiteIcon name="shield" />
            <span>{view.footnote}</span>
          </div>
        </div>
      </div>

      <p className="ews-stage-caption">{caption}</p>
    </div>
  );
}
