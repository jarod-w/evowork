export type Locale = 'zh' | 'en';

export type PageId = 'home' | 'enterprise' | 'partners' | 'download' | 'docs';

export type PlatformId = 'macos' | 'windows';

export interface RouteState {
  readonly locale: Locale;
  readonly page: PageId;
  readonly docSlug?: string | undefined;
}

export interface ActionLink {
  readonly label: string;
  readonly page?: PageId | undefined;
  readonly docSlug?: string | undefined;
  readonly href?: string | undefined;
  readonly anchor?: string | undefined;
  readonly external?: boolean | undefined;
}

export interface HeroStageView {
  readonly id: 'brain-assets' | 'dept-delivery';
  readonly tabLabel: string;
  readonly windowTitle: string;
  readonly statusBadge: string;
  readonly summaryBanner: string;
  readonly metrics: readonly {
    readonly label: string;
    readonly value: string;
    readonly note: string;
  }[];
  readonly rows: readonly {
    readonly col1: string;
    readonly col2: string;
    readonly col3: string;
    readonly tone?: 'neutral' | 'good' | 'warn' | undefined;
  }[];
  readonly footnote: string;
}

export interface ComparisonRow {
  readonly dimension: string;
  readonly personalAi: string;
  readonly evoworkBrain: string;
  readonly keyTakeaway: string;
}

export interface BrainLoopStep {
  readonly step: string;
  readonly title: string;
  readonly description: string;
  readonly assetNote: string;
}

export interface DepartmentScenarioRow {
  readonly department: string;
  readonly input: string;
  readonly output: string;
}

export interface LedgerCalculatorContent {
  readonly badge: string;
  readonly title: string;
  readonly subtitle: string;
  readonly privacyNote: string;
  readonly unitPerYear: string;
  readonly kpis: {
    readonly costLabel: string;
    readonly costNote: string;
    readonly revenueLabel: string;
    readonly revenueNote: string;
    readonly marginLabel: string;
    readonly marginNote: string;
  };
  readonly costLedger: {
    readonly number: string;
    readonly title: string;
    readonly description: string;
    readonly headcountLabel: string;
    readonly headcountUnit: string;
    readonly annualCostLabel: string;
    readonly annualCostUnit: string;
    readonly weeklyHoursLabel: string;
    readonly weeklyHoursUnit: string;
    readonly backOfficeLabel: string;
    readonly backOfficeUnit: string;
    readonly tenPercentPrefix: string;
    readonly tenPercentSuffix: string;
    readonly scalePrefix: string;
    readonly scaleSuffix: string;
    readonly aiRoleLabel: string;
    readonly aiRoleText: string;
  };
  readonly growthLedger: {
    readonly number: string;
    readonly title: string;
    readonly description: string;
    readonly missedLeadsLabel: string;
    readonly missedLeadsUnit: string;
    readonly winRateLabel: string;
    readonly winRateUnit: string;
    readonly dealSizeLabel: string;
    readonly dealSizeUnit: string;
    readonly marginRateLabel: string;
    readonly marginRateUnit: string;
    readonly missedSummaryPrefix: string;
    readonly missedSummaryMid: string;
    readonly missedSummarySuffix: string;
    readonly aiRoleLabel: string;
    readonly aiRoleText: string;
  };
  readonly assetLedger: {
    readonly number: string;
    readonly title: string;
    readonly prompt: string;
    readonly questions: readonly string[];
    readonly aiRoleLabel: string;
    readonly aiRoleText: string;
  };
  readonly quote: string;
}

export interface TwoSurfaceCard {
  readonly id: 'employee-desktop' | 'enterprise-admin';
  readonly badge: string;
  readonly title: string;
  readonly description: string;
  readonly previewTitle: string;
  readonly previewStatus: string;
  readonly previewItems: readonly {
    readonly label: string;
    readonly detail: string;
  }[];
}

export interface TaskBoundaryCase {
  readonly id: string;
  readonly title: string;
  readonly flowSteps: readonly string[];
  readonly input: string;
  readonly deliverable: string;
  readonly boundary: string;
  readonly acceptance: string;
}

export interface DelegationMethodology {
  readonly badge: string;
  readonly title: string;
  readonly summary: string;
  readonly toggleLabel: string;
  readonly tenQuestionsLabel: string;
  readonly tenQuestions: string;
  readonly fiveRulesLabel: string;
  readonly fiveRules: readonly string[];
}

export interface DifferentiatorCard {
  readonly id: string;
  readonly badge: string;
  readonly title: string;
  readonly summary: string;
  readonly points: readonly string[];
}

export interface SecurityPillar {
  readonly id: string;
  readonly badge: string;
  readonly title: string;
  readonly description: string;
  readonly highlights: readonly string[];
}

export interface RolloutStep {
  readonly step: string;
  readonly title: string;
  readonly description: string;
  readonly metricTag: string;
}

