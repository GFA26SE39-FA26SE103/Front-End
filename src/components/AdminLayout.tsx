import type { ReactNode } from 'react';
import { Sidebar, type SidebarItem } from './Sidebar';
import { ThemeToggle } from './ThemeToggle';
import { NotificationBadge, NotificationToasts } from './NotificationToasts';
import s from './AdminLayout.module.css';

const NAV: SidebarItem[] = [
  { to: '/admin/dashboard', label: 'Dashboard', icon: 'nav-grid', activeIcon: 'nav-grid-active', group: null },
  { to: '/admin/cameras', label: 'Cameras', icon: 'nav-camera', activeIcon: 'nav-camera-active', group: 'SETUP' },
  { to: '/admin/store-layout', label: 'Store layout', icon: 'nav-pin', activeIcon: 'nav-pin-active', group: null },
  { to: '/admin/ai-config', label: 'Monitoring rules', icon: 'nav-sliders', activeIcon: 'nav-sliders-active', group: null },
  { to: '/admin/incident-types', label: 'Event, incident & task types', icon: 'nav-tag', activeIcon: 'nav-tag-active', group: 'TYPES & POLICIES' },
  { to: '/admin/sla-policies', label: 'SLA policies', icon: 'nav-activity', group: null },
  { to: '/admin/users', label: 'Users & Roles', icon: 'nav-users', activeIcon: 'nav-users-active', group: 'SYSTEM' },
  { to: '/admin/system-health', label: 'System Health', icon: 'nav-activity', group: null },
  { to: '/admin/audit-logs', label: 'Audit Logs', icon: 'nav-file', group: null },
  { to: '/admin/settings', label: 'Global settings', icon: 'nav-sliders', group: null },
  { to: '/admin/live-floor-map', label: 'Floor map', icon: 'layers', group: '' },
  { to: '/admin/notifications', label: 'Notifications', icon: 'nav-bell', activeIcon: 'nav-bell-active', group: null, badge: <NotificationBadge /> },
];

export function AdminLayout({ title, subtitle, actions, children }: { title: string; subtitle?: string; actions?: ReactNode; children: ReactNode }) {
  return (
    <div className={s.shell}>
      <Sidebar label="Admin" items={NAV} />
      <div className={s.main}>
        <header className={s.header}>
          <div>
            <h1 className={s.title}>{title}</h1>
            {subtitle && <p className={s.subtitle}>{subtitle}</p>}
          </div>
          <div style={{ flex: 1 }} />
          {actions}
          <ThemeToggle />
        </header>
        <main className={s.content}>{children}</main>
      </div>
      <NotificationToasts inboxPath="/admin/notifications" />
    </div>
  );
}
