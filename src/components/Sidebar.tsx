import { Fragment, useState, type ReactNode } from 'react';
import { NavLink } from 'react-router-dom';
import { Icon } from './Icon';
import { BrandMark } from './BrandMark';
import { SidebarAccount } from './AccountMenu';
import s from './AdminLayout.module.css';

const storageKey = 'shepherd.sidebar';

/** `group`: a heading above the item, or an empty string for a plain divider. */
export type SidebarItem = { to: string; label: string; icon: string; activeIcon?: string; group?: string | null; badge?: ReactNode };

function loadCollapsed(): boolean {
  try {
    return window.localStorage.getItem(storageKey) === 'collapsed';
  } catch {
    return false;
  }
}

export function Sidebar({ label, items }: { label: string; items: SidebarItem[] }) {
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  const toggleLabel = collapsed ? 'Expand sidebar' : 'Collapse sidebar';

  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    try {
      window.localStorage.setItem(storageKey, next ? 'collapsed' : 'expanded');
    } catch {
      // Collapsing still works for the current page.
    }
  }

  return (
    <nav className={`${s.nav} ${collapsed ? s.collapsed : ''}`} aria-label={label}>
      <div className={s.brand}>
        <BrandMark size={26} />
        {!collapsed && <p>
          <span>SUPERMARKET</span>
          <span>OPS</span>
        </p>}
      </div>
      <div className={s.sectionRow}>
        {!collapsed && <p className={s.section}>{label.toUpperCase()}</p>}
        <button type="button" className={s.collapseToggle} aria-label={toggleLabel} title={toggleLabel} aria-expanded={!collapsed} onClick={toggle}>
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="2" y="2.5" width="12" height="11" rx="2" />
            <path d={collapsed ? 'M6 2.5v11M9 6l2 2-2 2' : 'M6 2.5v11M11 6 9 8l2 2'} />
          </svg>
        </button>
      </div>
      <div className={s.navItems}>
        {items.map((item) => (
          <Fragment key={item.to}>
            {item.group ? <p className={s.groupTitle}>{item.group}</p> : item.group === '' ? <div className={s.navDivider} /> : null}
            <NavLink to={item.to} title={collapsed ? item.label : undefined} className={({ isActive }) => `${s.link} ${isActive ? s.active : ''}`}>
              {({ isActive }) => (
                <>
                  <Icon name={isActive && item.activeIcon ? item.activeIcon : item.icon} size={16} />
                  <span className={s.linkLabel}>{item.label}</span>
                  {item.badge && <span className={s.linkBadge}>{item.badge}</span>}
                </>
              )}
            </NavLink>
          </Fragment>
        ))}
      </div>
      <div className={s.navFooter}>
        <SidebarAccount collapsed={collapsed} />
      </div>
    </nav>
  );
}
