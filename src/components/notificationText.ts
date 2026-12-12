import type { NotificationItem } from '../api/notifications';

const alerts = new Map([
  ['SLA_RESPONSE_WARNING', 'Task acceptance due soon'],
  ['SLA_RESPONSE_BREACH', 'Task acceptance overdue'],
  ['SLA_RESOLUTION_WARNING', 'Task resolution due soon'],
  ['SLA_RESOLUTION_BREACH', 'Task resolution overdue'],
  ['INCIDENT_SLA_WARNING', 'Incident resolution due soon'],
  ['INCIDENT_SLA_BREACH', 'Incident resolution overdue'],
]);

const deadlineFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Ho_Chi_Minh', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
});

// Stored SLA notifications include the UTC deadline in the message, including older inbox entries.
export function compactNotification(item: NotificationItem): NotificationItem {
  const title = alerts.get(item.type);
  if (!title) return item;
  const marker = /: (?:the SLA deadline has passed|\d+% of the SLA time has passed) — /.exec(item.message);
  const stamp = /\(deadline (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)?)\)\.?\s*$/.exec(item.message);
  if (!marker || !stamp) return item;
  const deadline = new Date(/(?:Z|[+-]\d\d:\d\d)$/.test(stamp[1]) ? stamp[1] : stamp[1] + 'Z');
  if (Number.isNaN(deadline.getTime())) return item;
  const subject = item.message.slice(0, marker.index);
  return { ...item, title, message: `${subject} · Due ${deadlineFormat.format(deadline)}` };
}
