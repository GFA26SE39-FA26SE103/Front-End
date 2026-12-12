// Display API enum values without changing the values used by filters and requests.
export function displayStatus(value: string): string {
  if (value === 'PENDING_MANAGER') return 'Pending manager approval';
  if (!/^[A-Z][A-Z0-9_]*$/.test(value)) return value;
  return value[0] + value.slice(1).toLowerCase().replaceAll('_', ' ');
}
