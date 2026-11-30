import type { SiteContent } from '../types.js';
import { SiteIcon } from '../components/icons.js';
import { LeadBookingSection } from '../components/LeadBookingSection.js';
import type { NavigateFn } from '../components/Sections.js';

/** 企业定制方案与 FDE 工程交付页。 */
export function EnterprisePage({
  content,
  showPartnersPage,
  onNavigate,
  leadEndpoint,
  contactEmail,
}: {
  readonly content: SiteContent;
  readonly showPartnersPage: boolean;
  readonly onNavigate: NavigateFn;
  readonly leadEndpoint?: string | undefined;
  readonly contactEmail?: string | undefined;
}) {
  const { enterprise } = content;

  return (
    <>
      <section className="ews-hero ews-hero-compact">
        <div className="ews-container">
          <div className="ews-hero-center">
            <div className="ews-hero-eyebrow">
              <SiteIcon name="shield" />
              <span>{enterprise.eyebrow}</span>
            </div>
            <h1 className="ews-hero-title">{enterprise.title}</h1>
            <p className="ews-hero-sub">{enterprise.subtitle}</p>
            <div className="ews-cta-row">
              <a className="ews-btn ews-btn-brand ews-btn-lg" href="#booking">
                <span>{enterprise.primaryCta}</span>
                <SiteIcon name="arrow-right" />
              </a>
              <a className="ews-btn ews-btn-secondary ews-btn-lg" href="#enterprise-security">
                <span>{enterprise.secondaryCta}</span>
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* 主打：量身定制 + FDE 工程化交付 */}
      <section className="ews-section">
        <div className="ews-container">
          <div className="ews-section-head">
            <h2>{enterprise.fdeSectionTitle}</h2>
            <p>{enterprise.fdeSectionSubtitle}</p>
          </div>

          <div className="ews-roadmap-grid">
            {enterprise.fdeCards.map((card) => (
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
        </div>
      </section>

      {/* 三种部署形态 */}
      <section id="enterprise-security" className="ews-section ews-section-tinted">
        <div className="ews-container">
          <div className="ews-section-head">
            <h2>{enterprise.modesTitle}</h2>
            <p>{enterprise.modesSubtitle}</p>
          </div>

          <div className="ews-modes-grid">
            {enterprise.modes.map((mode) => (
              <div
                key={mode.id}
                className={mode.id === 'private' ? 'ews-mode-card is-featured' : 'ews-mode-card'}
              >
                <div>
                  <span
                    className={mode.id === 'private' ? 'ews-badge-accent' : 'ews-badge-neutral'}
                  >
                    {mode.badge}
                  </span>
                </div>
                <h3>{mode.title}</h3>
                <p>{mode.summary}</p>
                <ul className="ews-check-list">
                  {mode.points.map((pt) => (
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
        </div>
      </section>

      {/* 企业核心安全与审计能力 + 本地模型可选增强 */}
      <section className="ews-section">
        <div className="ews-container">
          <div className="ews-section-head">
            <h2>{enterprise.coreSecurityTitle}</h2>
            <p>{enterprise.coreSecuritySubtitle}</p>
          </div>

          <div className="ews-roadmap-grid">
            {enterprise.coreSecurityCards.map((card) => (
              <div key={card.id} className="ews-roadmap-card">
                <div className="ews-roadmap-head">
                  <span className="ews-badge-accent">{card.badge}</span>
                </div>
                <h3>{card.title}</h3>
                <p>{card.summary}</p>
                <ul className="ews-check-list">
                  {card.flowSteps.map((step) => (
                    <li key={step}>
                      <span className="ews-list-check">
                        <SiteIcon name="check" />
                      </span>
                      <span>{step}</span>
                    </li>
                  ))}
                </ul>
                <div className="ews-tab-stage-highlight">{card.highlight}</div>
              </div>
            ))}
          </div>

          <div className="ews-optional-callout">
            <div className="ews-optional-head">
              <span className="ews-badge-neutral">{enterprise.localModelOptional.badge}</span>
              <strong>{enterprise.localModelOptional.title}</strong>
            </div>
            <p>{enterprise.localModelOptional.summary}</p>
            <p className="ews-optional-honest">{enterprise.localModelOptional.honestNote}</p>
          </div>
        </div>
      </section>

      {/* 企业级能力全景表 */}
      <section className="ews-section ews-section-tinted">
        <div className="ews-container">
          <div className="ews-section-head">
            <h2>{enterprise.statusTitle}</h2>
            <p>{enterprise.statusSubtitle}</p>
          </div>

          <div className="ews-status-table-wrap">
            <table className="ews-status-table">
              <thead>
                <tr>
                  <th>{enterprise.statusColumns[0]}</th>
                  <th>{enterprise.statusColumns[1]}</th>
                  <th>{enterprise.statusColumns[2]}</th>
                </tr>
              </thead>
              <tbody>
                {enterprise.statusRows.map((row) => (
                  <tr key={row.capability}>
                    <td data-label={enterprise.statusColumns[0]}>
                      <strong>{row.capability}</strong>
                    </td>
                    <td data-label={enterprise.statusColumns[1]}>
                      <span
                        className={
                          row.status === 'ready' ? 'ews-badge-accent' : 'ews-badge-neutral'
                        }
                      >
                        {row.statusLabel}
                      </span>
                    </td>
                    <td data-label={enterprise.statusColumns[2]}>{row.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* 预约现场演示与方案评估 */}
      <LeadBookingSection
        sectionId="booking"
        kind="enterprise"
        locale={content.locale}
        copy={enterprise.booking}
        secondaryTargetPage={showPartnersPage ? 'partners' : undefined}
        onNavigate={onNavigate}
        leadEndpoint={leadEndpoint}
        contactEmail={contactEmail}
      />
    </>
  );
}
