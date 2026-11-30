import { buildPath } from '../router.js';
import type { SiteContent } from '../types.js';
import { SiteIcon } from '../components/icons.js';
import { LeadBookingSection } from '../components/LeadBookingSection.js';
import type { NavigateFn } from '../components/Sections.js';

/** 面向区域渠道商、行业集成商与合作伙伴的专属页面。 */
export function PartnersPage({
  content,
  onNavigate,
  leadEndpoint,
  contactEmail,
}: {
  readonly content: SiteContent;
  readonly onNavigate: NavigateFn;
  readonly leadEndpoint?: string | undefined;
  readonly contactEmail?: string | undefined;
}) {
  const { partners } = content;

  return (
    <>
      <section className="ews-hero ews-hero-compact">
        <div className="ews-container">
          <div className="ews-hero-center">
            <div className="ews-hero-eyebrow">
              <SiteIcon name="spark" />
              <span>{partners.eyebrow}</span>
            </div>
            <h1 className="ews-hero-title">{partners.title}</h1>
            <p className="ews-hero-sub">{partners.subtitle}</p>
            <div className="ews-cta-row">
              <a className="ews-btn ews-btn-dark ews-btn-lg" href="#partner-booking">
                <span>{partners.primaryCta}</span>
                <SiteIcon name="arrow-right" />
              </a>
              <a
                className="ews-btn ews-btn-secondary ews-btn-lg"
                href={buildPath({ locale: content.locale, page: 'home' })}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigate('home', undefined, 'cases');
                }}
              >
                <span>{partners.secondaryCta}</span>
              </a>
            </div>
          </div>
        </div>
      </section>

      {/* 为什么渠道伙伴转向 EvoWork */}
      <section className="ews-section">
        <div className="ews-container">
          <div className="ews-section-head">
            <h2>{partners.whyTitle}</h2>
            <p>{partners.whySubtitle}</p>
          </div>

          <div className="ews-status-table-wrap">
            <table className="ews-compare-table">
              <thead>
                <tr>
                  <th>{content.locale === 'zh' ? '关键维度' : 'Dimension'}</th>
                  <th>
                    {content.locale === 'zh' ? '代理通用 AI 工具' : 'Reselling Generic AI Tools'}
                  </th>
                  <th>
                    {content.locale === 'zh' ? '合作推广 EvoWork' : 'Partnering With EvoWork'}
                  </th>
                </tr>
              </thead>
              <tbody>
                {partners.whyCompare.map((row) => (
                  <tr key={row.topic}>
                    <td data-label={content.locale === 'zh' ? '关键维度' : 'Dimension'}>
                      <strong>{row.topic}</strong>
                    </td>
                    <td
                      className="ews-compare-personal"
                      data-label={
                        content.locale === 'zh' ? '代理通用 AI 工具' : 'Reselling Generic AI Tools'
                      }
                    >
                      {row.genericTool}
                    </td>
                    <td
                      className="ews-compare-evowork"
                      data-label={
                        content.locale === 'zh' ? '合作推广 EvoWork' : 'Partnering With EvoWork'
                      }
                    >
                      {row.evoworkPartner}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      {/* 四重渠道赋能支持 */}
      <section className="ews-section ews-section-tinted">
        <div className="ews-container">
          <div className="ews-section-head">
            <h2>{partners.supportTitle}</h2>
            <p>{partners.supportSubtitle}</p>
          </div>

          <div className="ews-security-grid">
            {partners.supportCards.map((card) => (
              <div key={card.id} className="ews-security-card">
                <span className="ews-badge-accent">{card.badge}</span>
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

      {/* 渠道合作申请表单 */}
      <LeadBookingSection
        sectionId="partner-booking"
        kind="partner"
        locale={content.locale}
        copy={partners.booking}
        secondaryTargetPage="enterprise"
        onNavigate={onNavigate}
        leadEndpoint={leadEndpoint}
        contactEmail={contactEmail}
      />
    </>
  );
}
