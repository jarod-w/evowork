import { SITE_CONFIG } from '../config.js';
import { buildPath } from '../router.js';
import type { SiteContent } from '../types.js';
import { SiteIcon } from '../components/icons.js';
import { HeroExecutiveStage } from '../components/InteractiveStage.js';
import { LedgerCalculator } from '../components/LedgerCalculator.js';
import { BookendCTA, type NavigateFn } from '../components/Sections.js';

/**
 * 首页 7 段式信息架构（面向企业老板、管理决策层与渠道合作伙伴）：
 * 1. Hero：企业级不断成长的 AI 大脑 / AI 智慧中台
 * 2. 老板视角的痛点：五个现实问题 + 「员工个人用 AI vs. 用 EvoWork」因果对照表
 * 3. 企业 AI 大脑如何工作：喂养 → 沉淀长期记忆 → 越用越懂业务 → 复制给全员 + 五大部门场景表
 * 4. 为什么不是通用 AI 工具：企业场景适配 + 量身定制与 FDE 工程化服务 + 渠道合作入口
 * 5. 数据安全与自主可控：全套安全防线 + 高密级本地模型可选增强（如实说明边界）
 * 6. 落地路径 + 6 个脱敏交付案例 + 核心团队背景
 * 7. 收口 CTA
 */
