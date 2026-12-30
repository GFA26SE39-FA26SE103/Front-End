import { usePendingShiftChanges } from './usePendingShiftChanges';
import s from './NotificationToasts.module.css';

/** Pending Manager decisions, independent of whether their notifications were read. */
export function ShiftChangesBadge({ enabled = import.meta.env.MODE !== 'test' }: { enabled?: boolean }) {
  const count = usePendingShiftChanges(enabled) ?? 0;
  return count > 0 ? <span className={s.badge} aria-label={`${count} shift ${count === 1 ? 'change' : 'changes'} awaiting your decision`}>{count > 99 ? '99+' : count}</span> : null;
}