export interface CaseStudyItem {
  readonly id: string;
  readonly industry: string;
  readonly client: string;
  readonly before: string;
  readonly bottleneck: string;
  readonly built: string;
  readonly impact: string;
}

export interface StepItem {
  readonly number: string;
  readonly title: string;
  readonly description: string;
  readonly action?: ActionLink | undefined;
}

export interface PlatformDownloadSpec {
  readonly id: PlatformId;
  readonly name: string;
  readonly arch: string;
  readonly badge: string;
  readonly fileName: string;
  readonly sizeText: string;
  readonly requirements: string;
  readonly url: string;
  readonly sha256Hint: string;
  readonly highlights: readonly string[];
}

export interface DocCallout {
  readonly tone: 'info' | 'tip' | 'warn';
  readonly title: string;
  readonly body: string;
}

export interface DocSection {
  readonly id: string;
  readonly heading: string;
  readonly paragraphs: readonly string[];
  readonly bullets?: readonly string[] | undefined;
  readonly code?: string | undefined;
  readonly callout?: DocCallout | undefined;
}

export interface DocArticle {
  readonly slug: string;
  readonly groupId: string;
  readonly title: string;
  readonly summary: string;
  readonly readingTime: string;
  readonly sections: readonly DocSection[];
}

export interface DocGroup {
  readonly id: string;
  readonly label: string;
  readonly collapsible?: boolean | undefined;
  readonly defaultCollapsed?: boolean | undefined;
}

export interface EnterpriseModeCard {
  readonly id: string;
  readonly badge: string;
  readonly title: string;
  readonly summary: string;
  readonly points: readonly string[];
}

export interface EnterpriseCapabilityCard {
  readonly id: string;
  readonly badge: string;
  readonly title: string;
  readonly summary: string;
  readonly flowSteps: readonly string[];
  readonly highlight: string;
}

export interface EnterpriseStatusRow {
  readonly capability: string;
  readonly status: 'ready' | 'optional';
  readonly statusLabel: string;
  readonly detail: string;
}

export interface BookingFormCopy {
  readonly title: string;
  readonly subtitle: string;
  readonly expectationsTitle: string;
  readonly expectations: readonly string[];
  readonly directPhoneLabel: string;
  readonly directEmailLabel: string;
  readonly form: {
    readonly nameLabel: string;
    readonly namePlaceholder: string;
    readonly emailLabel: string;
    readonly emailPlaceholder: string;
    readonly companyLabel: string;
    readonly companyPlaceholder: string;
    readonly teamSizeLabel: string;
    readonly teamSizeOptions: readonly string[];
    readonly interestsLabel: string;
    readonly interestOptions: readonly string[];
    readonly notesLabel: string;
    readonly notesPlaceholder: string;
    readonly consentText: string;
    readonly submitLabel: string;
    readonly submittingLabel: string;
    readonly previewModeNote: string;
    readonly validationName: string;
    readonly validationEmail: string;
    readonly validationCompany: string;
    readonly validationConsent: string;
    readonly successTitle: string;
    readonly successBody: string;
    readonly successPreviewBody: string;
    readonly successReset: string;
    readonly successSecondaryCta: string;
    readonly errorTitle: string;
    readonly errorFallback: string;
  };
}

export interface PartnerValueCard {
  readonly id: string;
  readonly badge: string;
  readonly title: string;
  readonly summary: string;
  readonly points: readonly string[];
}

