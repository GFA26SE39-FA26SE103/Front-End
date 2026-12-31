import { useHistoryScroll } from './useHistoryScroll';
import type { ReactNode } from 'react';
import { Sidebar, type SidebarItem } from './Sidebar';
import { ThemeToggle } from './ThemeToggle';
import { NotificationBadge, NotificationToasts } from './NotificationToasts';
import { ShiftChangesBadge } from './ShiftChangesBadge';
import { PageUpdatedAt, type PageSnapshotProps } from './PageUpdatedAt';
import s from './AdminLayout.module.css';

const NAV: SidebarItem[] = [
  { to: '/manager/dashboard', label: 'Dashboard', icon: 'nav-grid', activeIcon: 'nav-grid-active', group: null },
  { to: '/manager/analytics', label: 'Analytics', icon: 'nav-chart', activeIcon: 'nav-chart-active', group: "INSIGHTS" },
  { to: '/manager/heatmap', label: 'Heatmap', icon: 'nav-heat', activeIcon: 'nav-heat-active', group: null },
  { to: '/manager/recommendations', label: 'Recommendations', icon: 'nav-recommendation', activeIcon: 'nav-recommendation-active', group: null },
  { to: '/manager/schedule', label: 'Schedule', icon: 'nav-calendar', activeIcon: 'nav-calendar-active', group: "WORKFORCE" },
  { to: '/manager/swaps', label: 'Shift changes', icon: 'nav-users', activeIcon: 'nav-users-active', group: null, badge: <ShiftChangesBadge /> },
  { to: '/manager/shifts', label: 'Work Shifts', icon: 'nav-clock', activeIcon: 'nav-clock-active', group: null },
  { to: '/manager/events', label: 'Events', icon: 'nav-activity', activeIcon: 'nav-activity-active', group: "OPERATIONS" },
  { to: '/manager/incidents', label: 'Incidents', icon: 'nav-incident', activeIcon: 'nav-incident-active', group: null },
  { to: '/manager/tasks', label: 'Tasks', icon: 'nav-file', group: null },
  { to: '/manager/floor-map', label: 'Floor map', icon: 'layers', group: "" },
  { to: '/manager/notifications', label: 'Notifications', icon: 'nav-bell', activeIcon: 'nav-bell-active', group: null, badge: <NotificationBadge /> },
];

/** Manager planning and recorded operational analytics. */
export function ManagerLayout({ title, subtitle, actions, children, updatedAt, timeZone }: { title: string; subtitle?: string; actions?: ReactNode; children: ReactNode } & PageSnapshotProps) {
  const content = useHistoryScroll();
  return (
    <div className={s.shell}>
      <Sidebar label="Manager" items={NAV} />
      <div className={s.main}>
        <header className={s.header}>
          <div>
            <h1 className={s.title}>{title}</h1>
            {subtitle && <p className={s.subtitle}>{subtitle}</p>}
          </div>
          <div style={{ flex: 1 }} />
          <PageUpdatedAt updatedAt={updatedAt} timeZone={timeZone} />
          {actions}
          <ThemeToggle />
        </header>
        <main ref={content} className={s.content}>{children}</main>
      </div>
      <NotificationToasts inboxPath="/manager/notifications" />
    </div>
  );
}
