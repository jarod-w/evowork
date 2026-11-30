import { useEffect, useState } from 'react';

import { buildPath } from '../router.js';
import type { Locale, PageId, SiteContent } from '../types.js';
import { BrandMark, SiteIcon } from './icons.js';

export interface FloatingPillNavProps {
  readonly content: SiteContent;
  readonly activePage: PageId;
  readonly showPartnersPage: boolean;
  readonly onNavigate: (page: PageId, docSlug?: string, anchor?: string) => void;
  readonly onSwitchLocale: (next: Locale) => void;
}

/**
 * 居中悬浮毛玻璃胶囊导航栏。
 */
export function FloatingPillNav({
  content,
  activePage,
  showPartnersPage,
  onNavigate,
  onSwitchLocale,
}: FloatingPillNavProps) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const nextLocale: Locale = content.locale === 'zh' ? 'en' : 'zh';
  const navItems = content.nav.items.filter((item) => showPartnersPage || item.page !== 'partners');

  useEffect(() => {
    if (!mobileOpen) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') setMobileOpen(false);
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileOpen]);

  function handleNavClick(page: PageId, docSlug?: string, anchor?: string) {
    setMobileOpen(false);
    onNavigate(page, docSlug, anchor);
  }

  return (
    <header className="ews-nav-wrap">
      <div className="ews-nav-pill" role="navigation" aria-label={content.meta.siteName}>
        <a
          className="ews-nav-brand"
          href={buildPath({ locale: content.locale, page: 'home' })}
          onClick={(e) => {
            e.preventDefault();
            handleNavClick('home');
          }}
        >
          <BrandMark />
          <span className="ews-nav-wordmark">{content.meta.siteName}</span>
        </a>

        <nav className="ews-nav-links" aria-label="Main">
          {navItems.map((item) => {
            const active = item.page === activePage;
            return (
              <a
                key={item.page}
                href={buildPath({ locale: content.locale, page: item.page })}
                className={active ? 'ews-nav-link is-active' : 'ews-nav-link'}
                aria-current={active ? 'page' : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  handleNavClick(item.page);
                }}
              >
                {item.label}
              </a>
            );
          })}
        </nav>

        <div className="ews-nav-actions">
          <button
            type="button"
            className="ews-locale-pill"
            onClick={() => onSwitchLocale(nextLocale)}
            aria-label={`Switch language to ${content.common.switchLocaleLabel}`}
          >
            <SiteIcon name="globe" />
            <span>{content.common.switchLocaleLabel}</span>
          </button>

          <a
            className="ews-nav-primary ews-hide-sm"
            href={buildPath({ locale: content.locale, page: 'enterprise' })}
            onClick={(e) => {
              e.preventDefault();
              handleNavClick('enterprise', undefined, 'booking');
            }}
          >
            <span>{content.nav.bookDemo}</span>
            <SiteIcon name="arrow-right" />
          </a>

          <button
            type="button"
            className="ews-nav-menu-btn"
            aria-expanded={mobileOpen}
            aria-label={mobileOpen ? content.common.menuClose : content.common.menuOpen}
            onClick={() => setMobileOpen((prev) => !prev)}
          >
            <SiteIcon name={mobileOpen ? 'close' : 'menu'} />
          </button>
        </div>
      </div>

      {mobileOpen && (
        <>
          <div
            className="ews-mobile-backdrop"
            aria-hidden="true"
            onClick={() => setMobileOpen(false)}
          />
          <div className="ews-mobile-drawer">
            <div className="ews-mobile-drawer-links">
              {navItems.map((item) => {
                const active = item.page === activePage;
                return (
                  <a
                    key={item.page}
                    href={buildPath({ locale: content.locale, page: item.page })}
                    className={active ? 'ews-mobile-link is-active' : 'ews-mobile-link'}
                    onClick={(e) => {
                      e.preventDefault();
                      handleNavClick(item.page);
                    }}
                  >
                    {item.label}
                  </a>
                );
              })}
            </div>
            <div className="ews-mobile-drawer-ctas">
              {showPartnersPage && (
                <a
                  className="ews-btn ews-btn-secondary ews-btn-block"
                  href={buildPath({ locale: content.locale, page: 'partners' })}
                  onClick={(e) => {
                    e.preventDefault();
                    handleNavClick('partners', undefined, 'partner-booking');
                  }}
                >
                  {content.nav.partnerCta}
                </a>
              )}
              <a
                className="ews-btn ews-btn-dark ews-btn-block"
                href={buildPath({ locale: content.locale, page: 'enterprise' })}
                onClick={(e) => {
                  e.preventDefault();
                  handleNavClick('enterprise', undefined, 'booking');
                }}
              >
                <span>{content.nav.bookDemo}</span>
                <SiteIcon name="arrow-right" />
              </a>
            </div>
          </div>
        </>
      )}
    </header>
  );
}
