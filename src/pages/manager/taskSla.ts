export function taskSlaLabel(deadline: string | null | undefined, completed: string | null | undefined, asOf: string, status: string) {
  if (!deadline || !Number.isFinite(Date.parse(deadline))) return 'Not available';
  if (completed) return Date.parse(completed) <= Date.parse(deadline) ? 'Met' : 'Completed late';
  if (status === 'CANCELLED') return 'Cancelled';
  if (status === 'VERIFIED') return 'Completion time unavailable';
  const seconds = Math.floor((Date.parse(asOf) - Date.parse(deadline)) / 1000);
  if (seconds < 0) return 'Within deadline';
  if (seconds === 0) return 'Overdue now';
  if (seconds < 60) return `Overdue by ${seconds} sec`;
  if (seconds < 3600) return `Overdue by ${Math.floor(seconds / 60)} min`;
  if (seconds < 86400) return `Overdue by ${Math.floor(seconds / 3600)} hr`;
  return `Overdue by ${Math.floor(seconds / 86400)} days`;
}
