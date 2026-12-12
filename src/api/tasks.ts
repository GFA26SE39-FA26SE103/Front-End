import { apiFetch } from './client';

export const taskStatuses = ['OFFERED', 'ACCEPTED', 'IN_PROGRESS', 'SUBMITTED', 'VERIFIED', 'CANCELLED'] as const;
export type TaskStatus = typeof taskStatuses[number];
export type OperationalTask = {
  taskId: string; origin: string; sourceCode: string; eventTypeCode: string | null;
  title: string; instructions: string | null; priority: string; raisedFrom: string | null;
  zoneId: string; zoneName: string; cameraCode: string | null; status: TaskStatus; assignmentType: string;
  assigneeUserId: string | null; assigneeName: string | null; createdAt: string;
  assignedAt: string | null; acceptedAt: string | null; plannedStartAt: string | null;
  startedAt: string | null; submittedAt: string | null; eventClearedAt: string | null;
  needsAssignment: boolean; updatedAt: string;
  slaPolicyId?: string | null; slaPriorityCode?: string | null; slaPolicyVersion?: number | null;
  responseDeadlineAt?: string | null; resolutionDeadlineAt?: string | null;
  /** AUTO verifies from validated metrics/checklist and falls back to MANUAL; MANUAL needs an Operator decision. */
  verificationMode?: VerificationMode | null; verificationMethod?: string | null;
  rejectionCount?: number; pendingManualStaffUserId?: string | null; pendingManualStaffName?: string | null;
  /** Why the previous assignment ended, e.g. REJECTED_TWICE (auto re-dispatch) or REJECTED_AFTER_REASSIGNMENT (Operator). */
  lastAssignmentEndReason?: string | null;
  detectionEvidence?: { priority: string; capturedAt: string; imageUrl: string }[];
};
export type VerificationMode = 'AUTO' | 'MANUAL';
export type TaskOffer = {
  offerId: string; taskId: string; origin: string; sourceCode: string; eventTypeCode: string | null; title: string; instructions: string | null;
  priority: string; zoneId: string; zoneName: string; cameraCode: string | null; cameraName: string | null; metricValue: number | null;
  measurementMode: string | null; measurementUnit: string | null; createdAt: string; recipients: number; attempt: number; maxAttempts: number;
  nextAlertAt: string | null; status: string; closedReason: string | null; eventClearedAt: string | null; staffUserId: string; staffName: string | null;
  dispatchCycleId: string; waveNumber: number; dispatchScope: string; expiresAt: string; respondedAt: string | null;
};
export type AssignableStaff = {
  userId: string; fullName: string; assignedToZone: boolean; activeTasks: number; shiftEndsAt: string;
};
export type TaskAssignment = { staffUserId: string; reason: string | null; expectedUpdatedAt: string };
export type ManualTaskOptions = {
  zones: { zoneId: string; name: string; floorName: string }[];
  taskTypes: { code: string; name: string; priorityCode: string; responseTargetSec: number; resolutionTargetSec: number }[];
};
export type ManualTaskRequest = { taskId: string; zoneId: string; taskTypeCode: string; title: string; instructions: string | null };
export const getManualTaskOptions = (signal?: AbortSignal) =>
  apiFetch<ManualTaskOptions>('/api/tasks/manual/options', { signal });
export const createManualTask = (request: ManualTaskRequest) =>
  apiFetch<OperationalTask>('/api/tasks/manual', { method: 'POST', body: JSON.stringify(request) });

const taskPath = (id: string) => `/api/tasks/${encodeURIComponent(id)}`;
export function listTasks(query: { status?: string; needsAssignment?: boolean } = {}, signal?: AbortSignal) {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.needsAssignment) params.set('needsAssignment', 'true');
  return apiFetch<OperationalTask[]>(`/api/tasks${params.size ? `?${params}` : ''}`, { signal });
}
export const getTask = (id: string, signal?: AbortSignal) => apiFetch<OperationalTask>(taskPath(id), { signal });
export type ManagerTaskView = { task: OperationalTask; eventId: string | null; incidentId: string | null;
  verifiedAt: string | null; asOf: string; assignmentHistory: { assignmentId: string; staffName: string | null;
    assignmentType: string; status: string; assignedAt: string; respondedAt: string | null; endedAt: string | null; reason: string | null }[] };
