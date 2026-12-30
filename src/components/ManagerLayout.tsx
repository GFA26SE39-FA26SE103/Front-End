import { useHistoryScroll } from './useHistoryScroll';
import { Fragment, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { Icon } from './Icon';
import { BrandMark } from './BrandMark';
import { SidebarAccount } from './AccountMenu';
import { ThemeToggle } from './ThemeToggle';
import { NotificationBadge, NotificationToasts } from './NotificationToasts';
import { ShiftChangesBadge } from './ShiftChangesBadge';
import { PageUpdatedAt, type PageSnapshotProps } from './PageUpdatedAt';
import s from './AdminLayout.module.css';

const NAV = [
  { to: '/manager/dashboard', label: 'Dashboard', icon: 'nav-grid', activeIcon: 'nav-grid-active', group: null },
  { to: '/manager/analytics', label: 'Analytics', icon: 'nav-chart', activeIcon: 'nav-chart-active', group: "INSIGHTS" },
  { to: '/manager/heatmap', label: 'Heatmap', icon: 'nav-heat', activeIcon: 'nav-heat-active', group: null },
  { to: '/manager/recommendations', label: 'Recommendations', icon: 'nav-recommendation', activeIcon: 'nav-recommendation-active', group: null },
  { to: '/manager/schedule', label: 'Schedule', icon: 'nav-calendar', activeIcon: 'nav-calendar-active', group: "WORKFORCE" },
  { to: '/manager/swaps', label: 'Shift changes', icon: 'nav-users', activeIcon: 'nav-users-active', group: null },
  { to: '/manager/shifts', label: 'Work Shifts', icon: 'nav-clock', activeIcon: 'nav-clock-active', group: null },
  { to: '/manager/events', label: 'Events', icon: 'nav-activity', activeIcon: 'nav-activity-active', group: "OPERATIONS" },
  { to: '/manager/incidents', label: 'Incidents', icon: 'nav-incident', activeIcon: 'nav-incident-active', group: null },
  { to: '/manager/tasks', label: 'Tasks', icon: 'nav-file', group: null },
  { to: '/manager/floor-map', label: 'Floor map', icon: 'layers', group: "" },
  { to: '/manager/notifications', label: 'Notifications', icon: 'nav-bell', activeIcon: 'nav-bell-active', group: null },
];

/** Manager planning and recorded operational analytics. */
export function ManagerLayout({ title, subtitle, actions, children, updatedAt, timeZone }: { title: string; subtitle?: string; actions?: ReactNode; children: ReactNode } & PageSnapshotProps) {
  const content = useHistoryScroll();
  return (
    <div className={s.shell}>
      <nav className={s.nav} aria-label="Manager">
        <div className={s.brand}>
          <BrandMark size={26} />
          <p>
            <span>SUPERMARKET</span>
            <span>OPS</span>
          </p>
        </div>
        <p className={s.section}>MANAGER</p>
        <div className={s.navItems}>
          {NAV.map((item) => (
            <Fragment key={item.to}>
              {item.group ? <p className={s.groupTitle}>{item.group}</p> : item.group === '' ? <div className={s.navDivider} /> : null}
              <NavLink to={item.to} className={({ isActive }) => `${s.link} ${isActive ? s.active : ''}`}>
                {({ isActive }) => (
                  <>
                    <Icon name={isActive && item.activeIcon ? item.activeIcon : item.icon} size={16} />
                    {item.label}
                    {item.to === '/manager/notifications' && <NotificationBadge />}
                    {item.to === '/manager/swaps' && <ShiftChangesBadge />}
                  </>
                )}
              </NavLink>
            </Fragment>
          ))}
        </div>
        <div className={s.navFooter}>
          <SidebarAccount />
        </div>
      </nav>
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
