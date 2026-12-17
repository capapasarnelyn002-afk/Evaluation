import type { QuestionLogic } from '../utils/formLogic';
export type ActivityType = 'training' | 'livelihood' | 'seminar' | 'outreach' | 'community_service';

export type UserRole = 'admin' | 'participant';

export interface UserAccount {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  department?: string;
  title?: string;
  avatar?: string;
  status: 'active' | 'inactive';
  lastLogin?: string;
  createdAt?: string;
}

export type ActivityStatus = 'active' | 'completed' | 'upcoming' | 'draft' | 'archived';
export type SurveyMode = 'online' | 'offline';

export interface Activity {
  id: string;
  title: string;
  activityType: ActivityType;
  description: string;
  instructions?: string;
  date: string;
  startDate?: string;
  deadline?: string;
  venue: string;
  targetBeneficiaries: string;
  organizingDepartment: string;
  leadCoordinator: string;
  trainerOrSpeaker: string;
  status: ActivityStatus;
  surveyMode: SurveyMode;
  totalTargetParticipants: number;
  evaluatedParticipants?: number;
  averageRating?: number;
  assignedFormId?: string;
  createdAt?: string;
}

export type ParticipantCategory =
  | 'farmer_fisherfolk'
  | 'women_cooperative'
  | 'youth_student'
  | 'lgu_official'
  | 'msme_owner'
  | 'community_member';

export interface EvaluationSubmission {
  id: string;
  activityId: string;
  formId?: string;
  formSnapshot?: EvaluationForm;
  participantName: string;
  participantEmail: string;
  participantPhone?: string;
  participantCategory: ParticipantCategory;
  controlNumber: string;
  verificationMethod: 'student_id' | 'sms_code' | 'signed_attendance' | 'offline_form' | 'public_link' | 'scanned_questionnaire';
  coreRatings: {
    satisfaction: number;
    objectives: number;
    relevance: number;
    facilities: number;
    timeManagement: number;
    organization: number;
  };
  specificRatings: Record<string, number>;
  customAnswers?: Record<string, any>;
  meanRating: number;
  comments: {
    strengths: string;
    improvements: string;
    suggestions: string;
  };
  sentiment: {
    overall: 'positive' | 'neutral' | 'negative';
    score: number;
    topics: string[];
    concernUrgency: 'low' | 'medium' | 'high' | 'critical';
  };
  submissionSource: 'online' | 'offline_synced';
  submittedAt: string;
  syncedAt?: string;
  deviceInfo: string;
  verified: boolean;
  consentAccepted: boolean;
  adminFollowUpStatus?: 'none' | 'pending' | 'in_progress' | 'resolved';
  adminNotes?: string;
}

// Evaluation Form Builder Types
export type QuestionType =
  | 'short_text'
  | 'paragraph'
  | 'single_choice'
  | 'multiple_choice'
  | 'dropdown'
  | 'linear_scale'
  | 'rating_scale'
  | 'star_rating'
  | 'likert_scale'
  | 'multiple_choice_grid'
  | 'checkbox_grid'
  | 'date'
  | 'time'
  | 'number'
  | 'yes_no'
  | 'rubric_table'
  | 'section_title'
  | 'instructions'
  | 'long_text'
  | 'email';

export interface FormQuestion {
  id: string;
  criterionName?: string;
  label: string;
  description?: string;
  type: QuestionType;
  required: boolean;
  options?: string[];
  scaleMin?: number;
  scaleMax?: number;
  scaleMinLabel?: string;
  scaleMaxLabel?: string;
  scaleLabels?: string[];
  criteria?: string[];
  minSelections?: number;
  maxSelections?: number;
  weight?: number;
  /** Show this question only when an earlier answer matches. See utils/formLogic.ts. */
  showIf?: QuestionLogic;
}

export interface FormSection {
  id: string;
  title: string;
  description?: string;
  questions: FormQuestion[];
}

export interface EvaluationForm {
  id: string;
  title: string;
  description: string;
  instructions?: string;
  status: 'draft' | 'published' | 'archived';
  publicEnabled?: boolean;
  expiresAt?: string | null;
  version: number;
  targetActivityType?: ActivityType | 'all';
  activityId?: string;
  targetRespondent?: string;
  purpose?: string;
  originalFileName?: string;
  sections: FormSection[];
  createdAt: string;
  updatedAt: string;
}

// Survey Management Types
export interface SurveyQuestion {
  id: string;
  title: string;
  description?: string;
  type: 'rating_scale' | 'single_choice' | 'multiple_choice' | 'text';
  required: boolean;
  options?: string[];
}

