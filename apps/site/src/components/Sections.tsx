import { SITE_CONFIG } from '../config.js';
import { buildPath } from '../router.js';
import type { ActionLink, Locale, PageId, SiteContent, StepItem } from '../types.js';
import { BrandMark, SiteIcon } from './icons.js';

export type NavigateFn = (page: PageId, docSlug?: string, anchor?: string) => void;

/** 编号步骤指南卡（下载试点与方案步骤复用）。 */
export function StepperGuideBlock({
  title,
  subtitle,
  steps,
  locale,
  onNavigate,
}: {
  readonly title: string;
  readonly subtitle: string;
  readonly steps: readonly StepItem[];
  readonly locale: Locale;
  readonly onNavigate: NavigateFn;
}) {
  return (
    <section className="ews-section">
      <div className="ews-container">
        <div className="ews-section-head">
          <h2>{title}</h2>
          <p>{subtitle}</p>
        </div>

        <div className="ews-stepper-grid">
          {steps.map((step) => (
            <div key={step.number} className="ews-step-card">
              <span className="ews-step-num">{step.number}</span>
              <h3>{step.title}</h3>
              <p>{step.description}</p>
              {step.action && step.action.page && (
                <a
                  className="ews-inline-link"
                  href={buildPath({
                    locale,
                    page: step.action.page,
                    docSlug: step.action.docSlug,
                  })}
                  onClick={(e) => {
                    e.preventDefault();
                    if (step.action?.page) {
                      onNavigate(step.action.page, step.action.docSlug, step.action.anchor);
                    }
                  }}
                >
                  <span>{step.action.label}</span>
                  <SiteIcon name="arrow-right" />
                </a>
              )}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

/** 底部居中收口行动区。 */
export function BookendCTA({
  title,
  subtitle,
  primaryAction,
  secondaryAction,
  locale,
  onNavigate,
}: {
  readonly title: string;
  readonly subtitle: string;
  readonly primaryAction: ActionLink;
  readonly secondaryAction?: ActionLink | undefined;
  readonly locale: Locale;
  readonly onNavigate: NavigateFn;
}) {
  return (
    <section className="ews-bookend">
      <div className="ews-container ews-bookend-inner">
        <h2>{title}</h2>
        <p>{subtitle}</p>
        <div className="ews-cta-row">
          {primaryAction.page && (
            <a
              className="ews-btn ews-btn-dark ews-btn-lg"
              href={buildPath({ locale, page: primaryAction.page, docSlug: primaryAction.docSlug })}
              onClick={(e) => {
                e.preventDefault();
                if (primaryAction.page) {
                  onNavigate(primaryAction.page, primaryAction.docSlug, primaryAction.anchor);
                }
              }}
            >
              <span>{primaryAction.label}</span>
              <SiteIcon name="arrow-right" />
            </a>
          )}
          {secondaryAction && secondaryAction.page && (
            <a
              className="ews-btn ews-btn-secondary ews-btn-lg"
              href={buildPath({
                locale,
                page: secondaryAction.page,
                docSlug: secondaryAction.docSlug,
              })}
              onClick={(e) => {
                e.preventDefault();
                if (secondaryAction.page) {
                  onNavigate(secondaryAction.page, secondaryAction.docSlug, secondaryAction.anchor);
                }
              }}
            >
              <span>{secondaryAction.label}</span>
              <SiteIcon name="arrow-right" />
            </a>
          )}
          {secondaryAction && !secondaryAction.page && secondaryAction.href && (
            <a className="ews-btn ews-btn-secondary ews-btn-lg" href={secondaryAction.href}>
              <SiteIcon name={secondaryAction.href.startsWith('tel:') ? 'phone' : 'arrow-right'} />
              <span>{secondaryAction.label}</span>
            </a>
          )}
        </div>
      </div>
    </section>
  );
}

/** 企业信息与单行页脚。 */
export function MinimalFooter({
  content,
  showPartnersPage,
  onNavigate,
}: {
  readonly content: SiteContent;
  readonly showPartnersPage: boolean;
  readonly onNavigate: NavigateFn;
}) {
  const footerLinks = content.footer.links.filter(
    (link) => showPartnersPage || link.page !== 'partners',
  );
  return (
    <footer className="ews-footer">
      <div className="ews-container ews-footer-stack">
        <div className="ews-footer-inner">
          <div className="ews-footer-left">
            <BrandMark className="ews-brand-mark-sm" />
            <span className="ews-footer-copy">{content.footer.copyright}</span>
            <span className="ews-footer-sep" aria-hidden="true">
              ·
            </span>
            <span className="ews-footer-note">{content.footer.licenseNote}</span>
          </div>

          <div className="ews-footer-links">
            {footerLinks.map((link) => {
              if (link.external && link.href) {
                return (
                  <a
                    key={link.label}
                    className="ews-footer-link"
                    href={link.href}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <span>{link.label}</span>
                  </a>
                );
              }
              if (link.page) {
                const targetPage = link.page;
                return (
                  <a
                    key={link.label}
                    className="ews-footer-link"
                    href={buildPath({
                      locale: content.locale,
                      page: targetPage,
                      docSlug: link.docSlug,
                    })}
                    onClick={(e) => {
                      e.preventDefault();
                      onNavigate(targetPage, link.docSlug, link.anchor);
                    }}
                  >
                    {link.label}
                  </a>
                );
              }
              return null;
            })}
          </div>
        </div>

        <div className="ews-footer-contact">
          <span>{content.footer.companyEntity}</span>
          <span className="ews-footer-sep" aria-hidden="true">
            ·
          </span>
          <span>{content.footer.regionalPartnerNote}</span>
          <span className="ews-footer-sep" aria-hidden="true">
            ·
          </span>
          <a className="ews-footer-link" href={SITE_CONFIG.contactPhoneHref}>
            <SiteIcon name="phone" />
            <span>{SITE_CONFIG.contactPhoneDisplay}</span>
          </a>
          <span className="ews-footer-sep" aria-hidden="true">
            ·
          </span>
          <a className="ews-footer-link" href={`mailto:${SITE_CONFIG.contactEmail}`}>
            <SiteIcon name="mail" />
            <span>{SITE_CONFIG.contactEmail}</span>
          </a>
        </div>
      </div>
    </footer>
  );
}

/** 手机端底部常驻快捷栏（桌面端自动隐藏）。 */
export function MobileStickyBar({
  content,
  onNavigate,
}: {
  readonly content: SiteContent;
  readonly onNavigate: NavigateFn;
}) {
  return (
    <nav className="ews-mobile-bar" aria-label={content.mobileBar.ariaLabel}>
      <a
        className="ews-btn ews-btn-dark"
        href={buildPath({ locale: content.locale, page: 'enterprise' })}
        onClick={(e) => {
          e.preventDefault();
          onNavigate('enterprise', undefined, 'booking');
        }}
      >
        <span>{content.mobileBar.demoLabel}</span>
      </a>
      <a className="ews-btn ews-btn-secondary" href={SITE_CONFIG.contactPhoneHref}>
        <SiteIcon name="phone" />
        <span>{content.mobileBar.callLabel}</span>
      </a>
    </nav>
  );
}
