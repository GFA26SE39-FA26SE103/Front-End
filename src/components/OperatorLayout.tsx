import type { ReactNode } from 'react';
import { Sidebar, type SidebarItem } from './Sidebar';
import { ThemeToggle } from './ThemeToggle';
import { NotificationBadge, NotificationToasts } from './NotificationToasts';
import { PageUpdatedAt, type PageSnapshotProps } from './PageUpdatedAt';
import a from './AdminLayout.module.css';
import s from './OperatorLayout.module.css';

const NAV: SidebarItem[] = [
  { to: '/operator/surveillance', label: 'Surveillance', icon: 'nav-camera' },
  { to: '/operator/floor-map', label: 'Floor map', icon: 'layers' },
  { to: '/operator/tasks', label: 'Tasks', icon: 'nav-file' },
  { to: '/operator/events', label: 'Events', icon: 'nav-activity', activeIcon: 'nav-activity-active' },
  { to: '/operator/incidents', label: 'Incidents', icon: 'nav-incident', activeIcon: 'nav-incident-active' },
  { to: '/operator/notifications', label: 'Notifications', icon: 'nav-bell', activeIcon: 'nav-bell-active', badge: <NotificationBadge /> },
];

export function OperatorLayout({ title, subtitle, actions, children, updatedAt, timeZone }: { title: string; subtitle?: string; actions?: ReactNode; children: ReactNode } & PageSnapshotProps) {
  return (
    <div className={a.shell}>
      <Sidebar label="Operator" items={NAV} />
      <div className={a.main}>
        <header className={a.header}>
          <div>
            <h1 className={a.title}>{title}</h1>
            {subtitle && <p className={a.subtitle}>{subtitle}</p>}
          </div>
          <div style={{ flex: 1 }} />
          {actions}
          <PageUpdatedAt updatedAt={updatedAt} timeZone={timeZone} />
          <ThemeToggle />
        </header>
        <main className={s.content}>{children}</main>
      </div>
      <NotificationToasts inboxPath="/operator/notifications" />
    </div>
  );
}