export interface SurveyResponse {
  id: string;
  surveyId: string;
  respondentName?: string;
  respondentEmail?: string;
  isAnonymous: boolean;
  answers: Record<string, any>;
  submittedAt: string;
}

export interface Survey {
  id: string;
  title: string;
  description: string;
  instructions?: string;
  status: 'draft' | 'published' | 'closed';
  isAnonymous: boolean;
  targetAudience: string;
  startDate: string;
  endDate: string;
  questions: SurveyQuestion[];
  responsesCount?: number;
  createdAt: string;
}

// Website Theme & Customization Types
export interface TypographySettings {
  baseFontSize: number; // in rem (e.g. 1.0)
  pageTitleSize: number; // in rem (e.g. 1.5)
  sectionHeadingSize: number; // in rem (e.g. 1.125)
  bodyTextSize: number; // in rem (e.g. 0.875)
  labelSize: number; // in rem (e.g. 0.75)
  buttonTextSize: number; // in rem (e.g. 0.75)
  tableTextSize: number; // in rem (e.g. 0.75)
  navTextSize: number; // in rem (e.g. 0.875)
  metricNumberSize: number; // in rem (e.g. 1.875)
  smallTextSize: number; // in rem (e.g. 0.6875)
  // Font Color Customization
  pageTitleColor?: string; // Main page title & hero header text color
  sectionHeadingColor?: string; // Section header, subheadings, and card titles
  bodyTextColor?: string; // Primary body text, descriptions, table rows
  mutedTextColor?: string; // Subtitles, captions, helper text, timestamps
  labelTextColor?: string; // Form input labels, table column headers, status tags
}

export interface LogoHistoryItem {
  id: string;
  sourceType: 'file' | 'url' | 'preset';
  value: string;
  name: string;
  timestamp: string;
  previewUrl?: string;
  sizeBytes?: number;
}

export type ManagedContentType =
  | 'text'
  | 'heading'
  | 'paragraph'
  | 'image'
  | 'card'
  | 'announcement'
  | 'button'
  | 'link'
  | 'divider'
  | 'two-column'
  | 'three-column'
  | 'footer-column'
  | 'contact'
  | 'social';

