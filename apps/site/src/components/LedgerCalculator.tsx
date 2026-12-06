import { useState } from 'react';

import type { LedgerCalculatorContent, Locale } from '../types.js';
import { SiteIcon } from './icons.js';

function parsePositive(raw: string): number {
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function formatMetric(value: number, locale: Locale): string {
  const loc = locale === 'zh' ? 'zh-CN' : 'en-US';
  if (value >= 100) {
    return Math.round(value).toLocaleString(loc);
  }
  return (Math.round(value * 10) / 10).toLocaleString(loc);
}

/**
 * 互动式「企业经营的三本账」ROI 测算器（纯本机浏览器计算，不上传任何数据）。
 * 沿用浅色科技设计体系，让企业决策者实时算清成本账、增长账与资产账。
 */
export function LedgerCalculator({
  content,
  locale,
}: {
  readonly content: LedgerCalculatorContent;
  readonly locale: Locale;
}) {
  const [headcount, setHeadcount] = useState('100');
  const [annualCost, setAnnualCost] = useState(locale === 'zh' ? '15' : '60');
  const [weeklyHours, setWeeklyHours] = useState('3');
  const [backOffice, setBackOffice] = useState('30');

  const [missedLeads, setMissedLeads] = useState('30');
  const [winRate, setWinRate] = useState('10');
  const [dealSize, setDealSize] = useState(locale === 'zh' ? '20' : '25');
  const [marginRate, setMarginRate] = useState('20');

  const n = parsePositive(headcount);
  const c = parsePositive(annualCost);
  const h = parsePositive(weeklyHours);
  const b = parsePositive(backOffice);

  const q = parsePositive(missedLeads);
  const r = Math.min(parsePositive(winRate), 100) / 100;
  const p = parsePositive(dealSize);
  const g = Math.min(parsePositive(marginRate), 100) / 100;

  const hourly = c / 2000;
  const annualRepetitiveCost = n * h * hourly * 52;
  const tenPercentSaving = annualRepetitiveCost / 10;
  const scaleBackOfficeCost = b * c;

  const annualMissedLeads = q * 12;
  const missedDeals = annualMissedLeads * r;
  const missedRevenue = missedDeals * p;
  const missedGrossProfit = missedRevenue * g;

  const numberLocale = locale === 'zh' ? 'zh-CN' : 'en-US';

  return (
    <section id="ledger" className="ews-section ews-section-tinted">
      <div className="ews-container">
        <div className="ews-section-head">
          <span className="ews-badge-accent">{content.badge}</span>
          <h2>{content.title}</h2>
          <p>{content.subtitle}</p>
        </div>

        {/* 顶部三项实时汇总指标 */}
        <div className="ews-ledger-summary" aria-live="polite">
          <div className="ews-ledger-kpi">
            <div className="ews-ledger-kpi-label">{content.kpis.costLabel}</div>
            <div className="ews-ledger-kpi-val">
              <strong data-testid="ledger-cost">
                {formatMetric(annualRepetitiveCost, locale)}
              </strong>
              <span>{content.unitPerYear}</span>
            </div>
            <div className="ews-ledger-kpi-note">{content.kpis.costNote}</div>
          </div>

          <div className="ews-ledger-kpi">
            <div className="ews-ledger-kpi-label">{content.kpis.revenueLabel}</div>
            <div className="ews-ledger-kpi-val">
              <strong data-testid="ledger-rev">{formatMetric(missedRevenue, locale)}</strong>
              <span>{content.unitPerYear}</span>
            </div>
            <div className="ews-ledger-kpi-note">{content.kpis.revenueNote}</div>
          </div>

          <div className="ews-ledger-kpi is-highlight">
            <div className="ews-ledger-kpi-label">{content.kpis.marginLabel}</div>
            <div className="ews-ledger-kpi-val">
              <strong data-testid="ledger-gp">{formatMetric(missedGrossProfit, locale)}</strong>
              <span>{content.unitPerYear}</span>
            </div>
            <div className="ews-ledger-kpi-note">{content.kpis.marginNote}</div>
          </div>
        </div>

        <p className="ews-ledger-privacy">
          <SiteIcon name="shield" />
          <span>{content.privacyNote}</span>
        </p>

        {/* 三本账输入与自检卡 */}
        <div className="ews-ledger-grid">
          {/* 01 成本账 */}
          <div className="ews-ledger-card">
            <div className="ews-ledger-card-head">
              <span className="ews-step-num">{content.costLedger.number}</span>
              <h3>{content.costLedger.title}</h3>
            </div>
            <p className="ews-ledger-desc">{content.costLedger.description}</p>

            <div className="ews-ledger-fields">
              <label className="ews-ledger-field">
                <span>{content.costLedger.headcountLabel}</span>
                <div className="ews-ledger-inp">
                  <input
                    type="number"
                    min="1"
                    step="1"
                    inputMode="numeric"
                    value={headcount}
                    onChange={(e) => setHeadcount(e.target.value)}
                  />
                  <span className="ews-ledger-unit">{content.costLedger.headcountUnit}</span>
                </div>
              </label>

              <label className="ews-ledger-field">
                <span>{content.costLedger.annualCostLabel}</span>
                <div className="ews-ledger-inp">
                  <input
                    type="number"
                    min="1"
                    step="0.5"
                    inputMode="decimal"
                    value={annualCost}
                    onChange={(e) => setAnnualCost(e.target.value)}
                  />
                  <span className="ews-ledger-unit">{content.costLedger.annualCostUnit}</span>
                </div>
              </label>

              <label className="ews-ledger-field">
                <span>{content.costLedger.weeklyHoursLabel}</span>
                <div className="ews-ledger-inp">
                  <input
                    type="number"
                    min="0"
                    step="0.5"
                    inputMode="decimal"
                    value={weeklyHours}
                    onChange={(e) => setWeeklyHours(e.target.value)}
                  />
                  <span className="ews-ledger-unit">{content.costLedger.weeklyHoursUnit}</span>
                </div>
              </label>

              <label className="ews-ledger-field">
                <span>{content.costLedger.backOfficeLabel}</span>
                <div className="ews-ledger-inp">
                  <input
                    type="number"
                    min="0"
                    step="1"
                    inputMode="numeric"
                    value={backOffice}
                    onChange={(e) => setBackOffice(e.target.value)}
                  />
                  <span className="ews-ledger-unit">{content.costLedger.backOfficeUnit}</span>
                </div>
              </label>
            </div>

            <div className="ews-ledger-out">
              <div>
                {content.costLedger.tenPercentPrefix}
                <strong>{formatMetric(tenPercentSaving, locale)}</strong>
                {content.costLedger.tenPercentSuffix}
              </div>
              <div>
                {content.costLedger.scalePrefix}
                <strong>{formatMetric(scaleBackOfficeCost, locale)}</strong>
                {content.costLedger.scaleSuffix}
              </div>
            </div>

            <p className="ews-ledger-role">
              <strong>{content.costLedger.aiRoleLabel}</strong>
              {content.costLedger.aiRoleText}
            </p>
          </div>

          {/* 02 增长账 */}
          <div className="ews-ledger-card">
            <div className="ews-ledger-card-head">
              <span className="ews-step-num">{content.growthLedger.number}</span>
              <h3>{content.growthLedger.title}</h3>
            </div>
            <p className="ews-ledger-desc">{content.growthLedger.description}</p>

            <div className="ews-ledger-fields">
              <label className="ews-ledger-field">
                <span>{content.growthLedger.missedLeadsLabel}</span>
                <div className="ews-ledger-inp">
                  <input
                    type="number"
                    min="0"
                    step="1"
                    inputMode="numeric"
                    value={missedLeads}
                    onChange={(e) => setMissedLeads(e.target.value)}
                  />
                  <span className="ews-ledger-unit">{content.growthLedger.missedLeadsUnit}</span>
                </div>
              </label>

              <label className="ews-ledger-field">
                <span>{content.growthLedger.winRateLabel}</span>
                <div className="ews-ledger-inp">
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    inputMode="decimal"
                    value={winRate}
                    onChange={(e) => setWinRate(e.target.value)}
                  />
                  <span className="ews-ledger-unit">{content.growthLedger.winRateUnit}</span>
                </div>
              </label>

              <label className="ews-ledger-field">
                <span>{content.growthLedger.dealSizeLabel}</span>
                <div className="ews-ledger-inp">
                  <input
                    type="number"
                    min="0"
                    step="1"
                    inputMode="decimal"
                    value={dealSize}
                    onChange={(e) => setDealSize(e.target.value)}
                  />
                  <span className="ews-ledger-unit">{content.growthLedger.dealSizeUnit}</span>
                </div>
              </label>

              <label className="ews-ledger-field">
                <span>{content.growthLedger.marginRateLabel}</span>
                <div className="ews-ledger-inp">
                  <input
                    type="number"
                    min="0"
                    max="100"
                    step="1"
                    inputMode="decimal"
                    value={marginRate}
                    onChange={(e) => setMarginRate(e.target.value)}
                  />
                  <span className="ews-ledger-unit">{content.growthLedger.marginRateUnit}</span>
                </div>
              </label>
            </div>

            <div className="ews-ledger-out">
              <div>
                {content.growthLedger.missedSummaryPrefix}
                <strong>{Math.round(annualMissedLeads).toLocaleString(numberLocale)}</strong>
                {content.growthLedger.missedSummaryMid}
                <strong>{formatMetric(missedDeals, locale)}</strong>
                {content.growthLedger.missedSummarySuffix}
              </div>
            </div>

            <p className="ews-ledger-role">
              <strong>{content.growthLedger.aiRoleLabel}</strong>
              {content.growthLedger.aiRoleText}
            </p>
          </div>

          {/* 03 资产账 */}
          <div className="ews-ledger-card is-wide">
            <div className="ews-ledger-card-head">
              <span className="ews-step-num">{content.assetLedger.number}</span>
              <h3>{content.assetLedger.title}</h3>
            </div>
            <p className="ews-ledger-desc">{content.assetLedger.prompt}</p>

            <ul className="ews-asset-questions">
              {content.assetLedger.questions.map((question) => (
                <li key={question}>
                  <span className="ews-list-check">
                    <SiteIcon name="target" />
                  </span>
                  <span>{question}</span>
                </li>
              ))}
            </ul>

            <p className="ews-ledger-role">
              <strong>{content.assetLedger.aiRoleLabel}</strong>
              {content.assetLedger.aiRoleText}
            </p>
          </div>
        </div>

        <blockquote className="ews-quote-banner">{content.quote}</blockquote>
      </div>
    </section>
  );
}