export interface SiteContent {
  readonly locale: Locale;
  readonly htmlLang: string;
  readonly meta: {
    readonly siteName: string;
    readonly tagline: string;
    readonly pageTitles: Record<PageId, string>;
  };
  readonly common: {
    readonly copied: string;
    readonly copyCommand: string;
    readonly switchLocaleLabel: string;
    readonly menuOpen: string;
    readonly menuClose: string;
  };
  readonly nav: {
    readonly items: readonly { readonly page: PageId; readonly label: string }[];
    readonly partnerCta: string;
    readonly bookDemo: string;
  };
  readonly home: {
    readonly eyebrow: string;
    readonly headline: string;
    readonly subheadline: string;
    readonly primaryCta: string;
    readonly secondaryCta: string;
    readonly ledgerCta: string;
    readonly trustStrip: readonly string[];
    readonly stageCaption: string;
    readonly heroViews: readonly HeroStageView[];
    readonly painSection: {
      readonly title: string;
      readonly subtitle: string;
      readonly fiveProblemsTitle: string;
      readonly fiveProblems: readonly string[];
      readonly comparisonHeading: string;
      readonly columns: readonly [string, string, string];
      readonly rows: readonly ComparisonRow[];
      readonly quote: string;
    };
    readonly ledgerSection: LedgerCalculatorContent;
    readonly brainSection: {
      readonly title: string;
      readonly subtitle: string;
      readonly twoSurfacesTitle: string;
      readonly twoSurfacesSubtitle: string;
      readonly twoSurfaces: readonly TwoSurfaceCard[];
      readonly steps: readonly BrainLoopStep[];
      readonly quote: string;
      readonly deptTitle: string;
      readonly deptSubtitle: string;
      readonly deptColumns: readonly [string, string, string];
      readonly departments: readonly DepartmentScenarioRow[];
      readonly scheduleNote: string;
      readonly realWorkTitle: string;
      readonly realWorkSubtitle: string;
      readonly realWorkLabels: {
        readonly input: string;
        readonly deliverable: string;
        readonly boundary: string;
        readonly acceptance: string;
      };
      readonly realWorkCases: readonly TaskBoundaryCase[];
      readonly methodology: DelegationMethodology;
    };
    readonly diffSection: {
      readonly title: string;
      readonly subtitle: string;
      readonly cards: readonly DifferentiatorCard[];
      readonly conclusion: string;
      readonly partnerPrompt: string;
      readonly partnerActionLabel: string;
    };
    readonly securitySection: {
      readonly title: string;
      readonly subtitle: string;
      readonly pillars: readonly SecurityPillar[];
      readonly localModelOptional: {
        readonly badge: string;
        readonly title: string;
        readonly summary: string;
        readonly honestNote: string;
      };
      readonly governanceRules: readonly string[];
    };
    readonly rolloutAndCasesSection: {
      readonly rolloutTitle: string;
      readonly rolloutSubtitle: string;
      readonly rolloutSteps: readonly RolloutStep[];
      readonly casesTitle: string;
      readonly casesSubtitle: string;
      readonly caseLabels: {
        readonly before: string;
        readonly bottleneck: string;
        readonly built: string;
        readonly impact: string;
      };
      readonly cases: readonly CaseStudyItem[];
      readonly teamBadge: string;
      readonly teamTitle: string;
      readonly teamBody: string;
      readonly disclaimer: string;
    };
    readonly bottomCta: {
      readonly title: string;
      readonly subtitle: string;
      readonly primaryLabel: string;
      readonly secondaryLabel: string;
      readonly callLabel: string;
    };
  };
  readonly enterprise: {
    readonly eyebrow: string;
    readonly title: string;
    readonly subtitle: string;
    readonly primaryCta: string;
    readonly secondaryCta: string;
    readonly fdeSectionTitle: string;
    readonly fdeSectionSubtitle: string;
    readonly fdeCards: readonly DifferentiatorCard[];
    readonly modesTitle: string;
    readonly modesSubtitle: string;
    readonly modes: readonly EnterpriseModeCard[];
    readonly coreSecurityTitle: string;
    readonly coreSecuritySubtitle: string;
    readonly coreSecurityCards: readonly EnterpriseCapabilityCard[];
    readonly localModelOptional: {
      readonly badge: string;
      readonly title: string;
      readonly summary: string;
      readonly honestNote: string;
    };
    readonly statusTitle: string;
    readonly statusSubtitle: string;
    readonly statusColumns: readonly [string, string, string];
    readonly statusRows: readonly EnterpriseStatusRow[];
    readonly booking: BookingFormCopy;
  };
  readonly partners: {
    readonly eyebrow: string;
    readonly title: string;
    readonly subtitle: string;
    readonly primaryCta: string;
    readonly secondaryCta: string;
    readonly whyTitle: string;
    readonly whySubtitle: string;
    readonly whyCompare: readonly {
      readonly topic: string;
      readonly genericTool: string;
      readonly evoworkPartner: string;
    }[];
    readonly supportTitle: string;
    readonly supportSubtitle: string;
    readonly supportCards: readonly PartnerValueCard[];
    readonly booking: BookingFormCopy;
  };
  readonly download: {
    readonly eyebrow: string;
    readonly title: string;
    readonly subtitle: string;
    readonly detectedLabel: string;
    readonly downloadButton: string;
    readonly requirementsLabel: string;
    readonly checksumLabel: string;
    readonly unavailableNotice: string;
    readonly platforms: readonly PlatformDownloadSpec[];
    readonly unsignedGuide: {
      readonly badge: string;
      readonly title: string;
      readonly subtitle: string;
      readonly command: string;
      readonly note: string;
      readonly steps: readonly string[];
    };
    readonly windowsTip: {
      readonly badge: string;
      readonly title: string;
      readonly body: string;
    };
    readonly quickStartTitle: string;
    readonly quickStartSubtitle: string;
    readonly quickStartSteps: readonly StepItem[];
  };
  readonly docs: {
    readonly title: string;
    readonly subtitle: string;
    readonly searchPlaceholder: string;
    readonly emptySearch: string;
    readonly onThisPage: string;
    readonly previousLabel: string;
    readonly nextLabel: string;
    readonly groups: readonly DocGroup[];
    readonly articles: readonly DocArticle[];
  };
  readonly footer: {
    readonly copyright: string;
    readonly companyEntity: string;
    readonly regionalPartnerNote: string;
    readonly licenseNote: string;
    readonly links: readonly ActionLink[];
  };
  readonly mobileBar: {
    readonly ariaLabel: string;
    readonly demoLabel: string;
    readonly callLabel: string;
  };
}