export const getManagerTask = (id: string, signal?: AbortSignal) => apiFetch<ManagerTaskView>(`/api/manager/tasks/${encodeURIComponent(id)}`, { signal });
export type ManagerTaskPage = { items: { task: OperationalTask; verifiedAt: string | null }[];
  total: number; page: number; pageSize: number; asOf: string; zones: { zoneId: string; name: string }[] };
export function listManagerTasks(query: { status: string; zoneId: string; search: string; page: number }, signal?: AbortSignal) {
  const params = new URLSearchParams({ status: query.status, page: String(query.page) });
  if (query.zoneId) params.set('zoneId', query.zoneId);
  if (query.search) params.set('search', query.search);
  return apiFetch<ManagerTaskPage>(`/api/manager/tasks?${params}`, { signal });
}
export function listTaskOffers(query: { status?: string; taskId?: string } = {}, signal?: AbortSignal) {
  const params = new URLSearchParams();
  if (query.status) params.set('status', query.status);
  if (query.taskId) params.set('taskId', query.taskId);
  return apiFetch<TaskOffer[]>(`/api/operator/task-offers${params.size ? `?${params}` : ''}`, { signal });
}
export const getTaskOffer = (id: string, signal?: AbortSignal) => apiFetch<TaskOffer>(`/api/operator/task-offers/${encodeURIComponent(id)}`, { signal });
export const listAssignableStaff = (id: string, signal?: AbortSignal) => apiFetch<AssignableStaff[]>(`${taskPath(id)}/assignable-staff`, { signal });
export const assignTask = (id: string, assignment: TaskAssignment, signal?: AbortSignal) => apiFetch<OperationalTask>(`${taskPath(id)}/assign`, {
  method: 'POST', body: JSON.stringify(assignment), signal,
});

// MF-03 completion: Staff evidence and submission, independent Operator verification (Report 3 §3.7.4–3.7.5).
export type EvidencePhoto = { evidenceId: string; evidenceType: 'BEFORE_PHOTO' | 'AFTER_PHOTO'; imageUrl: string; capturedAt: string };
export type ReviewStatus = 'PENDING' | 'VERIFIED' | 'REJECTED';
export type TaskSubmission = {
  submissionId: string; submittedByUserId: string; submittedByName: string | null; note: string; submittedAt: string;
  reviewStatus: ReviewStatus; rejectReason: string | null; missingPhotoReason?: string | null; photos: EvidencePhoto[];
};
export type TaskEvidence = {
  taskId: string; taskStatus: TaskStatus; verificationMode?: VerificationMode | null; verificationMethod?: string | null; requiresBeforePhoto: boolean; requiresAfterPhoto: boolean; rejectionCount: number;
  drafts: EvidencePhoto[]; submissions: TaskSubmission[];
};
export type TaskCompletionResult = {
  taskId: string; status: TaskStatus; submittedAt: string | null; verifiedAt: string | null; rejectionCount: number;
  assigneeUserId: string | null; updatedAt: string; evidence: TaskEvidence;
};
export const getTaskEvidence = (id: string, signal?: AbortSignal) => apiFetch<TaskEvidence>(`${taskPath(id)}/evidence`, { signal });
/** Photo bytes need the session token, so they are fetched as a blob rather than linked. */
export const getEvidenceImage = (imageUrl: string, signal?: AbortSignal) => apiFetch<Blob>(imageUrl, { responseType: 'blob', signal });
export const verifyTask = (id: string, expectedUpdatedAt: string) => apiFetch<TaskCompletionResult>(`${taskPath(id)}/verify`, {
  method: 'POST', body: JSON.stringify({ expectedUpdatedAt }),
});
export const rejectTask = (id: string, reason: string, expectedUpdatedAt: string) => apiFetch<TaskCompletionResult>(`${taskPath(id)}/reject`, {
  method: 'POST', body: JSON.stringify({ reason, expectedUpdatedAt }),
});
