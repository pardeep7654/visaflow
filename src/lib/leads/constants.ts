import type {
  ConsentSource,
  ConsentType,
  EducationLevel,
  FollowUpOutcome,
  FollowUpType,
  LeadPriority,
  LeadStatus,
  StudentStatus,
  TestScoreStatus,
  TestType,
  VisaType,
} from "@/generated/prisma/enums";

export const LEAD_STATUSES = ["NEW", "CONTACTED", "QUALIFIED", "FOLLOW_UP", "INTERESTED", "CONVERTED", "LOST"] as const satisfies readonly LeadStatus[];

export const LEAD_STATUS_LABELS: Record<LeadStatus, string> = {
  NEW: "New",
  CONTACTED: "Contacted",
  QUALIFIED: "Qualified",
  FOLLOW_UP: "Follow-up",
  INTERESTED: "Interested",
  CONVERTED: "Converted",
  LOST: "Lost",
};

/**
 * Allowed pipeline moves. CONVERTED is reachable ONLY through the conversion
 * workflow (which creates the student atomically), never by a status change.
 */
export const LEAD_TRANSITIONS: Record<LeadStatus, readonly LeadStatus[]> = {
  NEW: ["CONTACTED", "LOST"],
  CONTACTED: ["QUALIFIED", "FOLLOW_UP", "LOST"],
  QUALIFIED: ["FOLLOW_UP", "INTERESTED", "LOST"],
  FOLLOW_UP: ["CONTACTED", "QUALIFIED", "INTERESTED", "LOST"],
  INTERESTED: ["FOLLOW_UP", "LOST"],
  CONVERTED: [],
  LOST: ["NEW"],
};

/** Statuses from which a lead may be converted into a student. */
export const CONVERTIBLE_STATUSES: readonly LeadStatus[] = ["INTERESTED"];

export function canTransition(from: LeadStatus, to: LeadStatus): boolean {
  return LEAD_TRANSITIONS[from].includes(to);
}

export const LEAD_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const satisfies readonly LeadPriority[];
export const LEAD_PRIORITY_LABELS: Record<LeadPriority, string> = { LOW: "Low", MEDIUM: "Medium", HIGH: "High", URGENT: "Urgent" };

export const VISA_TYPES = ["STUDY", "VISITOR", "WORK", "PR", "SPOUSE_FAMILY", "OTHER"] as const satisfies readonly VisaType[];
export const VISA_TYPE_LABELS: Record<VisaType, string> = {
  STUDY: "Study visa",
  VISITOR: "Visitor visa",
  WORK: "Work permit",
  PR: "Permanent residence",
  SPOUSE_FAMILY: "Spouse / family",
  OTHER: "Other",
};

export const EDUCATION_LEVELS = ["SECONDARY", "HIGHER_SECONDARY", "DIPLOMA", "BACHELORS", "MASTERS", "DOCTORATE", "OTHER"] as const satisfies readonly EducationLevel[];
export const EDUCATION_LEVEL_LABELS: Record<EducationLevel, string> = {
  SECONDARY: "10th / Secondary",
  HIGHER_SECONDARY: "12th / Higher secondary",
  DIPLOMA: "Diploma",
  BACHELORS: "Bachelor's",
  MASTERS: "Master's",
  DOCTORATE: "Doctorate",
  OTHER: "Other",
};

export const FOLLOW_UP_TYPES = ["CALL", "MEETING", "EMAIL", "WHATSAPP"] as const satisfies readonly FollowUpType[];
export const FOLLOW_UP_TYPE_LABELS: Record<FollowUpType, string> = { CALL: "Call", MEETING: "Meeting", EMAIL: "Email", WHATSAPP: "WhatsApp" };

export const FOLLOW_UP_OUTCOMES = ["CONNECTED", "NO_ANSWER", "CALLBACK_REQUESTED", "INTERESTED", "NOT_INTERESTED", "OTHER"] as const satisfies readonly FollowUpOutcome[];
export const FOLLOW_UP_OUTCOME_LABELS: Record<FollowUpOutcome, string> = {
  CONNECTED: "Connected",
  NO_ANSWER: "No answer",
  CALLBACK_REQUESTED: "Callback requested",
  INTERESTED: "Interested",
  NOT_INTERESTED: "Not interested",
  OTHER: "Other",
};

export const STUDENT_STATUSES = ["ACTIVE", "ON_HOLD", "COMPLETED", "WITHDRAWN"] as const satisfies readonly StudentStatus[];
export const STUDENT_STATUS_LABELS: Record<StudentStatus, string> = { ACTIVE: "Active", ON_HOLD: "On hold", COMPLETED: "Completed", WITHDRAWN: "Withdrawn" };

export const TEST_TYPES = ["IELTS_ACADEMIC", "IELTS_GENERAL", "PTE_ACADEMIC", "TOEFL_IBT", "DUOLINGO", "CELPIP", "OTHER"] as const satisfies readonly TestType[];
export const TEST_TYPE_LABELS: Record<TestType, string> = {
  IELTS_ACADEMIC: "IELTS Academic",
  IELTS_GENERAL: "IELTS General",
  PTE_ACADEMIC: "PTE Academic",
  TOEFL_IBT: "TOEFL iBT",
  DUOLINGO: "Duolingo English Test",
  CELPIP: "CELPIP",
  OTHER: "Other",
};
export const TEST_SCORE_STATUSES = ["PLANNED", "BOOKED", "TAKEN"] as const satisfies readonly TestScoreStatus[];
export const TEST_SCORE_STATUS_LABELS: Record<TestScoreStatus, string> = { PLANNED: "Planned", BOOKED: "Booked", TAKEN: "Taken" };

export const CONSENT_TYPES = ["DATA_PROCESSING", "MARKETING", "WHATSAPP", "EMAIL", "SMS", "DOCUMENT_SHARING"] as const satisfies readonly ConsentType[];
export const CONSENT_TYPE_LABELS: Record<ConsentType, string> = {
  DATA_PROCESSING: "Processing of personal data",
  MARKETING: "Marketing communication",
  WHATSAPP: "WhatsApp messages",
  EMAIL: "Email messages",
  SMS: "SMS messages",
  DOCUMENT_SHARING: "Sharing documents with institutions",
};
export const CONSENT_SOURCES = ["VERBAL", "WRITTEN_FORM", "WEB_FORM", "EMAIL", "WHATSAPP", "OTHER"] as const satisfies readonly ConsentSource[];
export const CONSENT_SOURCE_LABELS: Record<ConsentSource, string> = {
  VERBAL: "Verbal (in person / call)",
  WRITTEN_FORM: "Signed written form",
  WEB_FORM: "Web form",
  EMAIL: "Email",
  WHATSAPP: "WhatsApp",
  OTHER: "Other",
};

/** Default lead sources created for every agency. */
export const DEFAULT_LEAD_SOURCES = [
  "Walk-in",
  "Phone call",
  "Website",
  "Facebook",
  "Instagram",
  "Google Ads",
  "Referral",
  "Education fair",
  "WhatsApp",
  "Other",
] as const;

export const DESTINATION_COUNTRIES = ["Canada", "Australia", "United Kingdom", "United States", "New Zealand", "Ireland", "Germany", "France", "Other Europe", "Other"] as const;

export const PAGE_SIZE = 25;