export interface ManagedContentBlock {
  id: string;
  type: ManagedContentType;
  title?: string;
  body?: string;
  imageUrl?: string;
  linkUrl?: string;
  buttonLabel?: string;
  visible: boolean;
  alignment?: 'left' | 'center' | 'right';
  backgroundColor?: string;
  textColor?: string;
  borderColor?: string;
  fontSize?: string;
  padding?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface LoginPageSettings {
  layout: 'split' | 'centered';
  panelSide: 'left' | 'right';
  logoSource: 'university' | 'custom';
  logoUrl: string;
  logoPlacement: 'panel' | 'form';
  logoAlign: 'left' | 'center' | 'right';
  logoSize: 'sm' | 'md' | 'lg' | 'xl';
  logoShape: 'none' | 'rounded' | 'circle';
  logoTile: boolean;
  /** Picture shown at the bottom of the colored panel: the SLSU mascots, the admin's own image, or none. */
  panelImage: 'mascots' | 'custom' | 'none';
  panelImageUrl: string;
  /** 2 once the page was saved with the current design; older saves are upgraded when shown. */
  layoutVersion?: number;
  orgName: string;
  headline: string;
  description: string;
  features: string[];
  formTitle: string;
  formSubtitle: string;
  useThemeColors: boolean;
  backgroundStyle: 'gradient' | 'solid';
  backgroundColor: string;
  backgroundColor2: string;
  textColor: string;
  showGoogleButton: boolean;
  showPublicFormsLink: boolean;
  showStatus: boolean;
  footerNote: string;
}

export interface WebsiteTheme {
  siteName: string;
  siteTagline: string;
  logoText: string;
  primaryColor: string;
  secondaryColor: string;
  accentColor: string;
  pageBgColor: string;
  cardBgColor: string;
  sidebarBgColor: string;
  sidebarTextColor: string;
  sidebarLogoColor?: string;
  sidebarLogoBg?: string;
  sidebarLogoTextColor?: string;
  sidebarLogoType?: 'icon' | 'image';
  sidebarLogoUrl?: string;
  sidebarLogoIcon?: 'building' | 'graduation' | 'award' | 'shield' | 'landmark' | 'book' | 'sparkles';
  sidebarLogoShape?: 'rounded' | 'circle' | 'square';
  sidebarLogoHistory?: LogoHistoryItem[];
  sidebarActiveItemBg?: string;
  sidebarActiveItemText?: string;
  sidebarBorderColor?: string;
  /** Notice boxes (form instructions) and selected answer options on public forms. See utils/publicFormColors.ts. */
  noticeBgColor?: string;
  noticeTextColor?: string;
  noticeBorderColor?: string;
  choiceSelectedBgColor?: string;
  choiceSelectedTextColor?: string;
  headerEnabled?: boolean;
  headerBackgroundColor?: string;
  headerBgColor: string;
  headerTextColor: string;
  headerFontFamily?: string;
  headerFontSize?: string;
  headerFontWeight?: number;
  headerHeight?: string;
  headerPadding?: string;
  headerBorderColor?: string;
  headerBorderRadius?: string;
  headerAlignment?: string;
  headerTitle?: string;
  headerSubtitle?: string;
  headerLogoVisible?: boolean;
  headerLogoSize?: string;
  headerLogoPosition?: 'left' | 'center' | 'right';
  footerEnabled?: boolean;
  footerBackgroundColor?: string;
  footerTextColor?: string;
  footerFontFamily?: string;
  footerFontSize?: string;
  footerFontWeight?: number;
  footerHeight?: string;
  footerPadding?: string;
  footerBorderColor?: string;
  footerAlignment?: string;
  footerTitle?: string;
  footerSubtitle?: string;
  footerLogoVisible?: boolean;
  footerLogoSize?: string;
  footerContent?: ManagedContentBlock[];
  pageContent?: Record<string, ManagedContentBlock[]>;
  loginPage?: LoginPageSettings;
  buttonPrimaryBg: string;
  buttonPrimaryText: string;
  linkTextColor: string;
  fontColorTitle?: string;
  fontColorHeading?: string;
  fontColorBody?: string;
  fontColorMuted?: string;
  fontColorLabel?: string;
  successColor: string;
  warningColor: string;
  errorColor: string;
  themeMode: 'light' | 'dark' | 'system';
  typography?: TypographySettings;
}

export interface AuditLog {
  id: string;
  timestamp: string;
  adminName: string;
  action: string;
  resourceId: string;
  participantControlNumber?: string;
  reason: string;
  ipAddress?: string;
  status?: 'success' | 'failed';
}

export interface KPIItem {
  metric: string;
  value: string;
  status: 'Excellent' | 'Good' | 'Needs Attention';
  benchmark: string;
}

export interface AIActionableRecommendation {
  category: 'Logistics & Facilities' | 'Curriculum & Content' | 'Trainer Capability' | 'Community Partnership';
  recommendation: string;
  expectedImpact: string;
  responsibleUnit: string;
  priority: 'High' | 'Medium' | 'Low';
}

/** One row of the action matrix: every row is backed by a measured finding. */
export interface ActionMatrixRow {
  area: string;
  findings: string;
  action: string;
  impact: string;
  unit: string;
  priority: 'High' | 'Medium' | 'Low';
}

export interface AIExecutiveReport {
  /** The exact counts of the recorded data the report covers, so the report always agrees with the program list. */
  scope?: { program: string; submissions: number; targetParticipants?: number };
  reportTitle: string;
  generatedDate: string;
  executiveSummary: string;
  keyPerformanceIndicators: KPIItem[];
  recurringStrengths: {
    topic: string;
    summary: string;
    sentimentRatio: string;
  }[];
  criticalWeaknesses: {
    topic: string;
    summary: string;
    severity: 'Low' | 'Medium' | 'High';
  }[];
  aiActionableRecommendations: AIActionableRecommendation[];
  evidenceQuotes: {
    quote: string;
    theme: string;
  }[];
  /** Section III: the ratings counted from the recorded submissions. */
  quantitative?: { intro: string; distribution: number[]; questions: Array<{ question: string; mean: number }> };
  /** Section IV: the written comments of the recorded submissions. */
  qualitative?: { intro: string; sentiment: { positive: number; neutral: number; negative: number }; themes: string[] };
  /** Section VII: the action matrix, built from the measured findings. */
  actionMatrix?: ActionMatrixRow[];
  /** Section VIII. */
  conclusion?: string;
  policyNotice: string;
}

export interface QuestionDefinition {
  id: string;
  label: string;
  description?: string;
  category: 'core' | 'specific';
}

export interface SystemMetrics {
  totalUsers: number;
  adminUsers: number;
  participantUsers: number;
  totalActivities: number;
  activeActivities: number;
  completedActivities: number;
  upcomingActivities: number;
  draftActivities: number;
  totalSurveys: number;
  publishedSurveys: number;
  totalSurveyResponses: number;
  totalEvaluations: number;
  overallSatisfactionMean: number;
  turnoutCompletionRate: number;
  totalAuditEvents: number;
  recentActivityFeed: {
    id: string;
    action: string;
    target: string;
    actor: string;
    timestamp: string;
  }[];
}