export function HomePage({
  content,
  showPartnersPage,
  onNavigate,
}: {
  readonly content: SiteContent;
  readonly showPartnersPage: boolean;
  readonly onNavigate: NavigateFn;
}) {
  const { home } = content;

  return (
    <>
      {/* 1. Hero：企业级 AI 大脑 / AI 智慧中台 */}
      <section className="ews-hero">
        <div className="ews-container">
          <div className="ews-hero-center">
            <div className="ews-hero-eyebrow">
              <span className="ews-scene-dot" aria-hidden="true" />
              <span>{home.eyebrow}</span>
            </div>

            <h1 className="ews-hero-title">{home.headline}</h1>
            <p className="ews-hero-sub">{home.subheadline}</p>

            <div className="ews-cta-row">
              <a
                className="ews-btn ews-btn-dark ews-btn-lg"
                href={buildPath({ locale: content.locale, page: 'enterprise' })}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate('enterprise', undefined, 'booking');
                }}
              >
                <span>{home.primaryCta}</span>
                <SiteIcon name="arrow-right" />
              </a>

              {showPartnersPage ? (
                <a
                  className="ews-btn ews-btn-secondary ews-btn-lg"
                  href={buildPath({ locale: content.locale, page: 'partners' })}
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate('partners');
                  }}
                >
                  <span>{home.secondaryCta}</span>
                  <SiteIcon name="arrow-right" />
                </a>
              ) : (
                <a
                  className="ews-btn ews-btn-secondary ews-btn-lg"
                  href="#ledger"
                  onClick={(e) => {
                    e.preventDefault();
                    document.getElementById('ledger')?.scrollIntoView({ behavior: 'smooth' });
                  }}
                >
                  <span>{home.ledgerCta}</span>
                  <SiteIcon name="arrow-right" />
                </a>
              )}
            </div>

            <div className="ews-trust-strip">
              {home.trustStrip.map((item) => (
                <span key={item} className="ews-trust-strip-item">
                  <SiteIcon name="check" />
                  <span>{item}</span>
                </span>
              ))}
            </div>
          </div>

          <HeroExecutiveStage views={home.heroViews} caption={home.stageCaption} />
        </div>
      </section>

      {/* 2. 老板视角的痛点与因果对照 */}
      <section id="pain-points" className="ews-section">
        <div className="ews-container">
          <div className="ews-section-head">
            <h2>{home.painSection.title}</h2>
            <p>{home.painSection.subtitle}</p>
          </div>

          <div className="ews-problems-strip">
            <div className="ews-problems-heading">{home.painSection.fiveProblemsTitle}</div>
            <div className="ews-problems-grid">
              {home.painSection.fiveProblems.map((prob, idx) => (
                <div key={prob} className="ews-problem-pill">
                  <span className="ews-problem-num">0{idx + 1}</span>
                  <span>{prob}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="ews-compare-block">
            <h3 className="ews-subblock-title">{home.painSection.comparisonHeading}</h3>
            <div className="ews-status-table-wrap">
              <table className="ews-compare-table">
                <thead>
                  <tr>
                    <th>{home.painSection.columns[0]}</th>
                    <th>{home.painSection.columns[1]}</th>
                    <th>{home.painSection.columns[2]}</th>
                  </tr>
                </thead>
                <tbody>
                  {home.painSection.rows.map((row) => (
                    <tr key={row.dimension}>
                      <td data-label={home.painSection.columns[0]}>
                        <strong>{row.dimension}</strong>
                      </td>
                      <td className="ews-compare-personal" data-label={home.painSection.columns[1]}>
                        {row.personalAi}
                      </td>
                      <td className="ews-compare-evowork" data-label={home.painSection.columns[2]}>
                        <div className="ews-compare-evowork-inner">
                          <span className="ews-badge-accent">{row.keyTakeaway}</span>
                          <span>{row.evoworkBrain}</span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <blockquote className="ews-quote-banner">{home.painSection.quote}</blockquote>
          </div>
        </div>
      </section>

      {/* 2B. 互动「企业经营的三本账」ROI 测算器 */}
      <LedgerCalculator key={content.locale} content={home.ledgerSection} locale={content.locale} />

      {/* 3. 企业 AI 大脑如何持续成长 + 一个基座两个端 + 五部门场景表 + 可控交付边界 */}
      <section id="ai-brain" className="ews-section">
        <div className="ews-container">
          <div className="ews-section-head">
            <h2>{home.brainSection.title}</h2>
            <p>{home.brainSection.subtitle}</p>
          </div>

          {/* 一个基座，两个端 */}
          <div className="ews-surfaces-block">
            <div className="ews-section-head ews-section-head-tight">
              <h3>{home.brainSection.twoSurfacesTitle}</h3>
              <p>{home.brainSection.twoSurfacesSubtitle}</p>
            </div>

            <div className="ews-surfaces-grid">
              {home.brainSection.twoSurfaces.map((surface) => (
                <article key={surface.id} className="ews-surface-card">
                  <span className="ews-badge-accent">{surface.badge}</span>
                  <h4>{surface.title}</h4>
                  <p>{surface.description}</p>

                  <div className="ews-surface-preview">
                    <div className="ews-surface-preview-head">
                      <strong>{surface.previewTitle}</strong>
                      <span className="ews-chip-soft">{surface.previewStatus}</span>
                    </div>
                    <ul className="ews-surface-preview-list">
                      {surface.previewItems.map((item) => (
                        <li key={item.label}>
                          <span className="ews-list-check">
                            <SiteIcon name="check" />
                          </span>
                          <div>
                            <strong>{item.label}：</strong>
                            <span>{item.detail}</span>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                </article>
              ))}
            </div>
          </div>

          <div className="ews-brain-loop">
            {home.brainSection.steps.map((item) => (
              <div key={item.step} className="ews-brain-step">
                <div className="ews-brain-step-top">
                  <span className="ews-step-num">{item.step}</span>
                  <span className="ews-badge-neutral">{item.assetNote}</span>
                </div>
                <h3>{item.title}</h3>
                <p>{item.description}</p>
              </div>
            ))}
          </div>

          <blockquote className="ews-quote-banner">{home.brainSection.quote}</blockquote>

          <div className="ews-dept-block">
            <div className="ews-section-head ews-section-head-tight">
              <h3>{home.brainSection.deptTitle}</h3>
              <p>{home.brainSection.deptSubtitle}</p>
            </div>

            <div className="ews-status-table-wrap">
              <table className="ews-status-table">
                <thead>
                  <tr>
                    <th>{home.brainSection.deptColumns[0]}</th>
                    <th>{home.brainSection.deptColumns[1]}</th>
                    <th>{home.brainSection.deptColumns[2]}</th>
                  </tr>
                </thead>
                <tbody>
                  {home.brainSection.departments.map((row) => (
                    <tr key={row.department}>
                      <td data-label={home.brainSection.deptColumns[0]}>
                        <strong>{row.department}</strong>
                      </td>
                      <td data-label={home.brainSection.deptColumns[1]}>{row.input}</td>
                      <td data-label={home.brainSection.deptColumns[2]}>
                        <span className="ews-dept-output">{row.output}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="ews-inline-footnote">{home.brainSection.scheduleNote}</p>
          </div>

          {/* AI 如何按规矩完成一项真实工作（输入/交付/边界/验收）+ 交办十问 */}
          <div className="ews-realwork-block">
            <div className="ews-section-head ews-section-head-tight">
              <h3>{home.brainSection.realWorkTitle}</h3>
              <p>{home.brainSection.realWorkSubtitle}</p>
            </div>

            <div className="ews-realwork-grid">
              {home.brainSection.realWorkCases.map((item) => (
                <article key={item.id} className="ews-realwork-card">
                  <h4>{item.title}</h4>
                  <ol className="ews-flow-pills">
                    {item.flowSteps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                  <dl className="ews-case-dl">
                    <div>
                      <dt>{home.brainSection.realWorkLabels.input}</dt>
                      <dd>{item.input}</dd>
                    </div>
                    <div>
                      <dt>{home.brainSection.realWorkLabels.deliverable}</dt>
                      <dd>{item.deliverable}</dd>
                    </div>
                    <div>
                      <dt>{home.brainSection.realWorkLabels.boundary}</dt>
                      <dd>{item.boundary}</dd>
                    </div>
                    <div>
                      <dt>{home.brainSection.realWorkLabels.acceptance}</dt>
                      <dd>{item.acceptance}</dd>
                    </div>
                  </dl>
                </article>
              ))}
            </div>

            <div className="ews-method-card">
              <div className="ews-method-head">
                <span className="ews-badge-accent">{home.brainSection.methodology.badge}</span>
                <h4>{home.brainSection.methodology.title}</h4>
                <p>{home.brainSection.methodology.summary}</p>
              </div>
              <details className="ews-method-details">
                <summary>
                  <span>{home.brainSection.methodology.toggleLabel}</span>
                  <SiteIcon name="chevron-down" />
                </summary>
                <div className="ews-method-body">
                  <div className="ews-method-part">
                    <strong>{home.brainSection.methodology.tenQuestionsLabel}</strong>
                    <p>{home.brainSection.methodology.tenQuestions}</p>
                  </div>
                  <div className="ews-method-part">
                    <strong>{home.brainSection.methodology.fiveRulesLabel}</strong>
                    <ul className="ews-method-rules">
                      {home.brainSection.methodology.fiveRules.map((rule) => (
                        <li key={rule}>
                          <SiteIcon name="shield" />
                          <span>{rule}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              </details>
            </div>
          </div>
        </div>
      </section>

      {/* 4. 与通用 AI 工具的差异：场景适配 + FDE 工程化服务 */}
      <section id="differentiation" className="ews-section ews-section-tinted">
        <div className="ews-container">
          <div className="ews-section-head">
            <h2>{home.diffSection.title}</h2>
            <p>{home.diffSection.subtitle}</p>
          </div>

          <div className="ews-roadmap-grid">
            {home.diffSection.cards.map((card) => (
              <div key={card.id} className="ews-roadmap-card">
                <div className="ews-roadmap-head">
                  <span className="ews-badge-accent">{card.badge}</span>
                </div>
                <h3>{card.title}</h3>
                <p>{card.summary}</p>
                <ul className="ews-check-list">
                  {card.points.map((pt) => (
                    <li key={pt}>
                      <span className="ews-list-check">
                        <SiteIcon name="check" />
                      </span>
                      <span>{pt}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          <div className="ews-conclusion-card">
            <div className="ews-conclusion-statement">{home.diffSection.conclusion}</div>
            {showPartnersPage && (
              <div className="ews-conclusion-partner">
                <span>{home.diffSection.partnerPrompt}</span>
                <a
                  className="ews-btn ews-btn-secondary ews-btn-sm"
                  href={buildPath({ locale: content.locale, page: 'partners' })}
                  onClick={(e) => {
                    e.preventDefault();
                    onNavigate('partners');
                  }}
                >
                  <span>{home.diffSection.partnerActionLabel}</span>
                  <SiteIcon name="arrow-right" />
                </a>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 5. 数据安全与自主可控 */}
      <section id="security" className="ews-section">
        <div className="ews-container">
          <div className="ews-section-head">
            <h2>{home.securitySection.title}</h2>
            <p>{home.securitySection.subtitle}</p>
          </div>

          <div className="ews-security-grid">
            {home.securitySection.pillars.map((pillar) => (
              <div key={pillar.id} className="ews-security-card">
                <span className="ews-badge-accent">{pillar.badge}</span>
                <h3>{pillar.title}</h3>
                <p>{pillar.description}</p>
                <ul className="ews-check-list">
                  {pillar.highlights.map((item) => (
                    <li key={item}>
                      <span className="ews-list-check">
                        <SiteIcon name="check" />
                      </span>
                      <span>{item}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>

          {/* 机密场景本地化小模型/大模型：按要求作为不突出的可选增强项并如实说明 */}
          <div className="ews-optional-callout">
            <div className="ews-optional-head">
              <span className="ews-badge-neutral">
                {home.securitySection.localModelOptional.badge}
              </span>
              <strong>{home.securitySection.localModelOptional.title}</strong>
            </div>
            <p>{home.securitySection.localModelOptional.summary}</p>
            <p className="ews-optional-honest">
              {home.securitySection.localModelOptional.honestNote}
            </p>
          </div>

          <div className="ews-guardrail-strip">
            {home.securitySection.governanceRules.map((rule) => (
              <div key={rule} className="ews-guardrail-item">
                <SiteIcon name="shield" />
                <span>{rule}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 6. 落地路径 + 6 个脱敏交付案例 + 核心团队 */}
      <section id="cases" className="ews-section ews-section-tinted">
        <div className="ews-container">
          <div className="ews-section-head">
            <h2>{home.rolloutAndCasesSection.rolloutTitle}</h2>
            <p>{home.rolloutAndCasesSection.rolloutSubtitle}</p>
          </div>

          <div className="ews-stepper-grid">
            {home.rolloutAndCasesSection.rolloutSteps.map((step) => (
              <div key={step.step} className="ews-step-card">
                <div className="ews-roadmap-head">
                  <span className="ews-badge-accent">{step.step}</span>
                  <span className="ews-badge-neutral">{step.metricTag}</span>
                </div>
                <h3>{step.title}</h3>
                <p>{step.description}</p>
              </div>
            ))}
          </div>

          <div className="ews-cases-wrap">
            <div className="ews-section-head">
              <h2>{home.rolloutAndCasesSection.casesTitle}</h2>
              <p>{home.rolloutAndCasesSection.casesSubtitle}</p>
            </div>

            <div className="ews-cases-grid">
              {home.rolloutAndCasesSection.cases.map((item) => (
                <article key={item.id} className="ews-case-card">
                  <div className="ews-case-top">
                    <span className="ews-badge-neutral">{item.industry}</span>
                    <h3>{item.client}</h3>
                  </div>

                  <dl className="ews-case-dl">
                    <div>
                      <dt>{home.rolloutAndCasesSection.caseLabels.before}</dt>
                      <dd>{item.before}</dd>
                    </div>
                    <div>
                      <dt>{home.rolloutAndCasesSection.caseLabels.bottleneck}</dt>
                      <dd>{item.bottleneck}</dd>
                    </div>
                    <div>
                      <dt>{home.rolloutAndCasesSection.caseLabels.built}</dt>
                      <dd>
                        <strong>{item.built}</strong>
                      </dd>
                    </div>
                  </dl>

                  <div className="ews-case-impact">
                    <span>{home.rolloutAndCasesSection.caseLabels.impact}</span>
                    <p>{item.impact}</p>
                  </div>
                </article>
              ))}
            </div>
          </div>

          <div className="ews-team-card">
            <span className="ews-badge-accent">{home.rolloutAndCasesSection.teamBadge}</span>
            <h3>{home.rolloutAndCasesSection.teamTitle}</h3>
            <p>{home.rolloutAndCasesSection.teamBody}</p>
          </div>

          <p className="ews-disclaimer">{home.rolloutAndCasesSection.disclaimer}</p>
        </div>
      </section>

      {/* 7. 底部收口 CTA */}
      <BookendCTA
        title={home.bottomCta.title}
        subtitle={home.bottomCta.subtitle}
        primaryAction={{
          label: home.bottomCta.primaryLabel,
          page: 'enterprise',
          anchor: 'booking',
        }}
        secondaryAction={
          showPartnersPage
            ? {
                label: home.bottomCta.secondaryLabel,
                page: 'partners',
                anchor: 'partner-booking',
              }
            : {
                label: home.bottomCta.callLabel,
                href: SITE_CONFIG.contactPhoneHref,
              }
        }
        locale={content.locale}
        onNavigate={onNavigate}
      />
    </>
  );
}
