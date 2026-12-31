import { apiFetch } from './client';
import type { AnalyticsQuery } from './analytics';

export type RecommendationWorkspace = 'manager' | 'operator';
export type RecommendationStatus = 'AVAILABLE' | 'DEFERRED' | 'ACCEPTED' | 'DISMISSED' | 'EXPIRED';
export type RecommendationDecision = 'ACCEPTED' | 'DEFERRED' | 'DISMISSED';
export type HistoricalRecommendationSource = 'EVENTS' | 'INCIDENTS';
export type HistoricalRecommendationEvidence = {
  from: string;
  to: string;
  timeZone: string;
  zoneName: string;
  eventTypeName: string;
  localHour: number | null;
  source?: HistoricalRecommendationSource;
  eventCount: number;
  daysWithEvents: number;
  periodDays: number;
  evidenceVersion: string;
  dataScope?: 'LIVE' | 'RECORDED' | 'LEGACY';
  ruleVersion?: string | null;
  assessment?: {
    // The names after MONITOR are only on suggestions saved before the three-reason rule.
    trigger: 'SERIOUS' | 'REPEATED' | 'INCREASING' | 'MONITOR' | 'CRITICAL' | 'PROLONGED' | 'CLUSTER' | 'SURGE' | 'REPEATED_HOUR' | 'FREQUENT';
    priority: 'HIGH' | 'MEDIUM' | 'LOW';
    criticalCount: number; longestMinutes: number | null;
    repeatHour: number | null; repeatDays: number; canPlanStaffing: boolean;
    recentWeek: number | null; previousWeek: number | null;
  } | null;
};

export type HistoricalSourceRecord = { recordId: string; source: HistoricalRecommendationSource; typeName: string;
  zoneName: string; recordedAt: string; status: string; sourceKind: string };
export type HistoricalAnalysisGroup = { evidence: HistoricalRecommendationEvidence; records: HistoricalSourceRecord[]; recurring: boolean };
export type HistoricalAnalysisSummary = { from: string; to: string; timeZone: string; generatedAt: string; includesToday: boolean;
  source: HistoricalRecommendationSource | 'BOTH'; dataScope: 'LIVE' | 'RECORDED';
  events: { total: number; eligible: number }; incidents: { total: number; eligible: number };
  excludedRecorded: number; excludedUnknown: number; recurringPatterns: number; actionableGroups?: number; groups: HistoricalAnalysisGroup[] };

export type StaffingImpact = {
  workDate: string; role: string; target: number; status: string; baseline?: string | null;
  hour?: number | null; beforeStaff?: number | null; afterStaff?: number | null;
  before?: number | null; after?: number | null; reason?: string | null;
};

export type RecommendationAction = 'ADD_CASHIER' | 'ADD_FLOOR_STAFF' | 'REDIRECT_QUEUE' | 'CHECK_COUNTER' | 'CHANGE_LAYOUT'
  | 'ARRANGE_MAINTENANCE' | 'CHECK_MORE_OFTEN' | 'OTHER';
export type FollowUp = { action: RecommendationAction; reviewOn: string; status: 'WAITING' | 'IMPROVED' | 'STILL_HAPPENING' | 'INSUFFICIENT';
  days: number; before?: number | null; after?: number | null };

export type Recommendation = {
  context?: { action: RecommendationAction; mainIssue?: { title: string; count: number } | null;
    counter?: { unattended: number; known: number } | null; previous?: FollowUp | null } | null;
  actions?: RecommendationAction[] | null;
  actionPlan?: { action: RecommendationAction; reviewOn: string } | null;
  followUp?: FollowUp | null;
  recommendationId: string;
  zoneId: string | null;
  eventId: string | null;
  recommendationType: string;
  title: string;
  description: string;
  status: RecommendationStatus;
  generatedAt: string;
  expiresAt: string | null;
  reviewedByUserId: string | null;
  reviewedAt: string | null;
  historicalEvidence?: HistoricalRecommendationEvidence | null;
  historicalModel?: string | null;
  activePlan?: { recommendationId: string; workDate: string; role: string; target: number;
    status: 'PENDING' | 'SCHEDULED' | 'MONITORING' } | null;
  impacts?: StaffingImpact[] | null;
  staffing?: { priorImpact?: StaffingImpact | null; enabledCountersNow: number; sampleSize: number; meanScheduledStaff: number; samplesWithoutSchedule: number;
    meanCheckedInStaff?: number | null; verifiedSamples?: number;
    traffic?: { samples: number; meanPeople: number; meanQueue: number | null; adjacentZone: string | null; adjacentQueue: number | null; matchedSamples: number; matchedSourceQueue: number | null } | null;
  } | null;
  decisionReason?: string | null;
  reviewedByName?: string | null;
  historicalRecords?: HistoricalSourceRecord[] | null;
  guidance: {
    rationale: string;
    immediateSteps: string[];
    recheckAfterMinutes: number;
    escalationCondition: string;
  } | null;
  evidence: {
    signal: { eventType: string; alertLevel: string; metric: number; unit: string; warningThreshold: number;
      criticalThreshold: number; sustainSeconds: number; slaPriority: string | null };
    observedAt: string;
    confidence: string;
    slaPolicyVersion: number | null;
  } | null;
};

type RecommendationPage = { items: Recommendation[]; page: number; pageSize: number; hasMore: boolean };
export type HistoricalGenerationResult = { recommendations: Recommendation[]; reason: string | null; summary?: HistoricalAnalysisSummary };
const base = (workspace: RecommendationWorkspace) => `/api/${workspace}/recommendations`;

export function listRecommendations(workspace: RecommendationWorkspace, page: number, status: RecommendationStatus | '', signal: AbortSignal) {
  const params = new URLSearchParams({ page: String(page), pageSize: '20' });
  if (workspace === 'manager' && status) params.set('status', status);
  return apiFetch<RecommendationPage>(`${base(workspace)}?${params}`, { signal });
}

export const getRecommendation = (workspace: RecommendationWorkspace, id: string, signal: AbortSignal) =>
  apiFetch<Recommendation>(`${base(workspace)}/${encodeURIComponent(id)}`, { signal });

export const decideRecommendation = (id: string, decision: RecommendationDecision, reason: string,
  plan?: { action: RecommendationAction; reviewAfterDays?: number }) =>
  apiFetch<Recommendation>(`${base('manager')}/${encodeURIComponent(id)}/decision`, {
    method: 'POST', body: JSON.stringify({ decision, reason: reason.trim() || null, ...plan }),
  });

export const generateHistoricalRecommendations = (query: AnalyticsQuery & { source: HistoricalRecommendationSource }, signal: AbortSignal) =>
  apiFetch<HistoricalGenerationResult>(`${base('manager')}/generate-historical`, {
    method: 'POST', body: JSON.stringify(query), timeoutMs: 125000, signal,
  });

export const analyzeRecommendations = (query: AnalyticsQuery & { source: HistoricalRecommendationSource | 'BOTH'; dataScope: 'LIVE' | 'RECORDED' }, signal: AbortSignal) =>
  apiFetch<HistoricalGenerationResult>(`${base('manager')}/analyze`, {
    method: 'POST', body: JSON.stringify(query), timeoutMs: 125000, signal,
  });
