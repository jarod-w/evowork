import { type FormEvent, useState } from 'react';

import { SITE_CONFIG } from '../config.js';
import type { BookingFormCopy, Locale, PageId } from '../types.js';
import { SiteIcon } from './icons.js';
import type { NavigateFn } from './Sections.js';

interface LeadPayload {
  readonly kind: 'enterprise' | 'partner';
  readonly name: string;
  readonly email: string;
  readonly company: string;
  readonly segment: string;
  readonly interests: readonly string[];
  readonly notes: string;
  readonly locale: Locale;
  readonly submittedAt: string;
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

function buildMailtoHref(contactEmail: string, payload: LeadPayload): string {
  const tag = payload.kind === 'partner' ? 'EvoWork Partner' : 'EvoWork Enterprise';
  const subject = `[${tag}] ${payload.company} — ${payload.name}`;
  const body = [
    `Name: ${payload.name}`,
    `Email: ${payload.email}`,
    `Company: ${payload.company}`,
    `Scale / Type: ${payload.segment}`,
    `Interests: ${payload.interests.join(', ') || '-'}`,
    `Notes: ${payload.notes || '-'}`,
  ].join('\n');
  return `mailto:${contactEmail}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/**
 * 可复用线索预约与合作申请表单（企业定制页 & 渠道合作页共用）。
 */
export function LeadBookingSection({
  sectionId,
  kind,
  locale,
  copy,
  secondaryTargetPage,
  onNavigate,
  leadEndpoint = SITE_CONFIG.leadEndpoint,
  contactEmail = SITE_CONFIG.contactEmail,
}: {
  readonly sectionId: string;
  readonly kind: 'enterprise' | 'partner';
  readonly locale: Locale;
  readonly copy: BookingFormCopy;
  readonly secondaryTargetPage?: PageId | undefined;
  readonly onNavigate: NavigateFn;
  readonly leadEndpoint?: string | undefined;
  readonly contactEmail?: string | undefined;
}) {
  const { form } = copy;
  const idPrefix = kind === 'partner' ? 'ew-partner' : 'ew-lead';

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [company, setCompany] = useState('');
  const [segment, setSegment] = useState(form.teamSizeOptions[1] ?? form.teamSizeOptions[0] ?? '');
  const [interests, setInterests] = useState<string[]>([form.interestOptions[0] ?? '']);
  const [notes, setNotes] = useState('');
  const [consent, setConsent] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [submittedPayload, setSubmittedPayload] = useState<LeadPayload | null>(null);
  const [submittedViaPreview, setSubmittedViaPreview] = useState(false);

  function toggleInterest(label: string) {
    setInterests((prev) =>
      prev.includes(label) ? prev.filter((item) => item !== label) : [...prev, label],
    );
  }

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setErrorMessage(null);

    if (!name.trim()) {
      setErrorMessage(form.validationName);
      return;
    }
    if (!isValidEmail(email)) {
      setErrorMessage(form.validationEmail);
      return;
    }
    if (!company.trim()) {
      setErrorMessage(form.validationCompany);
      return;
    }
    if (!consent) {
      setErrorMessage(form.validationConsent);
      return;
    }

    const payload: LeadPayload = {
      kind,
      name: name.trim(),
      email: email.trim(),
      company: company.trim(),
      segment,
      interests,
      notes: notes.trim(),
      locale,
      submittedAt: new Date().toISOString(),
    };

    setSubmitting(true);
    try {
      if (leadEndpoint) {
        const res = await fetch(leadEndpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status}`);
        }
        setSubmittedViaPreview(false);
      } else {
        setSubmittedViaPreview(true);
      }
      setSubmittedPayload(payload);
    } catch {
      setErrorMessage(`${form.errorTitle}：${form.errorFallback} ${contactEmail}`);
    } finally {
      setSubmitting(false);
    }
  }

  function handleReset() {
    setSubmittedPayload(null);
    setErrorMessage(null);
    setName('');
    setEmail('');
    setCompany('');
    setNotes('');
    setConsent(false);
  }

  return (
    <section id={sectionId} className="ews-section">
      <div className="ews-container">
        <div className="ews-booking-split">
          <div className="ews-booking-info">
            <h2>{copy.title}</h2>
            <p>{copy.subtitle}</p>

            <h3>{copy.expectationsTitle}</h3>
            <ul className="ews-check-list">
              {copy.expectations.map((item) => (
                <li key={item}>
                  <span className="ews-list-check">
                    <SiteIcon name="check" />
                  </span>
                  <span>{item}</span>
                </li>
              ))}
            </ul>

            <div className="ews-direct-contacts">
              <div className="ews-direct-email">
                <span>{copy.directPhoneLabel}</span>
                <a className="ews-inline-link" href={SITE_CONFIG.contactPhoneHref}>
                  <SiteIcon name="phone" />
                  <span>{SITE_CONFIG.contactPhoneDisplay}</span>
                </a>
              </div>
              <div className="ews-direct-email">
                <span>{copy.directEmailLabel}</span>
                <a className="ews-inline-link" href={`mailto:${contactEmail}`}>
                  <SiteIcon name="mail" />
                  <span>{contactEmail}</span>
                </a>
              </div>
            </div>
          </div>

          <div className="ews-form-card">
            {submittedPayload ? (
              <div className="ews-form-success" role="status">
                <span className="ews-badge-accent">
                  <SiteIcon name="check" />
                  <span>{form.successTitle}</span>
                </span>
                <h3>{form.successTitle}</h3>
                <p>{submittedViaPreview ? form.successPreviewBody : form.successBody}</p>
                <div className="ews-cta-row">
                  {submittedViaPreview && (
                    <a
                      className="ews-btn ews-btn-brand"
                      href={buildMailtoHref(contactEmail, submittedPayload)}
                    >
                      <SiteIcon name="mail" />
                      <span>{contactEmail}</span>
                    </a>
                  )}
                  {secondaryTargetPage && (
                    <button
                      type="button"
                      className="ews-btn ews-btn-secondary"
                      onClick={() => onNavigate(secondaryTargetPage)}
                    >
                      {form.successSecondaryCta}
                    </button>
                  )}
                  <button type="button" className="ews-btn ews-btn-secondary" onClick={handleReset}>
                    {form.successReset}
                  </button>
                </div>
              </div>
            ) : (
              <form
                className="ews-form-grid"
                noValidate
                onSubmit={(e) => {
                  void handleSubmit(e);
                }}
              >
                <div className="ews-field">
                  <label htmlFor={`${idPrefix}-name`}>{form.nameLabel} *</label>
                  <input
                    id={`${idPrefix}-name`}
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={form.namePlaceholder}
                    required
                  />
                </div>

                <div className="ews-field">
                  <label htmlFor={`${idPrefix}-email`}>{form.emailLabel} *</label>
                  <input
                    id={`${idPrefix}-email`}
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={form.emailPlaceholder}
                    required
                  />
                </div>

                <div className="ews-field">
                  <label htmlFor={`${idPrefix}-company`}>{form.companyLabel} *</label>
                  <input
                    id={`${idPrefix}-company`}
                    type="text"
                    value={company}
                    onChange={(e) => setCompany(e.target.value)}
                    placeholder={form.companyPlaceholder}
                    required
                  />
                </div>

                <div className="ews-field">
                  <label htmlFor={`${idPrefix}-segment`}>{form.teamSizeLabel}</label>
                  <select
                    id={`${idPrefix}-segment`}
                    value={segment}
                    onChange={(e) => setSegment(e.target.value)}
                  >
                    {form.teamSizeOptions.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="ews-field is-full">
                  <label>{form.interestsLabel}</label>
                  <div className="ews-chip-group">
                    {form.interestOptions.map((opt) => {
                      const selected = interests.includes(opt);
                      return (
                        <button
                          key={opt}
                          type="button"
                          aria-pressed={selected}
                          className={
                            selected ? 'ews-interest-chip is-selected' : 'ews-interest-chip'
                          }
                          onClick={() => toggleInterest(opt)}
                        >
                          {opt}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="ews-field is-full">
                  <label htmlFor={`${idPrefix}-notes`}>{form.notesLabel}</label>
                  <textarea
                    id={`${idPrefix}-notes`}
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder={form.notesPlaceholder}
                  />
                </div>

                <div className="ews-field is-full">
                  <label className="ews-consent-row">
                    <input
                      type="checkbox"
                      checked={consent}
                      onChange={(e) => setConsent(e.target.checked)}
                    />
                    <span>{form.consentText}</span>
                  </label>
                </div>

                {errorMessage && (
                  <div className="ews-field is-full">
                    <div className="ews-form-error" role="alert">
                      {errorMessage}
                    </div>
                  </div>
                )}

                <div className="ews-field is-full">
                  <button
                    type="submit"
                    className="ews-btn ews-btn-brand ews-btn-lg ews-btn-block"
                    disabled={submitting}
                  >
                    {submitting ? form.submittingLabel : form.submitLabel}
                  </button>
                  {!leadEndpoint && <p className="ews-form-hint">{form.previewModeNote}</p>}
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
