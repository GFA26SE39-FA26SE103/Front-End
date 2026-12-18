import type { ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { Icon } from './Icon';
import { BrandMark } from './BrandMark';
import { SidebarAccount } from './AccountMenu';
import { ThemeToggle } from './ThemeToggle';
import { NotificationBadge, NotificationToasts } from './NotificationToasts';
import { PageUpdatedAt, type PageSnapshotProps } from './PageUpdatedAt';
import a from './AdminLayout.module.css';
import s from './OperatorLayout.module.css';

const NAV = [
  { to: '/operator/surveillance', label: 'Surveillance', icon: 'nav-camera' },
  { to: '/operator/tasks', label: 'Tasks', icon: 'nav-file' },
  { to: '/operator/events', label: 'Events', icon: 'nav-activity', activeIcon: 'nav-activity-active' },
  { to: '/operator/incidents', label: 'Incidents', icon: 'nav-incident', activeIcon: 'nav-incident-active' },
  { to: '/operator/notifications', label: 'Notifications', icon: 'nav-bell', activeIcon: 'nav-bell-active' },
];

export function OperatorLayout({ title, subtitle, children, updatedAt, timeZone }: { title: string; subtitle?: string; children: ReactNode } & PageSnapshotProps) {
  const { pathname } = useLocation();
  return (
    <div className={a.shell}>
      <nav className={a.nav} aria-label="Operator">
        <div className={a.brand}>
          <BrandMark size={26} />
          <p>
            <span>SUPERMARKET</span>
            <span>OPS</span>
          </p>
        </div>
        <p className={a.section}>OPERATOR</p>
        {NAV.map((item) => (
          <NavLink key={item.to} to={item.to} className={({ isActive }) => `${a.link} ${isActive || (item.to === '/operator/surveillance' && pathname === '/operator/floor-map') ? a.active : ''}`}>
            {({ isActive }) => (
              <>
                <Icon name={isActive && item.activeIcon ? item.activeIcon : item.icon} size={16} />
                {item.label}
                {item.to === '/operator/notifications' && <NotificationBadge />}
              </>
            )}
          </NavLink>
        ))}
        <div className={a.navFooter}>
          <SidebarAccount />
        </div>
      </nav>
      <div className={a.main}>
        <header className={a.header}>
          <div>
            <h1 className={a.title}>{title}</h1>
            {subtitle && <p className={a.subtitle}>{subtitle}</p>}
          </div>
          <div style={{ flex: 1 }} />
          <PageUpdatedAt updatedAt={updatedAt} timeZone={timeZone} />
          <ThemeToggle />
        </header>
        <main className={s.content}>{children}</main>
      </div>
      <NotificationToasts inboxPath="/operator/notifications" />
    </div>
  );
}
