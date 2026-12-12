import type { TaskStatus } from '../../api/tasks';

export const labels: Record<TaskStatus, string> = { OFFERED: 'Awaiting acceptance', ACCEPTED: 'Accepted', IN_PROGRESS: 'In progress',
  SUBMITTED: 'Awaiting verification', VERIFIED: 'Verified', CANCELLED: 'Cancelled' };
export const origins: Record<string, string> = { OPERATIONAL_EVENT: 'Operational event', INCIDENT: 'Incident', STAFF_REPORT: 'Staff report', MANUAL: 'Manual' };

export const date = (value?: string | null) => value ? new Date(value).toLocaleString('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'medium', timeStyle: 'short',
}) : '—';
